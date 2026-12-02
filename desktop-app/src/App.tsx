import { useState, useEffect, useRef } from 'react';
import CameraTracker from './components/CameraTracker';
import VideoPlayer, { type VideoPlayerMethods } from './components/VideoPlayer';
import SignManager from './components/SignManager';
import { createStateMachine, step, type ControlState } from './core/state-machine';
import { matchVector } from './core/knn';
import { SignSmoother } from './core/smoothing';
import { ContinuousEngine, type ContinuousCommand } from './core/continuous';
import { loadSigns, loadMappings, loadSettings } from './storage/signs';
import type { Sign, SignMapping, Settings, ActionType } from './types/sign';

type ContinuousMode = 'scrub' | 'volume' | 'hold-speed';

function continuousModeFor(action: ActionType): ContinuousMode | null {
  switch (action) {
    case 'scrub': return 'scrub';
    case 'volume': return 'volume';
    case 'hold-speed': return 'hold-speed';
    default: return null;
  }
}

function App() {
  const [version, setVersion] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [handsCount, setHandsCount] = useState(0);
  const [controlState, setControlState] = useState<ControlState>('OFF');
  const [continuousMode, setContinuousMode] = useState<ContinuousMode | null>(null);
  const [view, setView] = useState<'control' | 'signs'>('control');

  const machineRef = useRef(createStateMachine());
  const smootherRef = useRef(new SignSmoother());
  const continuousEngineRef = useRef(new ContinuousEngine());
  const currentContinuousSignIdRef = useRef<string | null>(null);
  const videoRef = useRef<VideoPlayerMethods>(null);

  // Load persistent data
  useEffect(() => {
    const settings = loadSettings();
    const signs = loadSigns();
    const mappings = loadMappings();

    machineRef.current = createStateMachine({ idleTimeoutMs: settings.idleTimeoutMs });
    smootherRef.current = new SignSmoother({
      holdTimeMs: settings.holdTimeMs,
    });

    (window as any).__handSignSigns = signs;
    (window as any).__handSignMappings = mappings;
    (window as any).__handSignSettings = settings;
  }, []);

  // Fetch app version via IPC
  useEffect(() => {
    (async () => {
      if (window.electronAPI) {
        try {
          const v = await window.electronAPI.getVersion();
          setVersion(v);
        } catch {
          setVersion('n/a (browser)');
        }
      }
    })();
  }, []);

  // Handle hand landmarks from camera tracker
  useEffect(() => {
    if (!window.electronAPI) return;

    const unsub = window.electronAPI.on(
      'hand-landmarks',
      (...args: unknown[]) => {
        const payload = args[1] as {
          hands: Array<{ handedness: string; landmarks: number[]; confidence: number; wrist: { x: number; y: number } }>;
          timestamp: number;
        };
        const { hands } = payload;
        setHandsCount(hands.length);

        const signs = (window as any).__handSignSigns as Sign[];
        const mappings = (window as any).__handSignMappings as SignMapping[];
        const settings = (window as any).__handSignSettings as Settings;
        const machine = machineRef.current;
        const smoother = smootherRef.current;
        const engine = continuousEngineRef.current;

        const dominantHandPref = settings.dominantHand;
        const dominant = hands.find((h) =>
          dominantHandPref === 'right' ? h.handedness === 'Right' : h.handedness === 'Left'
        );
        const nonDominant = hands.find((h) =>
          dominantHandPref === 'right' ? h.handedness === 'Left' : h.handedness === 'Right'
        );
        const now = payload.timestamp;

        if (!dominant) {
          smoother.reset();
          if (currentContinuousSignIdRef.current !== null) {
            const cmds = engine.stop();
            executeContinuousCommands(cmds, videoRef.current);
            currentContinuousSignIdRef.current = null;
            setContinuousMode(null);
          }
          return;
        }

        const result = matchVector(dominant.landmarks, signs, {
          k: settings.kNeighbors,
          threshold: 0.15,
          minSampleConfidence: 0.5,
        });

        const confirmedSignId = result.matched && result.sign ? result.sign.id : null;
        const emittedSignId = smoother.observe(confirmedSignId, now);

        // --- Continuous control handling ---
        if (emittedSignId) {
          const mapping = mappings.find((m) => m.signId === emittedSignId);
          const action = mapping?.action;
          const mode = action ? continuousModeFor(action) : null;

          if (mode) {
            // Continuous mode engaged
            if (currentContinuousSignIdRef.current !== emittedSignId) {
              // Switching to a new continuous sign
              continuousEngineRef.current.stop();
              currentContinuousSignIdRef.current = emittedSignId;
              setContinuousMode(mode);

              const anchor = nonDominant ? { x: nonDominant.wrist.x, y: nonDominant.wrist.y } : { x: 0.5, y: 0.5 };
              const startCmds = engine.start(mode, anchor.x, anchor.y, now);
              executeContinuousCommands(startCmds, videoRef.current);

              // Emit CONTINUOUS_START to state machine (suspends idle timer)
              const { context } = step(machine, { type: 'CONTINUOUS_START' }, now);
              machineRef.current = context;
              setControlState(context.state);
            } else {
              // Same continuous sign - update engine with new position
              const anchor = nonDominant ? { x: nonDominant.wrist.x, y: nonDominant.wrist.y } : { x: 0.5, y: 0.5 };
              const videoState = {
                currentTime: videoRef.current?.getCurrentTime() ?? 0,
                duration: videoRef.current?.getDuration() ?? 0,
                volume: videoRef.current?.getVolume() ?? 0,
                playbackRate: videoRef.current?.getPlaybackRate() ?? 1,
                paused: videoRef.current?.isPaused() ?? true,
              };
              const cmds = engine.update(anchor, videoState, now);
              executeContinuousCommands(cmds, videoRef.current);
            }
          } else {
            // Discrete or reserved sign - stop any continuous mode first
            if (currentContinuousSignIdRef.current !== null) {
              continuousEngineRef.current.stop();
              currentContinuousSignIdRef.current = null;
              setContinuousMode(null);
              const { context } = step(machine, { type: 'CONTINUOUS_END' }, now);
              machineRef.current = context;
              setControlState(context.state);
            }
            handleSignDetected(emittedSignId, machine, smoother, settings, mappings);
          }
        } else {
          // No sign emitted - stop continuous mode if running
          if (currentContinuousSignIdRef.current !== null) {
            continuousEngineRef.current.stop();
            currentContinuousSignIdRef.current = null;
            setContinuousMode(null);
            const { context } = step(machine, { type: 'CONTINUOUS_END' }, now);
            machineRef.current = context;
            setControlState(context.state);
          }
          smoother.reset();
        }
      }
    );
    return unsub;
  }, []);

  const handleSignDetected = (
    signId: string,
    machine: ReturnType<typeof createStateMachine>,
    smoother: SignSmoother,
    settings: Settings,
    mappings: SignMapping[]
  ) => {
    const { state } = machine;

    const mapping = mappings.find((m) => m.signId === signId);
    const action = mapping?.action;
    const sign = signs.find((s) => s.id === signId);
    const isWake = sign?.reserved === 'wake';
    const isLock = sign?.reserved === 'lock';

    if (state === 'LOCKED') {
      if (isWake) {
        const { context } = step(machine, { type: 'WAKE_SIGN' }, Date.now());
        machineRef.current = context;
        setControlState(context.state);
      }
      return;
    }

    if (state === 'ACTIVE') {
      if (isLock) {
        const { context } = step(machine, { type: 'LOCK_SIGN' }, Date.now());
        machineRef.current = context;
        setControlState(context.state);
        return;
      }

      if (action) {
        const { context } = step(machine, { type: 'OTHER_SIGN' }, Date.now());
        machineRef.current = context;
        setControlState(context.state);
        executeVideoAction(action, mapping.holdSpeedRate);
      }
    }
  };

  const signs = (window as any).__handSignSigns as Sign[];

  const executeVideoAction = (action: ActionType, _holdSpeedRate?: number) => {
    const settings = (window as any).__handSignSettings as Settings;
    const video = videoRef.current;
    if (!video) return;

    switch (action) {
      case 'play-pause':
        video.playPause();
        break;
      case 'mute-unmute':
        video.muteUnmute();
        break;
      case 'fullscreen':
        video.fullscreen();
        break;
      case 'seek-forward':
        video.seekForward(settings.seekStepSeconds);
        break;
      case 'seek-backward':
        video.seekBackward(settings.seekStepSeconds);
        break;
      case 'speed-up':
        video.rateUp();
        break;
      case 'speed-down':
        video.rateDown();
        break;
      case 'volume-up':
        video.volumeUp();
        break;
      case 'volume-down':
        video.volumeDown();
        break;
    }
  };

  const executeContinuousCommands = (cmds: ContinuousCommand[], video: VideoPlayerMethods | null) => {
    if (!video) return;
    for (const cmd of cmds) {
      switch (cmd.action) {
        case 'seek-to':
          video.seekTo(cmd.value);
          break;
        case 'volume-set':
          video.setVolume(cmd.value);
          break;
        case 'rate-set':
          video.setRate(cmd.value);
          break;
      }
    }
  };

  const toggleControl = () => {
    const machine = machineRef.current;
    if (machine.state === 'OFF') {
      const { context } = step(machine, { type: 'MANUAL_ON' }, Date.now());
      machineRef.current = context;
      setControlState(context.state);
    } else {
      const { context } = step(machine, { type: 'MANUAL_OFF' }, Date.now());
      machineRef.current = context;
      setControlState(context.state);
    }
  };

  return (
    <div style={{ padding: 0, fontFamily: 'system-ui, sans-serif', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ padding: '12px 24px', borderBottom: '1px solid #e2e8f0', background: '#ffffff', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: 18, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          🎬 Hand Sign Video Controller
        </h1>
        <div style={{ fontSize: 12, color: '#64748b' }}>
          {version ? `Electron v${version}` : 'Loading...'}
        </div>
      </header>

      <nav style={{ padding: '8px 24px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', gap: 16 }}>
        <button
          onClick={() => setView('control')}
          style={{
            padding: '6px 12px',
            borderRadius: 4,
            border: `1px solid ${view === 'control' ? '#2563eb' : '#cbd5e1'}`,
            background: view === 'control' ? '#eff6ff' : 'transparent',
            color: view === 'control' ? '#2563eb' : '#475569',
            cursor: 'pointer',
            fontSize: 13,
          }}
        >
          Control
        </button>
        <button
          onClick={() => setView('signs')}
          style={{
            padding: '6px 12px',
            borderRadius: 4,
            border: `1px solid ${view === 'signs' ? '#2563eb' : '#cbd5e1'}`,
            background: view === 'signs' ? '#eff6ff' : 'transparent',
            color: view === 'signs' ? '#2563eb' : '#475569',
            cursor: 'pointer',
            fontSize: 13,
          }}
        >
          Sign manager
        </button>
      </nav>

      {view === 'control' ? (
        <div style={{ flex: 1, overflow: 'hidden', position: 'relative', display: 'flex' }}>
          <div style={{ flex: 0.6, borderRight: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <CameraTracker
              config={{
                modelPath: '/models/hand_landmarker.task',
                wasmBasePath: '/models/',
                numHands: 2,
                minDetectionConfidence: 0.5,
                minPresenceConfidence: 0.5,
                minTrackingConfidence: 0.5,
              }}
              onResult={() => {}}
              onCameraStatus={(active, error) => {
                setCameraActive(active);
                if (error) {
                  console.error('Camera error:', error);
                }
              }}
            />
          </div>

          <div style={{ flex: 0.4, overflow: 'hidden' }}>
            <VideoPlayer ref={videoRef} />
          </div>
        </div>
      ) : (
        <SignManager />
      )}

      <footer style={{ padding: '8px 24px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', fontSize: 12, color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
        {view === 'control' && (
          <div>
            {controlState === 'OFF' ? '⚪ Control off' : controlState === 'LOCKED' ? '🔒 Locked' : '✅ Active'}
            &nbsp;•&nbsp;
            {cameraActive ? '🟢 Camera' : '⚪ Camera off'}
            &nbsp;•&nbsp;
            Hands: {handsCount}
            {continuousMode ? ` | Mode: ${continuousMode}` : ''}
          </div>
        )}
        <div>
          {view === 'control' && (
            <button
              onClick={toggleControl}
              style={{
                padding: '6px 12px',
                borderRadius: 4,
                border: 'none',
                background: controlState === 'OFF' ? '#2563eb' : '#ef4444',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              {controlState === 'OFF' ? 'Enable control' : 'Disable control'}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

export default App;
