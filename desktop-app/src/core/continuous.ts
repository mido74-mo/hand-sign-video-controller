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

export interface ContinuousVideoState {
  currentTime: number;
  duration: number;
  volume: number;
  playbackRate: number;
  paused: boolean;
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

const SEEK_EPSILON_SECONDS = 0.01;
const VOLUME_EPSILON = 0.001;

/**
 * Engine state. One continuous mode can be active at a time.
 */
export class ContinuousEngine {
  private config: ContinuousEngineConfig;
  private mode: ContinuousMode | null = null;
  private anchorX: number | null = null; // scrub anchor (x position when mode started)
  private anchorY: number | null = null; // volume anchor (y position when mode started)
  private lastSeekTime = 0;

  // Video state captured at gesture start. Targets are always computed
  // relative to this anchor so repeated updates do not accumulate (runaway).
  private startTime = 0;
  private startVolume = 0;
  private duration = 0;
  private lastSeekTarget: number | null = null;
  private lastVolumeTarget: number | null = null;
  private lastPosition: { x: number; y: number } | null = null;

  // Hold-speed state.
  private previousRate = 1;

  constructor(config: Partial<ContinuousEngineConfig> = {}) {
    this.config = { ...DEFAULT_CONTINUOUS_CONFIG, ...config };
  }

  /**
   * Begin a continuous mode. Captures the non-dominant hand's start anchor and
   * the video's starting state. Returns any commands to execute immediately,
   * including final commands from a previous mode when switching directly.
   */
  start(
    mode: ContinuousMode,
    anchorX: number,
    anchorY: number,
    now: number = Date.now(),
    videoState?: Partial<ContinuousVideoState> | null
  ): ContinuousCommand[] {
    const wasHoldSpeed = this.mode === 'hold-speed';
    const carriedPreviousRate = this.previousRate;

    // Switching modes must still finalize the previous mode (restore rate,
    // final scrub position).
    const commands = this.stopInternal(true);

    this.mode = mode;
    this.anchorX = anchorX;
    this.anchorY = anchorY;
    this.startTime = videoState?.currentTime ?? 0;
    this.startVolume = videoState?.volume ?? 0;
    this.duration = videoState?.duration ?? 0;
    this.lastSeekTime = now;
    this.lastSeekTarget = null;
    this.lastVolumeTarget = this.startVolume;
    this.lastPosition = null;

    if (mode === 'hold-speed') {
      this.previousRate = wasHoldSpeed
        ? carriedPreviousRate
        : (videoState?.playbackRate ?? 1);
      commands.push({ action: 'rate-set', value: this.config.holdSpeedRate });
    } else {
      this.previousRate = 1;
    }

    return commands;
  }

  private scrubTarget(x: number, duration: number): number {
    const anchor = this.anchorX ?? x;
    const dx = x - anchor;
    const raw =
      this.startTime +
      dx * this.config.scrubSensitivity * this.config.seekStepSeconds;
    return Math.max(0, Math.min(raw, duration));
  }

  private volumeTarget(y: number): number {
    const anchor = this.anchorY ?? y;
    const dy = y - anchor;
    // Screen Y increases downward; moving hand UP (dy < 0) raises volume.
    const raw = this.startVolume - dy * this.config.volumeSensitivity;
    return Math.max(0, Math.min(raw, 1));
  }

  /**
   * Feed one frame: the non-dominant hand's current position plus the video's
   * current state. Returns commands to execute this frame (may be empty).
   */
  update(
    position: { x: number; y: number },
    video: ContinuousVideoState,
    now: number = Date.now()
  ): ContinuousCommand[] {
    if (!this.mode || this.anchorX === null || this.anchorY === null) return [];

    this.lastPosition = position;
    if (video.duration > 0) {
      this.duration = video.duration;
    }

    const commands: ContinuousCommand[] = [];

    switch (this.mode) {
      case 'scrub': {
        if (video.duration <= 0) break;
        const targetTime = this.scrubTarget(position.x, video.duration);
        const changed =
          this.lastSeekTarget === null ||
          Math.abs(targetTime - this.lastSeekTarget) >= SEEK_EPSILON_SECONDS;
        const throttleMs = this.config.seekThrottleMs ?? 200;
        if (changed && now - this.lastSeekTime >= throttleMs) {
          commands.push({ action: 'seek-to', value: targetTime });
          this.lastSeekTarget = targetTime;
          this.lastSeekTime = now;
        }
        break;
      }

      case 'volume': {
        const targetVolume = this.volumeTarget(position.y);
        const changed =
          this.lastVolumeTarget === null ||
          Math.abs(targetVolume - this.lastVolumeTarget) >= VOLUME_EPSILON;
        if (changed) {
          commands.push({ action: 'volume-set', value: targetVolume });
          this.lastVolumeTarget = targetVolume;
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
   * commands (restore previous rate for hold-speed, finalized scrub seek).
   */
  stop(): ContinuousCommand[] {
    return this.stopInternal(true);
  }

  private stopInternal(finalize: boolean): ContinuousCommand[] {
    const commands: ContinuousCommand[] = [];

    if (
      this.mode === 'scrub' &&
      finalize &&
      this.lastPosition !== null &&
      this.duration > 0
    ) {
      const target = this.scrubTarget(this.lastPosition.x, this.duration);
      if (
        this.lastSeekTarget === null ||
        Math.abs(target - this.lastSeekTarget) >= SEEK_EPSILON_SECONDS
      ) {
        commands.push({ action: 'seek-to', value: target, finalize: true });
      }
    }

    if (this.mode === 'volume' && finalize && this.lastPosition !== null) {
      const target = this.volumeTarget(this.lastPosition.y);
      if (
        this.lastVolumeTarget === null ||
        Math.abs(target - this.lastVolumeTarget) >= VOLUME_EPSILON
      ) {
        commands.push({ action: 'volume-set', value: target, finalize: true });
      }
    }

    if (this.mode === 'hold-speed') {
      commands.push({
        action: 'rate-set',
        value: this.previousRate,
        finalize: true,
      });
    }

    this.mode = null;
    this.anchorX = null;
    this.anchorY = null;
    this.startTime = 0;
    this.startVolume = 0;
    this.duration = 0;
    this.lastSeekTime = 0;
    this.lastSeekTarget = null;
    this.lastVolumeTarget = null;
    this.lastPosition = null;
    this.previousRate = 1;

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
