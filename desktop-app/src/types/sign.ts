/**
 * Sign data model (spec Phase D3).
 *
 * A sign represents a recorded hand pose with normalized landmark samples.
 * Each sign can be assigned to a control action (play-pause, volume, etc.)
 * or reserved as a control sign (wake/lock).
 */

export type HandRole = 'left' | 'right';

export type DiscreteAction =
  | 'play-pause'
  | 'mute-unmute'
  | 'fullscreen'
  | 'next'
  | 'previous'
  | 'seek-forward'
  | 'seek-backward'
  | 'speed-up'
  | 'speed-down'
  | 'volume-up'
  | 'volume-down';

export type ContinuousAction = 'hold-speed' | 'scrub' | 'volume';

export type ActionType = DiscreteAction | ContinuousAction;

export type ReservedSign = 'wake' | 'lock';

export interface SignSample {
  landmarks: number[];   // Normalized 63 values (21 * 3)
  confidence: number;    // MediaPipe confidence [0, 1]
  timestamp: number;     // Frame timestamp (ms)
}

export interface Sign {
  id: string;
  name: string;
  samples: SignSample[];
  handRole: HandRole;
  /** Control action this sign triggers (mutually exclusive with reserved). */
  action?: ActionType;
  /** Reserved control sign: 'wake' or 'lock' (mutually exclusive with action). */
  reserved?: ReservedSign;
  holdSpeedRate?: number; // For hold-speed actions (e.g., 2.0 for 2x)
  createdAt: number;
  updatedAt: number;
}

export interface SignMapping {
  signId: string;
  action: ActionType;
  holdSpeedRate?: number;
}

export interface Settings {
  dominantHand: HandRole;
  holdTimeMs: number;
  cooldownMs: number;
  idleTimeoutMs: number;
  kNeighbors: number;
  seekStepSeconds: number;
  scrubSensitivity: number;
  volumeSensitivity: number;
  previewEnabled: boolean;
  feedbackLevel: 'full' | 'minimal';
  previewMode: 'overlay' | 'window';
  shortcut: string;
}

export const DEFAULT_SETTINGS: Settings = {
  dominantHand: 'right',
  holdTimeMs: 500,
  cooldownMs: 1000,
  idleTimeoutMs: 5000,
  kNeighbors: 5,
  seekStepSeconds: 10,
  scrubSensitivity: 1.0,
  volumeSensitivity: 1.0,
  previewEnabled: true,
  feedbackLevel: 'full',
  previewMode: 'overlay',
  shortcut: 'Alt+Shift+H',
};

export function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}

export function createSign(
  name: string,
  handRole: HandRole,
  samples: SignSample[],
  opts?: { action?: ActionType; reserved?: ReservedSign; holdSpeedRate?: number }
): Sign {
  const now = Date.now();
  return {
    id: generateId(),
    name,
    samples,
    handRole,
    action: opts?.action,
    reserved: opts?.reserved,
    holdSpeedRate: opts?.holdSpeedRate,
    createdAt: now,
    updatedAt: now,
  };
}
