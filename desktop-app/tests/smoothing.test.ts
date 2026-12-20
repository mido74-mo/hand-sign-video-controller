import { describe, it, expect } from 'vitest';
import { SignSmoother } from '../src/core/smoothing';

describe('SignSmoother', () => {
  it('requires majority support and hold time before emitting', () => {
    const smoother = new SignSmoother({ windowSize: 10, requiredMatches: 6, holdTimeMs: 500 });

    // First 5 matches are not enough support yet.
    for (let i = 0; i < 5; i += 1) {
      expect(smoother.observe('a', i * 50)).toBeNull();
    }
    // 6th match reaches required majority but hold time has not elapsed.
    expect(smoother.observe('a', 250)).toBeNull();
    // Still held at 400ms: not enough hold time.
    expect(smoother.observe('a', 400)).toBeNull();
    // At 500ms from confirmation start, emit.
    expect(smoother.observe('a', 500)).toBe('a');
    // Keeps emitting while held.
    expect(smoother.observe('a', 550)).toBe('a');
  });

  it('rejects a single-frame flicker', () => {
    const smoother = new SignSmoother();
    expect(smoother.observe(null, 0)).toBeNull();
    expect(smoother.observe('a', 50)).toBeNull();
    for (let t = 100; t <= 2000; t += 50) {
      expect(smoother.observe(null, t)).toBeNull();
    }
  });

  it('tolerates one missed frame once emitted (majority window)', () => {
    const smoother = new SignSmoother({ windowSize: 5, requiredMatches: 3, holdTimeMs: 100 });
    expect(smoother.observe('a', 0)).toBeNull();
    expect(smoother.observe('a', 10)).toBeNull();
    expect(smoother.observe('a', 20)).toBeNull();
    expect(smoother.observe('a', 100)).toBe('a');
    // Window now has 4 a's; one null still leaves majority (4 >= 3).
    expect(smoother.observe(null, 150)).toBe('a');
  });

  it('restarts the hold period when the leader changes', () => {
    const smoother = new SignSmoother({ windowSize: 5, requiredMatches: 3, holdTimeMs: 100 });
    // A has majority but hold not met.
    smoother.observe('a', 0);
    smoother.observe('a', 10);
    smoother.observe('a', 20);
    expect(smoother.observe('a', 50)).toBeNull();
    // B takes over the window on the 3rd frame (at 80ms).
    smoother.observe('b', 60);
    smoother.observe('b', 70);
    expect(smoother.observe('b', 80)).toBeNull(); // leader changes, hold restarts
    expect(smoother.observe('b', 90)).toBeNull();
    expect(smoother.observe('b', 160)).toBeNull(); // only 80ms since leader change
    expect(smoother.observe('b', 180)).toBe('b'); // >=100ms since leader change
  });

  it('releases emission when majority support drops below required', () => {
    const smoother = new SignSmoother({ windowSize: 4, requiredMatches: 3, holdTimeMs: 50 });
    smoother.observe('a', 0);
    smoother.observe('a', 10);
    smoother.observe('a', 20);
    expect(smoother.observe('a', 50)).toBe('a');
    // Two nulls in a 4-frame window leave only 2 a's < required 3.
    expect(smoother.observe(null, 60)).toBe('a');
    expect(smoother.observe(null, 70)).toBeNull();
    expect(smoother.emittedSign).toBeNull();
  });

  it('resets all state', () => {
    const smoother = new SignSmoother({ windowSize: 5, requiredMatches: 3, holdTimeMs: 50 });
    smoother.observe('a', 0);
    smoother.observe('a', 10);
    smoother.observe('a', 20);
    expect(smoother.observe('a', 100)).toBe('a');
    smoother.reset();
    expect(smoother.emittedSign).toBeNull();
    expect(smoother.confirmedSign).toBeNull();
    // Fresh hold required after reset.
    expect(smoother.observe('a', 200)).toBeNull();
  });

  it('release clears emitted/current sign', () => {
    const smoother = new SignSmoother({ windowSize: 5, requiredMatches: 3, holdTimeMs: 50 });
    smoother.observe('a', 0);
    smoother.observe('a', 10);
    smoother.observe('a', 20);
    expect(smoother.observe('a', 100)).toBe('a');
    smoother.release('a');
    expect(smoother.emittedSign).toBeNull();
    expect(smoother.confirmedSign).toBeNull();
  });
});
