/**
 * Temporal smoothing for sign recognition (spec Phase D3).
 *
 * A sign only counts after being matched over a majority of recent frames and
 * held for the configured hold time. Single-frame flickers are rejected.
 *
 * Pure TypeScript — no browser or camera dependencies.
 */

export interface SmoothingOptions {
  /** Size of the sliding frame window (default 10). */
  windowSize?: number;
  /** Minimum matches within the window to confirm a sign (default 6). */
  requiredMatches?: number;
  /** Hold time in ms before a confirmed sign is emitted (default 500). */
  holdTimeMs?: number;
}

export const DEFAULT_SMOOTHING_OPTIONS: Required<SmoothingOptions> = {
  windowSize: 10,
  requiredMatches: 6,
  holdTimeMs: 500,
};

export interface FrameObservation {
  signId: string | null;
  timestamp: number;
}

/**
 * Engine that smooths raw per-frame match results into stable sign emissions.
 *
 * State transitions:
 *  - idle: no sign confirmed recently
 *  - confirming: a sign is being matched across the window
 *  - held: the sign has been held long enough to emit
 */
export class SignSmoother {
  private options: Required<SmoothingOptions>;
  private window: FrameObservation[] = [];
  private currentSignId: string | null = null;
  private confirmStartTime: number | null = null;
  private emittedSignId: string | null = null;
  private emissionTimestamp: number | null = null;

  constructor(options: SmoothingOptions = {}) {
    this.options = { ...DEFAULT_SMOOTHING_OPTIONS, ...options };
  }

  /**
   * Feed one frame's match result. Returns the sign id to emit, or null.
   *
   * Uses a majority vote over the trailing window so a single missed frame or
   * a one-frame wrong-sign flicker does not break a held sign. The latch is
   * released when the sign loses majority support in the window.
   */
  observe(signId: string | null, timestamp: number = Date.now()): string | null {
    this.window.push({ signId, timestamp });
    while (this.window.length > this.options.windowSize) {
      this.window.shift();
    }

    // Count matches per sign in the trailing window (nulls are "no match").
    const counts = new Map<string, number>();
    for (const o of this.window) {
      if (o.signId !== null) {
        counts.set(o.signId, (counts.get(o.signId) ?? 0) + 1);
      }
    }

    // If the tracked sign has drained completely from the window, clear all
    // state so the next performance starts fresh.
    if (this.currentSignId !== null && !counts.has(this.currentSignId)) {
      this.currentSignId = null;
      this.confirmStartTime = null;
      this.emittedSignId = null;
      this.emissionTimestamp = null;
    }

    // Pick the sign with the most matches in the window. Tie-break in favor
    // of the current candidate, then the sign observed on this frame.
    let leader: string | null = null;
    let leaderCount = 0;
    for (const [id, count] of counts) {
      if (count > leaderCount) {
        leader = id;
        leaderCount = count;
      }
    }
    if (leaderCount > 0) {
      if (
        this.currentSignId !== null &&
        counts.get(this.currentSignId) === leaderCount
      ) {
        leader = this.currentSignId;
      } else if (signId !== null && counts.get(signId) === leaderCount) {
        leader = signId;
      }
    }

    if (leader !== this.currentSignId) {
      // Majority moved to a different sign (or drained away): release the
      // previous latch and start a fresh hold period for the new candidate.
      if (this.emittedSignId !== null) {
        this.emittedSignId = null;
        this.emissionTimestamp = null;
      }
      this.currentSignId = leader;
      this.confirmStartTime = leader === null ? null : timestamp;
    }

    if (leader === null) {
      return null;
    }

    if (leaderCount < this.options.requiredMatches) {
      // Not enough support yet. If this sign was previously emitted, treat
      // the drop as a release and require a fresh hold once support returns.
      if (this.emittedSignId !== null) {
        this.emittedSignId = null;
        this.emissionTimestamp = null;
        this.currentSignId = null;
        this.confirmStartTime = null;
      }
      return null;
    }

    const start = this.confirmStartTime ?? timestamp;
    if (timestamp - start < this.options.holdTimeMs) {
      return null;
    }

    if (this.emittedSignId !== this.currentSignId) {
      this.emittedSignId = this.currentSignId;
      this.emissionTimestamp = timestamp;
    }

    return this.currentSignId;
  }

  /** Call when the held sign is released (no longer matched). Resets emission. */
  release(signId: string): void {
    if (this.emittedSignId === signId) {
      this.emittedSignId = null;
      this.emissionTimestamp = null;
    }
    if (this.currentSignId === signId) {
      this.currentSignId = null;
      this.confirmStartTime = null;
    }
  }

  /** Reset all smoothing state (e.g. when control goes OFF/LOCKED). */
  reset(): void {
    this.window = [];
    this.currentSignId = null;
    this.confirmStartTime = null;
    this.emittedSignId = null;
    this.emissionTimestamp = null;
  }

  /** Currently confirmed sign id, or null. */
  get confirmedSign(): string | null {
    return this.currentSignId;
  }

  /** Currently emitted sign id, or null. */
  get emittedSign(): string | null {
    return this.emittedSignId;
  }
}
