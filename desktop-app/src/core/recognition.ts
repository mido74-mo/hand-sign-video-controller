/**
 * Pure helpers deciding which recorded signs participate in live control.
 *
 * A profile can accumulate obsolete recordings over time (re-recorded actions,
 * abandoned unmapped attempts, stale mappings). Matching against every stored
 * sign lets those duplicates steal frames from the mapped signs, so recognition
 * only consumes:
 *  - reserved wake/lock signs,
 *  - one authoritative sign per known action.
 *
 * Validation and precedence mirror SignManager and App's action resolution.
 */

import type { ActionType, HandRole, Sign, SignMapping } from '../types/sign';

export const KNOWN_ACTIONS: readonly ActionType[] = [
  'play-pause',
  'mute-unmute',
  'fullscreen',
  'next',
  'previous',
  'seek-forward',
  'seek-backward',
  'speed-up',
  'speed-down',
  'volume-up',
  'volume-down',
  'hold-speed',
  'scrub',
  'volume',
];

const KNOWN_ACTION_SET = new Set<string>(KNOWN_ACTIONS);

export function isKnownAction(value: unknown): value is ActionType {
  return typeof value === 'string' && KNOWN_ACTION_SET.has(value);
}

export function isReservedSign(sign: Sign | undefined): boolean {
  return sign?.reserved === 'wake' || sign?.reserved === 'lock';
}

function hasSamples(sign: Sign): boolean {
  return Array.isArray(sign.samples) && sign.samples.length > 0;
}

/**
 * Resolve the live control action for a sign, matching App's precedence:
 * explicit valid mapping first, then the action stamped on the sign itself.
 * Reserved signs never carry an action.
 */
export function resolveSignAction(
  sign: Sign | undefined,
  mappings: SignMapping[]
): ActionType | undefined {
  if (!sign || sign.reserved) return undefined;
  const mapping = mappings.find(
    (m) => m.signId === sign.id && isKnownAction(m.action)
  );
  if (mapping) return mapping.action;
  return isKnownAction(sign.action) ? sign.action : undefined;
}

/**
 * Return the subset of signs that should be matched during live control.
 *
 * Explicit mappings win over stamped actions. When several signs claim the
 * same action without a mapping, the newest recording wins. Unmapped signs
 * with no action, orphan/invalid mappings and reserved signs carrying actions
 * are excluded. Result keeps the input storage order for stable matching.
 */
export function buildActiveSigns(signs: Sign[], mappings: SignMapping[]): Sign[] {
  const signById = new Map(signs.map((sign) => [sign.id, sign]));
  const active = new Set<string>();
  const claimedActions = new Map<ActionType, string>();
  const mappedSigns = new Set<string>();

  // Reserved wake/lock signs are always live (older duplicates are harmless:
  // they all trigger the same reserved transition).
  for (const sign of signs) {
    if (isReservedSign(sign) && hasSamples(sign)) {
      active.add(sign.id);
    }
  }

  // Explicit mappings take priority. Claim the action even if the mapped sign
  // currently lacks samples so an obsolete stamped duplicate cannot take over.
  for (const mapping of mappings) {
    if (!isKnownAction(mapping.action)) continue;
    const sign = signById.get(mapping.signId);
    if (!sign || sign.reserved) continue;
    if (claimedActions.has(mapping.action) || mappedSigns.has(sign.id)) continue;
    mappedSigns.add(sign.id);
    claimedActions.set(mapping.action, sign.id);
    if (hasSamples(sign)) active.add(sign.id);
  }

  // Stamped wizard recordings: newest sign per still-unclaimed action.
  const stamped = signs
    .filter(
      (sign) =>
        !sign.reserved &&
        hasSamples(sign) &&
        isKnownAction(sign.action)
    )
    .slice()
    .sort(
      (a, b) =>
        (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
    );

  for (const sign of stamped) {
    if (mappedSigns.has(sign.id)) continue;
    const action = sign.action as ActionType;
    if (claimedActions.has(action)) continue;
    claimedActions.set(action, sign.id);
    mappedSigns.add(sign.id);
    active.add(sign.id);
  }

  return signs.filter((sign) => active.has(sign.id));
}

/** Convert MediaPipe handedness labels (already in subject space) to sign role. */
export function handRoleForHandedness(handedness: 'Left' | 'Right'): HandRole {
  return handedness === 'Right' ? 'right' : 'left';
}

/** The support hand that drives a continuous mode triggered by `triggerRole`. */
export function driverRoleForTrigger(triggerRole: HandRole): HandRole {
  return triggerRole === 'left' ? 'right' : 'left';
}
