import { useState, useEffect, useRef, useCallback } from 'react';
import CameraTracker, { type TrackerResult } from './components/CameraTracker';
import VideoPlayer, { type VideoPlayerMethods } from './components/VideoPlayer';
import SignManager from './components/SignManager';
import Wizard, { type Step as WizardStep } from './components/Wizard';
import AccuracyTest from './components/AccuracyTest';
import { RecordSign } from './components/RecordSign';
import {
  createStateMachine,
  step,
  isIdleTimeoutDue,
  type ControlState,
} from './core/state-machine';
import { matchVector } from './core/knn';
import {
  buildActiveSigns,
  driverRoleForTrigger,
  handRoleForHandedness,
  resolveSignAction,
} from './core/recognition';
import { SignSmoother } from './core/smoothing';
import { ContinuousEngine, type ContinuousCommand } from './core/continuous';
import {
  loadSigns,
  loadMappings,
  loadSettings,
  getSetupComplete,
  addSign,
  updateSign,
  saveMappings,
} from './storage/signs';
import type { Sign, SignMapping, Settings, ActionType, HandRole } from './types/sign';
import { DEFAULT_SETTINGS } from './types/sign';

type ContinuousMode = 'scrub' | 'volume' | 'hold-speed';

type View = 'control' | 'signs' | 'wizard' | 'record' | 'accuracy-test';

interface RecordMeta {
  name?: string;
  reserved?: 'wake' | 'lock';
  action?: ActionType;
}

const TRACKER_CONFIG = {
  modelPath: './models/hand_landmarker.task',
  wasmBasePath: './models/',
  numHands: 2,
  minDetectionConfidence: 0.5,
  minPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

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
  // Live matcher readout for the footer (diagnostics): best candidate sign
  // and its RMS distance for the dominant hand, updated at ~5 Hz.
  const [debugMatch, setDebugMatch] = useState<{ name: string | null; distance: number } | null>(null);
  const lastDebugAtRef = useRef(0);
  const [view, setView] = useState<View>('control');
  const [recordMeta, setRecordMeta] = useState<RecordMeta>({});
  const [recordReturnView, setRecordReturnView] = useState<View>('control');
  const [accuracySignId, setAccuracySignId] = useState<string>('');
  const [wizardStep, setWizardStep] = useState<WizardStep>('welcome');
  const [accuracyReturnView, setAccuracyReturnView] = useState<View>('control');

  const machineRef = useRef(createStateMachine());
  const smootherRef = useRef(new SignSmoother());
  const continuousEngineRef = useRef(new ContinuousEngine());
  const currentContinuousSignIdRef = useRef<string | null>(null);
  const videoRef = useRef<VideoPlayerMethods>(null);

  // Signs/mappings/settings live in refs (refreshed from storage on mount and
  // whenever the user navigates back to control/signs) so the per-frame
  // landmark handler always sees current data without re-subscribing.
  const signsRef = useRef<Sign[]>([]);
  const mappingsRef = useRef<SignMapping[]>([]);
  const settingsRef = useRef<Settings>({ ...DEFAULT_SETTINGS });

  // Discrete-action throttling: the smoother emits the held sign every frame,
  // so execute once per hold and respect the configured cooldown.
  const lastHandledSignIdRef = useRef<string | null>(null);
  const lastActionAtRef = useRef(0);

  useEffect(() => {
    const settings = loadSettings();
    signsRef.current = loadSigns();
    mappingsRef.current = loadMappings();
    settingsRef.current = settings;

    machineRef.current = createStateMachine({ idleTimeoutMs: settings.idleTimeoutMs });
    smootherRef.current = new SignSmoother({ holdTimeMs: settings.holdTimeMs });

    if (!getSetupComplete()) {
      setView('wizard');
    }
  }, []);

  // Refresh cached signs/mappings/settings after editing them elsewhere.
  useEffect(() => {
    if (view === 'control' || view === 'signs') {
      signsRef.current = loadSigns();
      mappingsRef.current = loadMappings();
      settingsRef.current = loadSettings();
    }
  }, [view]);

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

  // Drive the idle timeout: ACTIVE returns to LOCKED after idleTimeoutMs
  // with no recognized sign.
  useEffect(() => {
    const id = setInterval(() => {
      const machine = machineRef.current;
      if (isIdleTimeoutDue(machine)) {
        const { context } = step(machine, { type: 'IDLE_TIMEOUT' });
        machineRef.current = context;
        setControlState(context.state);
        // Release any stale recognition state so the next wake starts fresh.
        smootherRef.current.reset();
        lastHandledSignIdRef.current = null;
        lastActionAtRef.current = 0;
        lastDebugAtRef.current = 0;
        setDebugMatch(null);
      }
    }, 250);
    return () => clearInterval(id);
  }, []);

  const executeVideoAction = useCallback((action: ActionType) => {
    const settings = settingsRef.current;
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
      case 'next':
        video.seekForward(settings.seekStepSeconds);
        break;
      case 'previous':
        video.seekBackward(settings.seekStepSeconds);
        break;
    }
  }, []);

  const executeContinuousCommands = useCallback(
    (cmds: ContinuousCommand[], video: VideoPlayerMethods | null) => {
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
    },
    []
  );

  const endContinuous = useCallback(() => {
    if (currentContinuousSignIdRef.current === null) return;
    const cmds = continuousEngineRef.current.stop();
    executeContinuousCommands(cmds, videoRef.current);
    currentContinuousSignIdRef.current = null;
    setContinuousMode(null);
    const machine = machineRef.current;
    const { context } = step(machine, { type: 'CONTINUOUS_END' }, Date.now());
    machineRef.current = context;
    setControlState(context.state);
  }, [executeContinuousCommands]);

  const resetControlSession = useCallback(() => {
    endContinuous();
    smootherRef.current.reset();
    lastHandledSignIdRef.current = null;
    lastActionAtRef.current = 0;
    lastDebugAtRef.current = 0;
    setDebugMatch(null);
  }, [endContinuous]);

  const disableControl = useCallback(() => {
    resetControlSession();
    const machine = machineRef.current;
    if (machine.state !== 'OFF') {
      const { context } = step(machine, { type: 'MANUAL_OFF' }, Date.now());
      machineRef.current = context;
      setControlState(context.state);
    }
  }, [resetControlSession]);

  // Leaving the control view (or unmounting the camera) turns control off
  // and clears recognition state so it cannot leak into the next session.
  useEffect(() => {
    if (view !== 'control') {
      disableControl();
    }
  }, [view, disableControl]);

  const handleSignDetected = useCallback(
    (signId: string) => {
      const machine = machineRef.current;
      const state = machine.state;
      const signs = signsRef.current;
      const mappings = mappingsRef.current;
      const settings = settingsRef.current;
      const now = Date.now();

      const sign = signs.find((s) => s.id === signId);
      // Reserved signs never carry actions; explicit valid mappings fall back
      // to the action stamped on the sign itself (wizard recordings).
      const action = resolveSignAction(sign, mappings);
      const isWake = sign?.reserved === 'wake';
      const isLock = sign?.reserved === 'lock';

      if (state === 'LOCKED') {
        if (!isWake) return;
        if (signId === lastHandledSignIdRef.current) return;
        lastHandledSignIdRef.current = signId;
        const { context } = step(machine, { type: 'WAKE_SIGN' }, now);
        machineRef.current = context;
        setControlState(context.state);
        return;
      }

      if (state !== 'ACTIVE') return;

      if (isLock) {
        // Latch the lock sign so holding it in LOCKED cannot repeat anything.
        if (signId === lastHandledSignIdRef.current) return;
        lastHandledSignIdRef.current = signId;
        endContinuous();
        const { context } = step(machine, { type: 'LOCK_SIGN' }, now);
        machineRef.current = context;
        setControlState(context.state);
        return;
      }

      if (isWake) {
        // Wake sign while ACTIVE counts as activity. Latch it so an idle
        // timeout while it is still held cannot instantly re-wake.
        lastHandledSignIdRef.current = signId;
        const { context } = step(machine, { type: 'WAKE_SIGN' }, now);
        machineRef.current = context;
        if (context.state !== state) setControlState(context.state);
        return;
      }

      if (action) {
        // One execution per hold, throttled by the configured cooldown.
        if (signId === lastHandledSignIdRef.current) {
          // Still an active recognized sign: keep the session alive.
          const { context } = step(machine, { type: 'OTHER_SIGN' }, now);
          machineRef.current = context;
          return;
        }
        // Latch before the cooldown check so a throttled hold does not fire
        // later on the same hold once the cooldown expires.
        lastHandledSignIdRef.current = signId;
        if (now - lastActionAtRef.current < settings.cooldownMs) {
          const { context } = step(machine, { type: 'OTHER_SIGN' }, now);
          machineRef.current = context;
          return;
        }
        lastActionAtRef.current = now;
        const { context } = step(machine, { type: 'OTHER_SIGN' }, now);
        machineRef.current = context;
        setControlState(context.state);
        executeVideoAction(action);
      }
    },
    [endContinuous, executeVideoAction]
  );

  const handleLandmarks = useCallback(
    (result: TrackerResult) => {
      const { hands, timestamp } = result;
      setHandsCount(hands.length);

      const signs = signsRef.current;
      const mappings = mappingsRef.current;
      const settings = settingsRef.current;
      const machine = machineRef.current;
      const smoother = smootherRef.current;
      const engine = continuousEngineRef.current;

      const now = timestamp;

      if (hands.length === 0) {
        smoother.reset();
        lastHandledSignIdRef.current = null;
        setDebugMatch(null);
        endContinuous();
        return;
      }

      // Only actionable signs participate: stale unmapped duplicates in a
      // long-lived profile must not steal matches from the mapped signs.
      const activeSigns = buildActiveSigns(signs, mappings);

      // Match each hand only against signs recorded with that same hand role,
      // so left-hand signs work even when the preferred hand setting is right.
      const candidates: { sign: Sign; distance: number; matched: boolean }[] = [];
      let nearest: { name: string | null; distance: number } | null = null;
      for (const hand of hands) {
        const role = handRoleForHandedness(hand.handedness);
        const roleSigns = activeSigns.filter((s) => s.handRole === role);
        if (roleSigns.length === 0) continue;
        const match = matchVector(hand.landmarks, roleSigns, {
          k: settings.kNeighbors,
          threshold: 0.18,
          minSampleConfidence: 0.5,
        });
        if (match.sign && (!nearest || match.distance < nearest.distance)) {
          nearest = { name: match.sign.name, distance: match.distance };
        }
        if (match.matched && match.sign) {
          candidates.push({ sign: match.sign, distance: match.distance, matched: true });
        }
      }

      if (now - lastDebugAtRef.current > 200) {
        lastDebugAtRef.current = now;
        setDebugMatch(nearest);
      }

      // Prefer the sign the smoother is already tracking (hysteresis) when it
      // is still matched; otherwise take the closest confident match.
      let confirmedSign: Sign | null = null;
      if (candidates.length > 0) {
        const confirmedId = smoother.confirmedSign;
        const preferred = confirmedId
          ? candidates.find((c) => c.sign.id === confirmedId)
          : undefined;
        confirmedSign = (
          preferred ??
          candidates.reduce((best, c) => (c.distance < best.distance ? c : best))
        ).sign;
      }

      const confirmedSignId = confirmedSign?.id ?? null;
      const emittedSignId = smoother.observe(confirmedSignId, now);

      if (!emittedSignId) {
        // Do not reset the smoother here: it needs its rolling window and hold
        // timer across frames to confirm a sign. It already reports null until
        // the sign has majority support and has been held long enough.
        endContinuous();
        lastHandledSignIdRef.current = null;
        return;
      }

      const emittedSign = signs.find((s) => s.id === emittedSignId);
      const mapping = mappings.find((m) => m.signId === emittedSignId);
      const action = resolveSignAction(emittedSign, mappings);
      const mode = action ? continuousModeFor(action) : null;

      // Continuous modes only engage while ACTIVE and only while both hands
      // are visible (one hand holds the mode sign, the opposite hand drives it).
      if (mode && machine.state === 'ACTIVE') {
        const driverRole: HandRole = driverRoleForTrigger(
          emittedSign?.handRole ?? 'right'
        );
        const driverHand = hands.find(
          (h) => handRoleForHandedness(h.handedness) === driverRole
        );
        if (!driverHand) {
          endContinuous();
          return;
        }
        const anchor = { x: driverHand.wrist.x, y: driverHand.wrist.y };
        const video = videoRef.current;
        const videoState = {
          currentTime: video?.getCurrentTime() ?? 0,
          duration: video?.getDuration() ?? 0,
          volume: video?.getVolume() ?? 0,
          playbackRate: video?.getPlaybackRate() ?? 1,
          paused: video?.isPaused() ?? true,
        };

        if (currentContinuousSignIdRef.current !== emittedSignId) {
          engine.reconfigure({
            scrubSensitivity: settings.scrubSensitivity,
            volumeSensitivity: settings.volumeSensitivity,
            seekStepSeconds: settings.seekStepSeconds,
            holdSpeedRate: mapping?.holdSpeedRate ?? emittedSign?.holdSpeedRate ?? 2.0,
          });
          currentContinuousSignIdRef.current = emittedSignId;
          setContinuousMode(mode);
          const startCmds = engine.start(mode, anchor.x, anchor.y, now, videoState);
          executeContinuousCommands(startCmds, video);
          const { context } = step(machine, { type: 'CONTINUOUS_START' }, Date.now());
          machineRef.current = context;
          setControlState(context.state);
        } else {
          const cmds = engine.update(anchor, videoState, now);
          executeContinuousCommands(cmds, video);
        }
        return;
      }

      endContinuous();
      handleSignDetected(emittedSignId);
    },
    [endContinuous, executeContinuousCommands, handleSignDetected]
  );

  const toggleControl = useCallback(() => {
    const machine = machineRef.current;
    if (machine.state === 'OFF') {
      resetControlSession();
      const { context } = step(machine, { type: 'MANUAL_ON' }, Date.now());
      machineRef.current = context;
      setControlState(context.state);
    } else {
      disableControl();
    }
  }, [disableControl, resetControlSession]);

  const openRecord = useCallback((meta: RecordMeta, returnView: View) => {
    setRecordMeta(meta);
    setRecordReturnView(returnView);
    setView('record');
  }, []);

  const handleSignRecorded = useCallback(
    (sign: Sign) => {
      addSign(sign);
      const action = sign.reserved ? undefined : sign.action;
      if (sign.reserved && sign.action) {
        updateSign(sign.id, { action: undefined });
      }
      // Signs recorded from the wizard carry their action intent; create the
      // matching action mapping so the sign is live immediately.
      if (action) {
        // One sign per action: clear stamped actions on other signs and
        // replace mappings that point at another sign for this action.
        for (const other of loadSigns()) {
          if (other.id !== sign.id && other.action === action) {
            updateSign(other.id, { action: undefined });
          }
        }
        const mappings = loadMappings().filter(
          (m) => m.signId !== sign.id && m.action !== action
        );
        mappings.push({ signId: sign.id, action, holdSpeedRate: sign.holdSpeedRate });
        saveMappings(mappings);
      }
      signsRef.current = loadSigns();
      mappingsRef.current = loadMappings();
      // Returning to the wizard after recording: advance past the step just
      // completed (wake → lock → actions). Stay on 'record-actions' so more
      // action signs can be recorded.
      if (recordReturnView === 'wizard') {
        setWizardStep((prev) => {
          if (prev === 'record-wake') return 'record-lock';
          if (prev === 'record-lock') return 'record-actions';
          return prev;
        });
      }
      setView(recordReturnView);
    },
    [recordReturnView]
  );

  const isControlView = view === 'control';
  const isSignsView = view === 'signs';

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

      {view === 'wizard' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <Wizard
            initialStep={wizardStep}
            onStepChange={setWizardStep}
            onRecordSign={(id, name, reserved) =>
              openRecord(
                { name, reserved, action: reserved ? undefined : (id as ActionType) },
                'wizard'
              )
            }
            onOpenAccuracy={(signId) => {
              setAccuracySignId(signId);
              setAccuracyReturnView('wizard');
              setView('accuracy-test');
            }}
            onSetupComplete={() => setView('control')}
          />
        </div>
      )}
      {view === 'accuracy-test' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <AccuracyTest initialSignId={accuracySignId} onFinish={() => setView(accuracyReturnView)} />
        </div>
      )}
      {view === 'record' && (
        <div style={{ flex: 1, overflow: 'hidden' }}>
          <RecordSign
            signName={recordMeta.name}
            reserved={recordMeta.reserved}
            action={recordMeta.action}
            initialHandRole={settingsRef.current.dominantHand}
            onSignRecorded={handleSignRecorded}
            onCancel={() => setView(recordReturnView)}
          />
        </div>
      )}
      {isControlView || isSignsView ? (
        <>
          <nav style={{ padding: '8px 24px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', gap: 16 }}>
            <button
              onClick={() => setView('control')}
              style={{
                padding: '6px 12px',
                borderRadius: 4,
                border: `1px solid ${isControlView ? '#2563eb' : '#cbd5e1'}`,
                background: isControlView ? '#eff6ff' : 'transparent',
                color: isControlView ? '#2563eb' : '#475569',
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
                border: `1px solid ${isSignsView ? '#2563eb' : '#cbd5e1'}`,
                background: isSignsView ? '#eff6ff' : 'transparent',
                color: isSignsView ? '#2563eb' : '#475569',
                cursor: 'pointer',
                fontSize: 13,
              }}
            >
              Sign manager
            </button>
            <button
              onClick={() => openRecord({}, 'control')}
              style={{
                padding: '6px 12px',
                borderRadius: 4,
                border: '1px solid #cbd5e1',
                background: 'transparent',
                color: '#475569',
                cursor: 'pointer',
                fontSize: 13,
              }}
            >
              Record sign
            </button>
          </nav>

          {isControlView ? (
            <div style={{ flex: 1, overflow: 'hidden', position: 'relative', display: 'flex' }}>
              <div style={{ flex: 0.6, borderRight: '1px solid #e2e8f0', overflow: 'hidden' }}>
                <CameraTracker
                  autoStart
                  controlActive={controlState !== 'OFF'}
                  config={TRACKER_CONFIG}
                  onResult={handleLandmarks}
                  onCameraStatus={(active, error) => {
                    setCameraActive(active);
                    if (!active) {
                      setDebugMatch(null);
                      disableControl();
                    }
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
        </>
      ) : null}
      {view === 'control' && (
        <footer style={{ padding: '8px 24px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', fontSize: 12, color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
          <div>
            {controlState === 'OFF'
              ? '⚪ Control off'
              : controlState === 'LOCKED'
              ? '🔒 Locked'
              : '✅ Active'}
            {controlState === 'OFF'
              ? ' — click Enable control to start'
              : controlState === 'LOCKED'
              ? ' — show your wake sign'
              : ' — hold a recorded sign'}
            &nbsp;•&nbsp;
            {cameraActive ? '🟢 Camera' : '⚪ Camera off'}
            &nbsp;•&nbsp;
            Hands: {handsCount}
            {continuousMode ? ` | Mode: ${continuousMode}` : ''}
            {debugMatch ? ` | Match: ${debugMatch.name ?? 'none'} (${debugMatch.distance.toFixed(2)})` : ''}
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
      )}
    </div>
  );
}

export default App;
