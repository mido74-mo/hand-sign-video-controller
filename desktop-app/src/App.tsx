import { useState, useEffect, useRef } from 'react';
import CameraTracker from './components/CameraTracker';
import VideoPlayer, { type VideoPlayerMethods } from './components/VideoPlayer';
import { createStateMachine, step, type ControlState } from './core/state-machine';
import { matchVector } from './core/knn';
import { SignSmoother } from './core/smoothing';
import { loadSigns, loadMappings, loadSettings } from './storage/signs';
import type { Sign, SignMapping, Settings, ActionType } from './types/sign';

function App() {
  const [version, setVersion] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [handsCount, setHandsCount] = useState(0);
  const [controlState, setControlState] = useState<ControlState>('OFF');
  const [lastSign, setLastSign] = useState<string>('');

  const machineRef = useRef(createStateMachine());
  const smootherRef = useRef(new SignSmoother());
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
          hands: Array<{ handedness: string; landmarks: number[]; confidence: number }>;
          timestamp: number;
        };
        const { hands } = payload;
        setHandsCount(hands.length);

        const signs = (window as any).__handSignSigns as Sign[];
        const mappings = (window as any).__handSignMappings as SignMapping[];
        const settings = (window as any).__handSignSettings as Settings;
        const machine = machineRef.current;
        const smoother = smootherRef.current;

        const dominant = hands.find((h) => h.handedness === 'Right');
        const now = payload.timestamp;

        if (!dominant) {
          smoother.reset();
          return;
        }

        const result = matchVector(dominant.landmarks, signs, {
          k: settings.kNeighbors,
          threshold: 0.15,
          minSampleConfidence: 0.5,
        });

        const confirmedSignId = result.matched && result.sign ? result.sign.id : null;
        const emittedSignId = smoother.observe(confirmedSignId, now);

        if (emittedSignId) {
          setLastSign(emittedSignId);
          handleSignDetected(emittedSignId, machine, smoother, settings, mappings);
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

      <footer style={{ padding: '8px 24px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', fontSize: 12, color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
        <div>
          {controlState === 'OFF' ? '⚪ Control off' : controlState === 'LOCKED' ? '🔒 Locked' : '✅ Active'}
          &nbsp;•&nbsp;
          {cameraActive ? '🟢 Camera' : '⚪ Camera off'}
          &nbsp;•&nbsp;
          Hands: {handsCount}
          {lastSign ? ` | Last sign: ${lastSign}` : ''}
        </div>
        <div>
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
        </div>
      </footer>
    </div>
  );
}

export default App;
