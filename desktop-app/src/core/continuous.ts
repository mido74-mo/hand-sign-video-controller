/**
 * Continuous-control engine (spec Phase D5).
 *
 * Converts the non-dominant hand's smoothed relative motion into playback
 * commands for scrub, volume, and hold-speed modes.
 *
 * Pure TypeScript — no browser or camera dependencies — so it is unit
 * testable in Vitest.
 *
 * Modes:
 *  - scrub:   dominant holds scrub sign; non-dominant L/R motion seeks the
 *             playhead relative to a start anchor, throttled, finalized on release.
 *  - volume:  dominant holds volume sign; non-dominant U/D motion adjusts
 *             volume relative to a start anchor, clamped to [0, 1].
 *  - hold-speed: dominant holds hold-speed sign; video plays at an assigned
 *             rate while held, restoring the previous rate on release.
 *
 * The engine outputs a stream of command objects; the caller (App.tsx)
 * dedupes/throttles and forwards them to the video player.
 */

export type ContinuousMode = 'scrub' | 'volume' | 'hold-speed';

export interface ContinuousCommand {
  action: 'seek-to' | 'volume-set' | 'rate-set';
  value: number; // seconds for seek-to, absolute for volume-set/rate-set
  finalize?: boolean; // true when this is the final command of a continuous gesture
}

export interface ContinuousEngineConfig {
  scrubSensitivity: number;
  volumeSensitivity: number;
  seekStepSeconds: number;
  holdSpeedRate: number;
  /** Minimum ms between seek commands while scrubbing (default 200). */
  seekThrottleMs?: number;
}

export const DEFAULT_CONTINUOUS_CONFIG: ContinuousEngineConfig = {
  scrubSensitivity: 1.0,
  volumeSensitivity: 1.0,
  seekStepSeconds: 10,
  holdSpeedRate: 2.0,
  seekThrottleMs: 200,
};

/**
 * Engine state. One continuous mode can be active at a time.
 */
export class ContinuousEngine {
  private config: ContinuousEngineConfig;
  private mode: ContinuousMode | null = null;
  private anchorX: number | null = null; // scrub anchor (x position when mode started)
  private anchorY: number | null = null; // volume anchor (y position when mode started)
  private lastSeekTime = 0;

  // Hold-speed state.
  private previousRate = 1;

  constructor(config: Partial<ContinuousEngineConfig> = {}) {
    this.config = { ...DEFAULT_CONTINUOUS_CONFIG, ...config };
  }

  /**
   * Begin a continuous mode. Captures the non-dominant hand's start anchor.
   * Returns any immediate command (e.g. rate-set for hold-speed).
   */
  start(
    mode: ContinuousMode,
    anchorX: number,
    anchorY: number,
    now: number = Date.now()
  ): ContinuousCommand[] {
    this.stopInternal(false);
    this.mode = mode;
    this.anchorX = anchorX;
    this.anchorY = anchorY;
    this.lastSeekTime = now;

    const commands: ContinuousCommand[] = [];
    if (mode === 'hold-speed') {
      commands.push({ action: 'rate-set', value: this.config.holdSpeedRate });
    }
    return commands;
  }

  /**
   * Feed one frame: the non-dominant hand's current position plus the video's
   * current state. Returns commands to execute this frame (may be empty).
   */
  update(
    position: { x: number; y: number },
    video: {
      currentTime: number;
      duration: number;
      volume: number;
      playbackRate: number;
      paused: boolean;
    },
    now: number = Date.now()
  ): ContinuousCommand[] {
    if (!this.mode || this.anchorX === null || this.anchorY === null) return [];

    const dx = position.x - this.anchorX;
    const dy = position.y - this.anchorY;
    const commands: ContinuousCommand[] = [];

    switch (this.mode) {
      case 'scrub': {
        // Horizontal motion drives the seek. Throttle seeks.
        if (Math.abs(dx) > 0 && now - this.lastSeekTime >= (this.config.seekThrottleMs ?? 200)) {
          const targetTime = Math.max(0, Math.min(video.currentTime + dx * this.config.scrubSensitivity, video.duration ?? 0));
          commands.push({ action: 'seek-to', value: targetTime });
          this.lastSeekTime = now;
        }
        break;
      }

      case 'volume': {
        // Vertical motion drives volume. Up = increase, down = decrease.
        if (Math.abs(dy) > 0) {
          // Screen Y increases downward; moving hand UP (dy < 0) raises volume.
          const volumeDelta = -dy * this.config.volumeSensitivity * 0.05;
          const targetVolume = Math.max(0, Math.min(video.volume + volumeDelta, 1));
          if (targetVolume !== video.volume) {
            commands.push({ action: 'volume-set', value: targetVolume });
          }
        }
        break;
      }

      case 'hold-speed': {
        // Rate is held; no per-frame command.
        break;
      }
    }

    return commands;
  }

  /**
   * End the continuous mode (hand released or tracking lost). Returns final
   * commands (e.g. restore previous rate for hold-speed).
   */
  stop(): ContinuousCommand[] {
    return this.stopInternal(true);
  }

  private stopInternal(_finalize: boolean): ContinuousCommand[] {
    const commands: ContinuousCommand[] = [];

    if (this.mode === 'hold-speed') {
      commands.push({ action: 'rate-set', value: this.previousRate });
      this.previousRate = 1;
    }

    this.mode = null;
    this.anchorX = null;
    this.anchorY = null;
    this.lastSeekTime = 0;

    return commands;
  }

  /** Call when tracking is lost mid-gesture (e.g. hand leaves frame). */
  onTrackingLost(): ContinuousCommand[] {
    return this.stopInternal(true);
  }

  get activeMode(): ContinuousMode | null {
    return this.mode;
  }

  /** Reconfigure without resetting an active gesture. */
  reconfigure(config: Partial<ContinuousEngineConfig>): void {
    this.config = { ...this.config, ...config };
  }
}
