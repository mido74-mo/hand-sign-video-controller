/**
 * Camera + MediaPipe hand tracking component (spec Phase D2).
 *
 * Runs getUserMedia for webcam access, initializes MediaPipe Hand Landmarker
 * from bundled WASM assets, and runs a detection loop at an adaptive frame rate.
 * Each detected hand is normalized into a 63-value pose vector and labeled
 * Left/Right.
 *
 * Delivers each frame's tracked hands to the parent via the `onResult`
 * callback, and renders a status overlay.
 */

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
} from 'react';
import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerOptions,
} from '@mediapipe/tasks-vision';
import {
  normalizeLandmarks,
} from '../core/normalize';

export type Handedness = 'Left' | 'Right';

export interface TrackedHand {
  handedness: Handedness;
  /** Normalized 63-value pose vector (wrist-centered, unit scale). */
  landmarks: number[];
  /** Per-hand detection/presence confidence in [0, 1]. */
  confidence: number;
  /** Raw wrist position in normalized image coords [0,1]. */
  wrist: { x: number; y: number };
}

export interface TrackerResult {
  hands: TrackedHand[];
  timestamp: number;
}

export interface TrackerConfig {
  modelPath: string;
  wasmBasePath: string;
  numHands: number;
  minDetectionConfidence: number;
  minPresenceConfidence: number;
  minTrackingConfidence: number;
}

export const DEFAULT_TRACKER_CONFIG: TrackerConfig = {
  modelPath: '',
  wasmBasePath: '',
  numHands: 2,
  minDetectionConfidence: 0.5,
  minPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

// Cache the WASM fileset across mounts: forVisionTasks injects <script>
// tags into the DOM on every call, which otherwise piles up duplicates
// whenever this component remounts.
type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
let visionFilesetPromise: Promise<VisionFileset> | null = null;

interface CameraTrackerProps {
  config?: Partial<TrackerConfig>;
  onResult?: (result: TrackerResult) => void;
  onCameraStatus?: (active: boolean, error?: string) => void;
  /** Start the camera automatically once the tracker is ready. */
  autoStart?: boolean;
  /** When true, ensure tracking runs whenever camera/control is enabled. */
  controlActive?: boolean;
}

export function CameraTracker({
  config = {},
  onResult,
  onCameraStatus,
  autoStart = false,
  controlActive = false,
}: CameraTrackerProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<
    'idle' | 'starting' | 'active' | 'error'
  >('idle');
  const [cameraError, setCameraError] = useState<string | undefined>(undefined);
  const [initAttempt, setInitAttempt] = useState(0);
  const [handsCount, setHandsCount] = useState(0);
  const [fps, setFps] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackerRef = useRef<HandLandmarker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProcessTimeRef = useRef<number>(0);
  const _lastHandsVisibleRef = useRef<boolean>(false);
  // Loop-running flag kept in a ref: the frame loop must not depend on React
  // state captured in closures (state updates are async, so a state check at
  // loop-start time always sees the stale value).
  const runningRef = useRef<boolean>(false);
  // Guards for async start/stop races and unmount.
  const mountedRef = useRef<boolean>(true);
  const sessionRef = useRef<number>(0);
  // Latest callbacks, read by the frame loop so it never needs to restart
  // when the parent passes a new inline function.
  const onResultRef = useRef(onResult);
  const onCameraStatusRef = useRef(onCameraStatus);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);
  useEffect(() => {
    onCameraStatusRef.current = onCameraStatus;
  }, [onCameraStatus]);

  const cfg: TrackerConfig = { ...DEFAULT_TRACKER_CONFIG, ...config };

  // Adaptive FPS: high when hands visible, low when idle
  const getFrameIntervalMs = () =>
    _lastHandsVisibleRef.current
      ? 1000 / 30
      : 1000 / 5;

  // Initialize MediaPipe from local assets
  useEffect(() => {
    let mounted = true;

    const initTracker = async () => {
      setCameraStatus('starting');
      try {
        visionFilesetPromise ??= FilesetResolver.forVisionTasks(
          cfg.wasmBasePath
        ).catch((err) => {
          visionFilesetPromise = null;
          throw err;
        });
        const wasmFileset = await visionFilesetPromise;

        const buildOptions = (delegate: 'GPU' | 'CPU'): HandLandmarkerOptions => ({
          baseOptions: {
            modelAssetPath: cfg.modelPath,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: cfg.numHands,
          minHandDetectionConfidence: cfg.minDetectionConfidence,
          minHandPresenceConfidence: cfg.minPresenceConfidence,
          minTrackingConfidence: cfg.minTrackingConfidence,
        });

        // Prefer the GPU delegate (much faster detection); fall back to CPU
        // where WebGL/GPU delegation is unavailable or broken.
        let landmarker: HandLandmarker;
        try {
          landmarker = await HandLandmarker.createFromOptions(
            wasmFileset,
            buildOptions('GPU')
          );
        } catch {
          landmarker = await HandLandmarker.createFromOptions(
            wasmFileset,
            buildOptions('CPU')
          );
        }
        if (mounted && mountedRef.current) {
          const previous = trackerRef.current;
          trackerRef.current = landmarker;
          if (previous && previous !== landmarker) previous.close();
          setCameraStatus('active');
        } else {
          landmarker.close();
        }
      } catch (err) {
        if (mounted && mountedRef.current) {
          const message = err instanceof Error ? err.message : 'MediaPipe init failed';
          setCameraStatus('error');
          setCameraError(message);
          setIsRunning(false);
          onCameraStatusRef.current?.(false, message);
        }
      }
    };

    initTracker();
    return () => {
      mounted = false;
    };
  }, [initAttempt, cfg.wasmBasePath, cfg.modelPath, cfg.numHands, cfg.minDetectionConfidence, cfg.minPresenceConfidence, cfg.minTrackingConfidence]);

  // Retry after an error. If the landmarker is already available (for example
  // getUserMedia failed), just return to the ready state so tracking restarts;
  // otherwise rerun MediaPipe initialization.
  const retryCamera = useCallback(() => {
    setCameraError(undefined);
    if (trackerRef.current) {
      setCameraStatus('active');
      return;
    }
    setCameraStatus('starting');
    setInitAttempt((attempt) => attempt + 1);
  }, []);

  // Start / stop camera
  const startTracking = useCallback(async () => {
    if (runningRef.current) return;
    if (!trackerRef.current) {
      setCameraError('Tracker not initialized');
      setCameraStatus('error');
      return;
    }
    runningRef.current = true;
    const token = ++sessionRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 640, height: 480 },
      });
      // Cancelled (stop/unmount) while getUserMedia was pending.
      if (token !== sessionRef.current || !mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
        // Cancelled while video.play() was pending.
        if (token !== sessionRef.current || !mountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          if (streamRef.current === stream) streamRef.current = null;
          if (video.srcObject === stream) video.srcObject = null;
          return;
        }
      }
      setIsRunning(true);
      setCameraError(undefined);
      lastProcessTimeRef.current = performance.now();
      scheduleFrame();
      onCameraStatusRef.current?.(true, undefined);
    } catch (err) {
      // Ignore stale errors from a cancelled/unmounted start attempt.
      if (token !== sessionRef.current || !mountedRef.current) return;
      // Release any stream acquired before the failure so the camera light
      // does not stay on after a rejected video.play() or setup error.
      const stream = streamRef.current;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      const video = videoRef.current;
      if (video && stream && video.srcObject === stream) {
        video.srcObject = null;
      }
      runningRef.current = false;
      const message = err instanceof Error ? err.message : 'Camera start failed';
      setCameraStatus('error');
      setCameraError(message);
      setIsRunning(false);
      onCameraStatusRef.current?.(false, message);
    }
  }, []);

  const stopTracking = useCallback(() => {
    sessionRef.current += 1;
    runningRef.current = false;
    setIsRunning(false);
    if (rafRef.current !== null) {
      clearTimeout(rafRef.current);
      rafRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setHandsCount(0);
    setFps(0);
    _lastHandsVisibleRef.current = false;
    onCameraStatusRef.current?.(false, undefined);
  }, []);

  // Frame scheduling with adaptive fps.
  const scheduleFrame = useCallback(() => {
    if (!runningRef.current) return;
    const now = performance.now();
    const minInterval = getFrameIntervalMs();
    const elapsed = now - lastProcessTimeRef.current;
    const delay = Math.max(0, minInterval - elapsed);
    rafRef.current = setTimeout(() => {
      lastProcessTimeRef.current = performance.now();
      processFrame();
    }, delay);
  }, []);

  // Process one frame
  const processFrame = useCallback(() => {
    if (!runningRef.current || !videoRef.current || !trackerRef.current) {
      return;
    }

    const video = videoRef.current;
    if (video.readyState < 2) {
      scheduleFrame();
      return;
    }

    const timestamp = performance.now();
    let result;
    try {
      result = trackerRef.current.detectForVideo(video, timestamp);
    } catch {
      scheduleFrame();
      return;
    }

    const hands: TrackedHand[] = result.landmarks.map((landmarks, i) => {
      const handednessCategory = result.handedness?.[i]?.[0];
      // MediaPipe labels hands in image space. Because the preview video is
      // shown unmirrored (no CSS flip), that label already matches the
      // user's actual hand — e.g. 'Right' for their right hand — so it is
      // passed through unchanged.
      const handedness: Handedness =
        handednessCategory?.categoryName === 'Left' ? 'Left' : 'Right';
      const confidence = handednessCategory?.score ?? 1;

      const points = landmarks.map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z,
      }));
      const norm = normalizeLandmarks(points, { normalizeRotation: false });

      _lastHandsVisibleRef.current = true;

      return {
        handedness,
        landmarks: norm.vector,
        confidence,
        wrist: { x: landmarks[0].x, y: landmarks[0].y },
      };
    });

    if (hands.length === 0) {
      _lastHandsVisibleRef.current = false;
    }

    setHandsCount(hands.length);

    // FPS calculation
    const now = performance.now();
    const dt = now - lastProcessTimeRef.current;
    if (dt > 0) {
      setFps(Math.round(1000 / dt));
    }
    lastProcessTimeRef.current = now;

    const resultPayload: TrackerResult = { hands, timestamp };
    onResultRef.current?.(resultPayload);

    scheduleFrame();
  }, [scheduleFrame]);

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTracking();
      if (trackerRef.current) {
        trackerRef.current.close();
        trackerRef.current = null;
      }
    };
  }, [stopTracking]);

  // Start automatically once the tracker is ready (record/accuracy views), and
  // restart when control is enabled so a manually stopped camera comes back.
  useEffect(() => {
    if (
      (autoStart || controlActive) &&
      cameraStatus === 'active' &&
      !runningRef.current
    ) {
      void startTracking();
    }
  }, [autoStart, controlActive, cameraStatus, startTracking]);

  // Enabling control after a failure retries setup once (rising edge only, so
  // a persistent error does not loop).
  const previousControlActiveRef = useRef(controlActive);
  useEffect(() => {
    const wasActive = previousControlActiveRef.current;
    previousControlActiveRef.current = controlActive;
    if (controlActive && !wasActive && cameraStatus === 'error') {
      retryCamera();
    }
  }, [controlActive, cameraStatus, retryCamera]);

  // Toggle button
  const toggleControl = useCallback(() => {
    if (isRunning) {
      stopTracking();
    } else {
      startTracking();
    }
  }, [isRunning, startTracking, stopTracking]);

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          opacity: isRunning ? 1 : 0,
        }}
      />

      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />

      {/* Status overlay */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          padding: '8px 12px',
          borderRadius: 6,
          background: 'rgba(0, 0, 0, 0.6)',
          color: '#fff',
          fontSize: 12,
          fontFamily: 'system-ui, sans-serif',
          zIndex: 10,
        }}
      >
        <div>
          {cameraStatus === 'error'
            ? `Camera error: ${cameraError}`
            : cameraStatus === 'starting'
            ? 'Starting camera...'
            : isRunning
            ? 'Camera active'
            : 'Camera inactive'}
        </div>
        <div>
          Hands: {handsCount} &nbsp;|&nbsp; FPS: {fps}
        </div>
      </div>

      {/* Controls */}
      <div
        style={{
          position: 'absolute',
          bottom: 12,
          left: 12,
          display: 'flex',
          gap: 8,
          zIndex: 10,
        }}
      >
        <button
          onClick={toggleControl}
          disabled={cameraStatus === 'error'}
          style={{
            padding: '8px 14px',
            borderRadius: 6,
            border: 'none',
            background: isRunning ? '#ef4444' : '#2563eb',
            color: '#fff',
            fontSize: 13,
            cursor: cameraStatus === 'error' ? 'not-allowed' : 'pointer',
          }}
        >
          {isRunning ? 'Stop tracking' : 'Start tracking'}
        </button>
        {cameraStatus === 'error' && (
          <button
            onClick={retryCamera}
            style={{
              padding: '8px 14px',
              borderRadius: 6,
              border: 'none',
              background: '#64748b',
              color: '#fff',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Retry camera
          </button>
        )}
      </div>
    </div>
  );
}

export default CameraTracker;
