import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from '../src/App';
import {
  saveSigns,
  loadSigns,
  saveMappings,
  saveSettings,
  setSetupComplete,
} from '../src/storage/signs';
import { DEFAULT_SETTINGS, type ActionType, type HandRole, type ReservedSign, type Sign } from '../src/types/sign';

const hoisted = vi.hoisted(() => ({
  cameraProps: null as null | {
    controlActive?: boolean;
    onResult?: (result: {
      hands: {
        handedness: 'Left' | 'Right';
        landmarks: number[];
        confidence: number;
        wrist: { x: number; y: number };
      }[];
      timestamp: number;
    }) => void;
    onCameraStatus?: (active: boolean, error?: string) => void;
  },
  videoApi: {
    playPause: vi.fn(),
    muteUnmute: vi.fn(),
    fullscreen: vi.fn(),
    seekForward: vi.fn(),
    seekBackward: vi.fn(),
    volumeUp: vi.fn(),
    volumeDown: vi.fn(),
    rateUp: vi.fn(),
    rateDown: vi.fn(),
    seekTo: vi.fn(),
    setVolume: vi.fn(),
    setRate: vi.fn(),
    loadVideo: vi.fn(),
    getCurrentTime: vi.fn(() => 10),
    getDuration: vi.fn(() => 100),
    getVolume: vi.fn(() => 0.8),
    getPlaybackRate: vi.fn(() => 1),
    isPaused: vi.fn(() => false),
  },
}));

vi.mock('../src/components/CameraTracker', async () => {
  const React = await import('react');
  return {
    default: (props: NonNullable<typeof hoisted.cameraProps>) => {
      hoisted.cameraProps = props;
      return React.createElement('div', { 'data-testid': 'camera-tracker' });
    },
  };
});

vi.mock('../src/components/VideoPlayer', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef(function MockVideoPlayer(_props, ref) {
      React.useImperativeHandle(ref, () => hoisted.videoApi);
      return React.createElement('div', { 'data-testid': 'video-player' });
    }),
  };
});

function vec(value: number): number[] {
  return new Array(63).fill(value);
}

function makeSign(
  id: string,
  name: string,
  landmarks: number[],
  opts: { reserved?: ReservedSign; action?: ActionType; handRole?: HandRole } = {}
): Sign {
  return {
    id,
    name,
    samples: [{ landmarks, confidence: 0.9, timestamp: 0 }],
    handRole: opts.handRole ?? 'right',
    reserved: opts.reserved,
    action: opts.action,
    createdAt: 0,
    updatedAt: 0,
  };
}

const WAKE = vec(-1);
const LOCK = vec(-0.5);
const PLAY = vec(0);
const SCRUB = vec(0.5);
const UNMATCHED = vec(10);

function seedStorage(settings: Partial<typeof DEFAULT_SETTINGS> = {}) {
  localStorage.clear();
  saveSigns([
    makeSign('wake', 'Wake', WAKE, { reserved: 'wake' }),
    makeSign('lock', 'Lock', LOCK, { reserved: 'lock' }),
    // Stamped action only (no explicit mapping): tests fallback to sign.action.
    makeSign('play', 'Play', PLAY, { action: 'play-pause' }),
    // No stamped action: tests mapping lookup.
    makeSign('scrub', 'Scrub', SCRUB),
  ]);
  saveMappings([{ signId: 'scrub', action: 'scrub' }]);
  saveSettings({
    ...DEFAULT_SETTINGS,
    dominantHand: 'right',
    holdTimeMs: 100,
    cooldownMs: 1000,
    idleTimeoutMs: 2000,
    ...settings,
  });
  setSetupComplete(true);
}

function emitFrame(
  timestamp: number,
  dominantLandmarks: number[],
  nonDominantWrist?: { x: number; y: number }
) {
  const hands: {
    handedness: 'Left' | 'Right';
    landmarks: number[];
    confidence: number;
    wrist: { x: number; y: number };
  }[] = [
    {
      handedness: 'Right',
      landmarks: dominantLandmarks,
      confidence: 0.9,
      wrist: { x: 0.5, y: 0.5 },
    },
  ];
  if (nonDominantWrist) {
    hands.push({
      handedness: 'Left',
      landmarks: vec(9),
      confidence: 0.9,
      wrist: nonDominantWrist,
    });
  }
  hoisted.cameraProps?.onResult?.({ hands, timestamp });
}

function feedSeries(
  start: number,
  count: number,
  step: number,
  dominantLandmarks: number[],
  nonDominantWrist?: { x: number; y: number }
) {
  act(() => {
    for (let i = 0; i < count; i += 1) {
      emitFrame(start + i * step, dominantLandmarks, nonDominantWrist);
    }
  });
}

interface TestHand {
  handedness: 'Left' | 'Right';
  landmarks: number[];
  wrist?: { x: number; y: number };
}

function emitHands(timestamp: number, hands: TestHand[]) {
  hoisted.cameraProps?.onResult?.({
    hands: hands.map((hand) => ({
      handedness: hand.handedness,
      landmarks: hand.landmarks,
      confidence: 0.9,
      wrist: hand.wrist ?? { x: 0.5, y: 0.5 },
    })),
    timestamp,
  });
}

function feedHands(start: number, count: number, step: number, hands: TestHand[]) {
  act(() => {
    for (let i = 0; i < count; i += 1) {
      emitHands(start + i * step, hands);
    }
  });
}

describe('App control pipeline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_700_000_000_000));
    vi.clearAllMocks();
    seedStorage();
    hoisted.cameraProps = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('wakes, runs a discrete action once per hold with cooldown, and locks', () => {
    render(<App />);

    expect(screen.getByText(/Control off/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    expect(screen.getByText(/Locked/)).toBeInTheDocument();

    // Hold wake sign: 6 matching frames + hold time -> ACTIVE.
    feedSeries(0, 6, 50, WAKE);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Transition wake -> play sign (needs 8 frames to take over majority + hold).
    feedSeries(300, 8, 50, PLAY);
    expect(hoisted.videoApi.playPause).toHaveBeenCalledTimes(1);

    // Continuing to hold the same sign does not retrigger the action.
    feedSeries(700, 1, 50, PLAY);
    expect(hoisted.videoApi.playPause).toHaveBeenCalledTimes(1);

    // Release, then re-hold within cooldown: throttled, no extra action.
    feedSeries(750, 10, 50, UNMATCHED);
    feedSeries(1250, 6, 50, PLAY);
    expect(hoisted.videoApi.playPause).toHaveBeenCalledTimes(1);

    // Advance past cooldown (still below idle timeout), release and re-hold.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    feedSeries(1600, 10, 50, UNMATCHED);
    feedSeries(2100, 6, 50, PLAY);
    expect(hoisted.videoApi.playPause).toHaveBeenCalledTimes(2);

    // Lock sign returns to LOCKED.
    feedSeries(2400, 10, 50, UNMATCHED);
    feedSeries(2850, 6, 50, LOCK);
    expect(screen.getByText(/Locked/)).toBeInTheDocument();

    // Action signs are ignored while LOCKED.
    feedSeries(3150, 16, 50, PLAY);
    expect(hoisted.videoApi.playPause).toHaveBeenCalledTimes(2);
  });

  it('runs continuous scrub only with both hands and finalizes on release', () => {
    seedStorage();
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    feedSeries(0, 6, 50, WAKE);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Scrub sign emitted without a non-dominant hand: continuous mode must not engage.
    feedSeries(300, 8, 50, SCRUB);
    expect(screen.queryByText(/Mode: scrub/)).not.toBeInTheDocument();
    expect(hoisted.videoApi.seekTo).not.toHaveBeenCalled();

    // Both hands present: mode starts with anchor x=0.5 at timestamp 700.
    act(() => {
      emitFrame(700, SCRUB, { x: 0.5, y: 0.5 });
    });
    expect(screen.getByText(/Mode: scrub/)).toBeInTheDocument();
    expect(hoisted.videoApi.seekTo).not.toHaveBeenCalled();

    // Within throttle window: no seek emitted yet.
    act(() => {
      emitFrame(750, SCRUB, { x: 0.6, y: 0.5 });
    });
    expect(hoisted.videoApi.seekTo).not.toHaveBeenCalled();

    // After throttle: dx=0.2 => startTime 10 + 0.2*10 = 12s.
    act(() => {
      emitFrame(900, SCRUB, { x: 0.7, y: 0.5 });
    });
    expect(hoisted.videoApi.seekTo).toHaveBeenCalledTimes(1);
    expect(hoisted.videoApi.seekTo).toHaveBeenLastCalledWith(12);

    // Move to x=0.8 while throttled (deferred final target 13s).
    act(() => {
      emitFrame(950, SCRUB, { x: 0.8, y: 0.5 });
    });
    expect(hoisted.videoApi.seekTo).toHaveBeenCalledTimes(1);

    // Non-dominant hand leaves frame: finalize seek to 13s and disengage.
    act(() => {
      emitFrame(1000, SCRUB);
    });
    expect(hoisted.videoApi.seekTo).toHaveBeenCalledTimes(2);
    expect(hoisted.videoApi.seekTo).toHaveBeenLastCalledWith(13);
    expect(screen.queryByText(/Mode: scrub/)).not.toBeInTheDocument();
  });

  it('idles back to LOCKED, disables control on view leave, and on camera loss', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    feedSeries(0, 6, 50, WAKE);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Idle timeout elapsed -> LOCKED and smoother reset.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText(/Locked/)).toBeInTheDocument();

    // Re-wake from a fresh smoother state.
    feedSeries(1000, 6, 50, WAKE);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Leaving the Control view disables control.
    fireEvent.click(screen.getByRole('button', { name: 'Sign manager' }));
    fireEvent.click(screen.getByRole('button', { name: 'Control' }));
    expect(screen.getByText(/Control off/)).toBeInTheDocument();

    // Re-enable, then a camera failure disables control.
    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    expect(screen.getByText(/Locked/)).toBeInTheDocument();
    act(() => {
      hoisted.cameraProps?.onCameraStatus?.(false, 'Camera denied');
    });
    expect(screen.getByText(/Control off/)).toBeInTheDocument();
  });

  it('recognizes left-hand mapped actions even when the preferred hand is right', () => {
    seedStorage();
    saveSigns([
      ...loadSigns(),
      makeSign('previous-left', 'Previous left', vec(2), {
        action: 'previous',
        handRole: 'left',
      }),
    ]);

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    feedHands(0, 6, 50, [{ handedness: 'Right', landmarks: WAKE }]);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Left hand alone performs the mapped 'previous' sign.
    feedHands(300, 8, 50, [{ handedness: 'Left', landmarks: vec(2) }]);
    expect(hoisted.videoApi.seekBackward).toHaveBeenCalledTimes(1);
    expect(hoisted.videoApi.seekBackward).toHaveBeenCalledWith(10);
  });

  it('ignores stale unmapped duplicates that are closer than the active sign', () => {
    seedStorage();
    const stale = vec(0.1);
    // Unmapped duplicate recording: an exact match for this probe would win
    // nearest-neighbor matching if stale profile history were included.
    saveSigns([...loadSigns(), makeSign('stale-play', 'Stale play', stale)]);

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    feedSeries(0, 6, 50, WAKE);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Active play sign sits at vec(0), distance 0.1 from the probe (< 0.18).
    feedSeries(300, 8, 50, stale);
    expect(hoisted.videoApi.playPause).toHaveBeenCalledTimes(1);
  });

  it('drives a left-hand continuous sign with the right hand', () => {
    localStorage.clear();
    saveSigns([
      makeSign('wake', 'Wake', WAKE, { reserved: 'wake', handRole: 'right' }),
      makeSign('lock', 'Lock', LOCK, { reserved: 'lock', handRole: 'right' }),
      makeSign('scrub-left', 'Scrub left', SCRUB, {
        action: 'scrub',
        handRole: 'left',
      }),
    ]);
    saveMappings([{ signId: 'scrub-left', action: 'scrub' }]);
    saveSettings({
      ...DEFAULT_SETTINGS,
      dominantHand: 'right',
      holdTimeMs: 100,
      cooldownMs: 1000,
      idleTimeoutMs: 2000,
    });
    setSetupComplete(true);

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    feedHands(0, 6, 50, [{ handedness: 'Right', landmarks: WAKE }]);
    expect(screen.getByText(/Active/)).toBeInTheDocument();

    // Left-hand scrub sign without the right driver: no continuous mode.
    feedHands(300, 8, 50, [{ handedness: 'Left', landmarks: SCRUB }]);
    expect(screen.queryByText(/Mode: scrub/)).not.toBeInTheDocument();
    expect(hoisted.videoApi.seekTo).not.toHaveBeenCalled();

    // Right hand appears as the driver, anchored at x=0.5.
    act(() => {
      emitHands(700, [
        { handedness: 'Left', landmarks: SCRUB },
        { handedness: 'Right', landmarks: vec(9), wrist: { x: 0.5, y: 0.5 } },
      ]);
    });
    expect(screen.getByText(/Mode: scrub/)).toBeInTheDocument();
    expect(hoisted.videoApi.seekTo).not.toHaveBeenCalled();

    // Within throttle window: no seek yet.
    act(() => {
      emitHands(750, [
        { handedness: 'Left', landmarks: SCRUB },
        { handedness: 'Right', landmarks: vec(9), wrist: { x: 0.6, y: 0.5 } },
      ]);
    });
    expect(hoisted.videoApi.seekTo).not.toHaveBeenCalled();

    // After throttle: dx=0.2 => startTime 10 + 0.2*10 = 12s.
    act(() => {
      emitHands(900, [
        { handedness: 'Left', landmarks: SCRUB },
        { handedness: 'Right', landmarks: vec(9), wrist: { x: 0.7, y: 0.5 } },
      ]);
    });
    expect(hoisted.videoApi.seekTo).toHaveBeenCalledTimes(1);
    expect(hoisted.videoApi.seekTo).toHaveBeenLastCalledWith(12);

    // Move to x=0.8 while throttled (deferred final target 13s).
    act(() => {
      emitHands(950, [
        { handedness: 'Left', landmarks: SCRUB },
        { handedness: 'Right', landmarks: vec(9), wrist: { x: 0.8, y: 0.5 } },
      ]);
    });
    expect(hoisted.videoApi.seekTo).toHaveBeenCalledTimes(1);

    // Right driver leaves frame: finalize seek to 13s and disengage.
    act(() => {
      emitHands(1000, [{ handedness: 'Left', landmarks: SCRUB }]);
    });
    expect(hoisted.videoApi.seekTo).toHaveBeenCalledTimes(2);
    expect(hoisted.videoApi.seekTo).toHaveBeenLastCalledWith(13);
    expect(screen.queryByText(/Mode: scrub/)).not.toBeInTheDocument();
  });

  it('asks the camera to start when control is enabled', () => {
    render(<App />);
    expect(hoisted.cameraProps?.controlActive).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Enable control' }));
    expect(hoisted.cameraProps?.controlActive).toBe(true);
  });
});
