import { describe, it, expect } from 'vitest';
import { createStateMachine, step, isIdleTimeoutDue } from '../src/core/state-machine';

describe('control state machine', () => {
  it('transitions OFF -> LOCKED -> ACTIVE -> LOCKED -> ACTIVE -> OFF', () => {
    let ctx = createStateMachine({ idleTimeoutMs: 1000 });

    let res = step(ctx, { type: 'MANUAL_ON' }, 0);
    expect(res.context.state).toBe('LOCKED');
    expect(res.actions).toContain('START_CAMERA');
    ctx = res.context;

    res = step(ctx, { type: 'WAKE_SIGN' }, 100);
    expect(res.context.state).toBe('ACTIVE');
    expect(res.context.lastSignTimestamp).toBe(100);
    ctx = res.context;

    res = step(ctx, { type: 'LOCK_SIGN' }, 200);
    expect(res.context.state).toBe('LOCKED');
    expect(res.context.lastSignTimestamp).toBeNull();
    ctx = res.context;

    res = step(ctx, { type: 'WAKE_SIGN' }, 300);
    expect(res.context.state).toBe('ACTIVE');
    ctx = res.context;

    res = step(ctx, { type: 'MANUAL_OFF' }, 400);
    expect(res.context.state).toBe('OFF');
    expect(res.actions).toContain('STOP_CAMERA');
  });

  it('ignores actions while OFF', () => {
    const ctx = createStateMachine();
    for (const type of [
      'WAKE_SIGN',
      'LOCK_SIGN',
      'OTHER_SIGN',
      'IDLE_TIMEOUT',
      'CONTINUOUS_START',
      'CONTINUOUS_END',
    ] as const) {
      const res = step(ctx, { type }, 100);
      expect(res.context.state).toBe('OFF');
    }
  });

  it('only wake sign acts while LOCKED', () => {
    let res = step(createStateMachine(), { type: 'MANUAL_ON' }, 0);
    const locked = res.context;
    for (const type of ['LOCK_SIGN', 'OTHER_SIGN', 'CONTINUOUS_START'] as const) {
      res = step(locked, { type }, 100);
      expect(res.context.state).toBe('LOCKED');
    }
    res = step(locked, { type: 'WAKE_SIGN' }, 200);
    expect(res.context.state).toBe('ACTIVE');
  });

  it('idle timeout fires only after idleTimeoutMs without activity', () => {
    let ctx = createStateMachine({ idleTimeoutMs: 1000 });
    ctx = step(ctx, { type: 'MANUAL_ON' }, 0).context;
    ctx = step(ctx, { type: 'WAKE_SIGN' }, 1000).context;
    expect(isIdleTimeoutDue(ctx, 1500)).toBe(false);
    expect(isIdleTimeoutDue(ctx, 2000)).toBe(true);

    // Other sign refreshes activity timestamp.
    ctx = step(ctx, { type: 'OTHER_SIGN' }, 1900).context;
    expect(isIdleTimeoutDue(ctx, 2000)).toBe(false);
    expect(isIdleTimeoutDue(ctx, 2900)).toBe(true);

    const res = step(ctx, { type: 'IDLE_TIMEOUT' }, 2900);
    expect(res.context.state).toBe('LOCKED');
  });

  it('continuous engagement suspends idle timeout and updates sign timestamp', () => {
    let ctx = createStateMachine({ idleTimeoutMs: 1000 });
    ctx = step(ctx, { type: 'MANUAL_ON' }, 0).context;
    ctx = step(ctx, { type: 'WAKE_SIGN' }, 100).context;

    let res = step(ctx, { type: 'CONTINUOUS_START' }, 200);
    ctx = res.context;
    expect(ctx.continuousEngaged).toBe(true);
    expect(ctx.lastSignTimestamp).toBe(200);
    expect(isIdleTimeoutDue(ctx, 5000)).toBe(false);

    // IDLE_TIMEOUT is ignored while engaged.
    res = step(ctx, { type: 'IDLE_TIMEOUT' }, 5000);
    expect(res.context.state).toBe('ACTIVE');

    // Ending restarts the idle countdown from release time.
    res = step(ctx, { type: 'CONTINUOUS_END' }, 6000);
    ctx = res.context;
    expect(ctx.continuousEngaged).toBe(false);
    expect(ctx.lastSignTimestamp).toBe(6000);
    expect(isIdleTimeoutDue(ctx, 6500)).toBe(false);
    expect(isIdleTimeoutDue(ctx, 7000)).toBe(true);
  });

  it('LOCK_SIGN clears continuous engagement', () => {
    let ctx = createStateMachine({ idleTimeoutMs: 1000 });
    ctx = step(ctx, { type: 'MANUAL_ON' }, 0).context;
    ctx = step(ctx, { type: 'WAKE_SIGN' }, 100).context;
    ctx = step(ctx, { type: 'CONTINUOUS_START' }, 200).context;
    const res = step(ctx, { type: 'LOCK_SIGN' }, 300);
    expect(res.context.state).toBe('LOCKED');
    expect(res.context.continuousEngaged).toBe(false);
  });
});
