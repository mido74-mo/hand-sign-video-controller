import { describe, it, expect } from 'vitest';
import { ContinuousEngine } from '../src/core/continuous';

const baseVideo = { currentTime: 5, duration: 100, volume: 0.5, playbackRate: 1, paused: false };

describe('ContinuousEngine', () => {
  it('scrub seeks relative to start anchor, throttled, and finalizes on stop', () => {
    const engine = new ContinuousEngine({ scrubSensitivity: 1, seekStepSeconds: 10, seekThrottleMs: 200 });
    expect(engine.start('scrub', 0.5, 0.5, 1000, baseVideo)).toEqual([]);
    // +0.1 x => +1s => 6s, but within throttle window.
    expect(engine.update({ x: 0.6, y: 0.5 }, baseVideo, 1050)).toEqual([]);
    // After throttle: emits seek to 6s (dx 0.1 * 10s).
    expect(engine.update({ x: 0.6, y: 0.5 }, baseVideo, 1200)).toEqual([
      { action: 'seek-to', value: 6 },
    ]);
    // Move further but throttled; stop emits finalized seek target.
    expect(engine.update({ x: 0.7, y: 0.5 }, baseVideo, 1250)).toEqual([]);
    const final = engine.stop();
    expect(final).toEqual([{ action: 'seek-to', value: 7, finalize: true }]);
    expect(engine.activeMode).toBeNull();
  });

  it('scrub clamps to [0, duration] and ignores zero duration', () => {
    const engine = new ContinuousEngine({ seekStepSeconds: 10, seekThrottleMs: 0 });
    engine.start('scrub', 0.5, 0.5, 0, { ...baseVideo, currentTime: 1, duration: 10 });
    // Move left a lot: clamps at 0.
    expect(engine.update({ x: 0, y: 0.5 }, { ...baseVideo, duration: 10 }, 100)).toEqual([
      { action: 'seek-to', value: 0 },
    ]);
    engine.stop();

    engine.start('scrub', 0.5, 0.5, 0, { ...baseVideo, currentTime: 1, duration: 10 });
    // Move right a lot: clamps at duration.
    expect(engine.update({ x: 10, y: 0.5 }, { ...baseVideo, duration: 10 }, 100)).toEqual([
      { action: 'seek-to', value: 10 },
    ]);
    engine.stop();

    engine.start('scrub', 0.5, 0.5, 0, { ...baseVideo, duration: 0 });
    expect(engine.update({ x: 0.9, y: 0.5 }, { ...baseVideo, duration: 0 }, 100)).toEqual([]);
    expect(engine.stop()).toEqual([]);
  });

  it('volume adjusts relative to start volume, moving up raises volume, clamped', () => {
    const engine = new ContinuousEngine({ volumeSensitivity: 1 });
    expect(engine.start('volume', 0.5, 0.5, 0, { ...baseVideo, volume: 0.2 })).toEqual([]);
    // Move hand up (y decreases) by 0.2 => volume +0.2.
    expect(engine.update({ x: 0.5, y: 0.3 }, { ...baseVideo, volume: 0.2 }, 100)).toEqual([
      { action: 'volume-set', value: 0.4 },
    ]);
    // Repeated same position doesn't re-emit.
    expect(engine.update({ x: 0.5, y: 0.3 }, { ...baseVideo, volume: 0.2 }, 200)).toEqual([]);
    // Move up hugely: clamps at 1.
    expect(engine.update({ x: 0.5, y: -5 }, { ...baseVideo, volume: 0.2 }, 300)).toEqual([
      { action: 'volume-set', value: 1 },
    ]);
    // Move below start: target clamps to 0 and is emitted immediately.
    expect(engine.update({ x: 0.5, y: 0.9 }, { ...baseVideo, volume: 0.2 }, 400)).toEqual([
      { action: 'volume-set', value: 0 },
    ]);
    // Stop does not duplicate a command already matching the final target.
    expect(engine.stop()).toEqual([]);
  });

  it('hold-speed sets rate on start and restores previous rate on stop', () => {
    const engine = new ContinuousEngine({ holdSpeedRate: 2 });
    expect(
      engine.start('hold-speed', 0.5, 0.5, 0, { ...baseVideo, playbackRate: 1.25 })
    ).toEqual([{ action: 'rate-set', value: 2 }]);
    expect(engine.update({ x: 0.5, y: 0.5 }, baseVideo, 100)).toEqual([]);
    expect(engine.stop()).toEqual([{ action: 'rate-set', value: 1.25, finalize: true }]);
  });

  it('switching modes finalizes previous hold-speed before starting next mode', () => {
    const engine = new ContinuousEngine({ holdSpeedRate: 2 });
    engine.start('hold-speed', 0.5, 0.5, 0, { ...baseVideo, playbackRate: 1.5 });
    const cmds = engine.start('scrub', 0.5, 0.5, 100, baseVideo);
    expect(cmds).toEqual([{ action: 'rate-set', value: 1.5, finalize: true }]);
    expect(engine.activeMode).toBe('scrub');
  });

  it('reconfigure updates sensitivities used by active mode', () => {
    const engine = new ContinuousEngine({ seekStepSeconds: 10, seekThrottleMs: 0 });
    engine.start('scrub', 0.5, 0.5, 0, { ...baseVideo, currentTime: 0 });
    engine.reconfigure({ seekStepSeconds: 20 });
    const cmds = engine.update({ x: 0.6, y: 0.5 }, baseVideo, 100);
    expect(cmds).toHaveLength(1);
    expect(cmds[0].action).toBe('seek-to');
    expect(cmds[0].value).toBeCloseTo(2, 6);
  });

  it('onTrackingLost finalizes like stop', () => {
    const engine = new ContinuousEngine({ holdSpeedRate: 2 });
    engine.start('hold-speed', 0.5, 0.5, 0, { ...baseVideo, playbackRate: 1 });
    expect(engine.onTrackingLost()).toEqual([{ action: 'rate-set', value: 1, finalize: true }]);
    expect(engine.activeMode).toBeNull();
  });
});
