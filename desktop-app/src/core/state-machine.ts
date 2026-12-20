/**
 * Pure control state machine (spec Phase D4).
 *
 * States: OFF -> LOCKED -> ACTIVE -> LOCKED
 *
 * - OFF: control disabled (manual switch off). Camera off. No signs recognized.
 * - LOCKED: control enabled but waiting for wake sign. Camera on. Only wake
 *   sign acts; all other signs ignored.
 * - ACTIVE: control active. Discrete and continuous signs act on the video.
 *   Lock sign or idle timeout returns to LOCKED.
 *
 * Pure TypeScript — no browser or camera dependencies — so every transition is
 * unit testable, including idle timeout and tracking loss.
 */

export type ControlState = 'OFF' | 'LOCKED' | 'ACTIVE';

export type StateMachineEvent =
  | { type: 'MANUAL_ON' }
  | { type: 'MANUAL_OFF' }
  | { type: 'WAKE_SIGN' }
  | { type: 'LOCK_SIGN' }
  | { type: 'OTHER_SIGN' } // a non-wake/lock sign detected while ACTIVE
  | { type: 'IDLE_TIMEOUT' }
  | { type: 'TRACKING_LOSS' }
  | { type: 'TRACKING_RESTORED' }
  | { type: 'CONTINUOUS_START' } // scrub/volume/hold-speed engaged
  | { type: 'CONTINUOUS_END' }; // continuous control released

export interface StateMachineOptions {
  /** Idle timeout in ms with no valid sign before returning to LOCKED (default 5000). */
  idleTimeoutMs?: number;
}

export const DEFAULT_STATE_MACHINE_OPTIONS: Required<StateMachineOptions> = {
  idleTimeoutMs: 5000,
};

export interface StateMachineContext {
  options: Required<StateMachineOptions>;
  state: ControlState;
  /** Timestamp of the last detected valid sign (used for idle timeout). */
  lastSignTimestamp: number | null;
  /** Whether a continuous mode is currently engaged (suspends idle timer). */
  continuousEngaged: boolean;
  /** Timestamp when the continuous timer was last extended. */
  continuousExtendedAt: number | null;
}

export function createStateMachine(
  options: StateMachineOptions = {}
): StateMachineContext {
  return {
    options: { ...DEFAULT_STATE_MACHINE_OPTIONS, ...options },
    state: 'OFF',
    lastSignTimestamp: null,
    continuousEngaged: false,
    continuousExtendedAt: null,
  };
}

/**
 * Apply an event to the state machine and return the new context plus any
 * emitted actions.
 *
 * Returns { context, actions } where actions is an array of strings describing
 * side effects the caller should perform (e.g. 'START_CAMERA', 'STOP_CAMERA').
 */
export function step(
  ctx: StateMachineContext,
  event: StateMachineEvent,
  now: number = Date.now()
): { context: StateMachineContext; actions: string[] } {
  const actions: string[] = [];
  let next = { ...ctx };

  const startContinuous = (c: StateMachineContext) => ({
    ...c,
    continuousEngaged: true,
    continuousExtendedAt: now,
  });
  const endContinuous = (c: StateMachineContext) => ({
    ...c,
    continuousEngaged: false,
    continuousExtendedAt: null,
  });

  switch (next.state) {
    case 'OFF': {
      switch (event.type) {
        case 'MANUAL_ON':
          next.state = 'LOCKED';
          actions.push('START_CAMERA', 'ENTER_LOCKED');
          break;
        case 'MANUAL_OFF':
        case 'WAKE_SIGN':
        case 'LOCK_SIGN':
        case 'OTHER_SIGN':
        case 'IDLE_TIMEOUT':
        case 'TRACKING_LOSS':
        case 'TRACKING_RESTORED':
        case 'CONTINUOUS_START':
        case 'CONTINUOUS_END':
          // Ignored while OFF.
          break;
      }
      break;
    }

    case 'LOCKED': {
      switch (event.type) {
        case 'MANUAL_OFF':
          next.state = 'OFF';
          actions.push('STOP_CAMERA', 'ENTER_OFF');
          break;
        case 'WAKE_SIGN':
          next.state = 'ACTIVE';
          next.lastSignTimestamp = now;
          actions.push('ENTER_ACTIVE');
          break;
        case 'LOCK_SIGN':
        case 'OTHER_SIGN':
          // Ignored while locked (only wake sign matters).
          break;
        case 'IDLE_TIMEOUT':
        case 'TRACKING_LOSS':
        case 'TRACKING_RESTORED':
        case 'CONTINUOUS_START':
        case 'CONTINUOUS_END':
          break;
        case 'MANUAL_ON':
          // Already enabled; no-op.
          break;
      }
      break;
    }

    case 'ACTIVE': {
      switch (event.type) {
        case 'MANUAL_OFF':
          next.state = 'OFF';
          next.lastSignTimestamp = null;
          next.continuousEngaged = false;
          next.continuousExtendedAt = null;
          actions.push('STOP_CAMERA', 'ENTER_OFF');
          break;
        case 'LOCK_SIGN':
          next.state = 'LOCKED';
          next.lastSignTimestamp = null;
          next.continuousEngaged = false;
          next.continuousExtendedAt = null;
          actions.push('ENTER_LOCKED');
          break;
        case 'WAKE_SIGN':
          // Already active; refresh last sign timestamp.
          next.lastSignTimestamp = now;
          break;
        case 'OTHER_SIGN':
          next.lastSignTimestamp = now;
          break;
        case 'IDLE_TIMEOUT': {
          // Only time out if no continuous mode is engaged.
          if (!next.continuousEngaged) {
            next.state = 'LOCKED';
            next.lastSignTimestamp = null;
            actions.push('ENTER_LOCKED');
          }
          break;
        }
        case 'TRACKING_LOSS':
          // Suspend hold-for-speed / restore handled by caller; here we just
          // pause idle timeout extension.
          break;
        case 'TRACKING_RESTORED':
          break;
        case 'CONTINUOUS_START':
          next = startContinuous(next);
          // Engaging a continuous gesture counts as a valid sign occurrence so
          // the idle timer cannot fire immediately if the gesture engaged late.
          next.lastSignTimestamp = now;
          actions.push('CONTINUOUS_ENGAGED');
          break;
        case 'CONTINUOUS_END':
          next = endContinuous(next);
          // Restart the idle countdown from release so ending a long gesture
          // does not immediately time out to LOCKED.
          next.lastSignTimestamp = now;
          actions.push('CONTINUOUS_DISENGAGED');
          break;
        case 'MANUAL_ON':
          break;
      }
      break;
    }
  }

  return { context: next, actions };
}

/**
 * Compute whether the idle timeout should fire given the current context and
 * time. Returns true if the timeout has elapsed since the last sign and no
 * continuous mode is engaged.
 */
export function isIdleTimeoutDue(
  ctx: StateMachineContext,
  now: number = Date.now()
): boolean {
  if (ctx.state !== 'ACTIVE') return false;
  if (ctx.continuousEngaged) return false;
  if (ctx.lastSignTimestamp === null) return false;
  return now - ctx.lastSignTimestamp >= ctx.options.idleTimeoutMs;
}
