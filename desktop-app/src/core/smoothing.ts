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
   */
  observe(signId: string | null, timestamp: number = Date.now()): string | null {
    this.window.push({ signId, timestamp });
    if (this.window.length > this.options.windowSize) {
      this.window.shift();
    }

    // If tracking lost / no match, reset confirmation.
    if (signId === null) {
      this.currentSignId = null;
      this.confirmStartTime = null;
      return null;
    }

    // If a different sign is now being matched, restart confirmation.
    if (this.currentSignId !== signId) {
      this.currentSignId = signId;
      this.confirmStartTime = timestamp;
      return null;
    }

    // Same sign as before: check if we have enough matches in the window.
    const matchCount = this.window.filter((o) => o.signId === signId).length;
    if (matchCount < this.options.requiredMatches) {
      return null;
    }

    // We have a majority. Now enforce the hold time.
    const start = this.confirmStartTime ?? timestamp;
    if (timestamp - start < this.options.holdTimeMs) {
      return null;
    }

    // Emit once per hold period.
    if (this.emittedSignId !== signId) {
      this.emittedSignId = signId;
      this.emissionTimestamp = timestamp;
      return signId;
    }

    // Continuing to hold the same emitted sign.
    return signId;
  }

  /** Call when the held sign is released (no longer matched). Resets emission. */
  release(signId: string): void {
    if (this.emittedSignId === signId) {
      this.emittedSignId = null;
      this.emissionTimestamp = null;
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
