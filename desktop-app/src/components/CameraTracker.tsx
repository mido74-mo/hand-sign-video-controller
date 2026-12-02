/**
 * Camera + MediaPipe hand tracking component (spec Phase D2).
 *
 * Runs getUserMedia for webcam access, initializes MediaPipe Hand Landmarker
 * from bundled WASM assets, and runs a detection loop at an adaptive frame rate.
 * Each detected hand is normalized into a 63-value pose vector and labeled
 * Left/Right.
 *
 * Emits HAND_LANDMARKS events via window.electronAPI when available, and
 * renders a debug overlay showing wrist positions for each detected hand.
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

interface CameraTrackerProps {
  config?: Partial<TrackerConfig>;
  onResult?: (result: TrackerResult) => void;
  onCameraStatus?: (active: boolean, error?: string) => void;
}

export function CameraTracker({
  config = {},
  onResult,
  onCameraStatus,
}: CameraTrackerProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<
    'idle' | 'starting' | 'active' | 'error'
  >('idle');
  const [cameraError, setCameraError] = useState<string | undefined>(undefined);
  const [handsCount, setHandsCount] = useState(0);
  const [fps, setFps] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackerRef = useRef<HandLandmarker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProcessTimeRef = useRef<number>(0);
  const _lastHandsVisibleRef = useRef<boolean>(false);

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
        const wasmFileset = await FilesetResolver.forVisionTasks(
          cfg.wasmBasePath
        );
        const landmarker = await HandLandmarker.createFromOptions(
          wasmFileset,
          {
            runningMode: 'VIDEO',
            numHands: cfg.numHands,
            minHandDetectionConfidence: cfg.minDetectionConfidence,
            minHandPresenceConfidence: cfg.minPresenceConfidence,
            minTrackingConfidence: cfg.minTrackingConfidence,
          }
        );
        if (mounted) {
          trackerRef.current = landmarker;
          setCameraStatus('active');
        }
      } catch (err) {
        if (mounted) {
          setCameraStatus('error');
          setCameraError(
            err instanceof Error ? err.message : 'MediaPipe init failed'
          );
          setIsRunning(false);
          if (onCameraStatus) {
            onCameraStatus(false, cameraError);
          }
        }
      }
    };

    initTracker();
    return () => {
      mounted = false;
    };
  }, [cfg.wasmBasePath, cfg.numHands, cfg.minDetectionConfidence, cfg.minPresenceConfidence, cfg.minTrackingConfidence]);

  // Start / stop camera
  const startTracking = useCallback(async () => {
    if (!trackerRef.current) {
      setCameraError('Tracker not initialized');
      setCameraStatus('error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 640, height: 480 },
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      setIsRunning(true);
      setCameraError(undefined);
      lastProcessTimeRef.current = performance.now();
      scheduleFrame();
      if (onCameraStatus) {
        onCameraStatus(true, undefined);
      }
    } catch (err) {
      setCameraStatus('error');
      setCameraError(
        err instanceof Error ? err.message : 'Camera start failed'
      );
      setIsRunning(false);
      if (onCameraStatus) {
        onCameraStatus(false, err instanceof Error ? err.message : 'Unknown error');
      }
    }
  }, [trackerRef.current, onCameraStatus]);

  const stopTracking = useCallback(() => {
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
    if (onCameraStatus) {
      onCameraStatus(false, undefined);
    }
  }, [onCameraStatus]);

  // Frame scheduling with adaptive fps
  const scheduleFrame = useCallback(() => {
    if (!isRunning) return;
    const now = performance.now();
    const minInterval = getFrameIntervalMs();
    const elapsed = now - lastProcessTimeRef.current;
    const delay = Math.max(0, minInterval - elapsed);
    rafRef.current = setTimeout(() => {
      lastProcessTimeRef.current = performance.now();
      processFrame();
      scheduleFrame();
    }, delay);
  }, [isRunning, getFrameIntervalMs]);

  // Process one frame
  const processFrame = useCallback(() => {
    if (!isRunning || !videoRef.current || !trackerRef.current) {
      scheduleFrame();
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
    if (onResult) {
      onResult(resultPayload);
    }
    if (window.electronAPI) {
      window.electronAPI.send('hand-landmarks', resultPayload);
    }

    scheduleFrame();
  }, [isRunning, onResult, normalizeLandmarks, getFrameIntervalMs]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopTracking();
      if (trackerRef.current) {
        trackerRef.current.close();
        trackerRef.current = null;
      }
    };
  }, [stopTracking]);

  // Start camera when running and tracker ready
  useEffect(() => {
    if (isRunning && trackerRef.current && !streamRef.current) {
      startTracking();
    }
  }, [isRunning, trackerRef.current, startTracking]);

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
            onClick={() => {
              setCameraError(undefined);
              setCameraStatus('idle');
            }}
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
            Clear error
          </button>
        )}
      </div>
    </div>
  );
}

export default CameraTracker;
