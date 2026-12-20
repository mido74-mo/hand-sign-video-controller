import { describe, it, expect } from 'vitest';
import {
  buildActiveSigns,
  resolveSignAction,
} from '../src/core/recognition';
import type { ActionType, HandRole, Sign, SignMapping } from '../src/types/sign';

function makeSign(
  id: string,
  opts: {
    action?: ActionType;
    reserved?: 'wake' | 'lock';
    handRole?: HandRole;
    createdAt?: number;
    updatedAt?: number;
    samples?: number;
  } = {}
): Sign {
  const sampleCount = opts.samples ?? 1;
  return {
    id,
    name: id,
    samples: Array.from({ length: sampleCount }, () => ({
      landmarks: new Array(63).fill(0),
      confidence: 0.9,
      timestamp: 0,
    })),
    handRole: opts.handRole ?? 'right',
    action: opts.action,
    reserved: opts.reserved,
    createdAt: opts.createdAt ?? 0,
    updatedAt: opts.updatedAt ?? 0,
  };
}

describe('resolveSignAction', () => {
  it('ignores reserved signs and uses valid mappings over stamped actions', () => {
    const reserved = makeSign('wake', { reserved: 'wake', action: 'play-pause' });
    expect(resolveSignAction(reserved, [{ signId: 'wake', action: 'mute-unmute' }])).toBeUndefined();

    const mapped = makeSign('mapped', { action: 'mute-unmute' });
    expect(
      resolveSignAction(mapped, [{ signId: 'mapped', action: 'play-pause' }])
    ).toBe('play-pause');
  });

  it('falls back to valid stamped actions and rejects unknown values', () => {
    const stamped = makeSign('stamped', { action: 'fullscreen' });
    expect(resolveSignAction(stamped, [])).toBe('fullscreen');

    const invalid = makeSign('invalid', {
      action: 'not-an-action' as ActionType,
    });
    expect(resolveSignAction(invalid, [])).toBeUndefined();
    expect(
      resolveSignAction(stamped, [
        { signId: 'stamped', action: 'bogus' as ActionType },
      ])
    ).toBe('fullscreen');
  });
});

describe('buildActiveSigns', () => {
  it('keeps reserved signs and unique mapped/stamped action signs only', () => {
    const signs = [
      makeSign('wake', { reserved: 'wake' }),
      makeSign('old-lock', { reserved: 'lock' }),
      makeSign('unmapped-stale'),
      makeSign('play-mapped'),
      makeSign('previous-stamped', { action: 'previous' }),
    ];
    const mappings: SignMapping[] = [
      { signId: 'play-mapped', action: 'play-pause' },
      // Orphan and invalid mappings are ignored.
      { signId: 'missing', action: 'mute-unmute' },
      { signId: 'unmapped-stale', action: 'bogus' as ActionType },
      // Reserved signs never become action signs through mappings.
      { signId: 'wake', action: 'fullscreen' },
    ];

    expect(buildActiveSigns(signs, mappings).map((s) => s.id)).toEqual([
      'wake',
      'old-lock',
      'play-mapped',
      'previous-stamped',
    ]);
  });

  it('prefers explicit mappings over newer stamped duplicates', () => {
    const signs = [
      makeSign('mapped-play', { createdAt: 100 }),
      makeSign('stale-stamped-play', { action: 'play-pause', createdAt: 300 }),
    ];
    const active = buildActiveSigns(signs, [
      { signId: 'mapped-play', action: 'play-pause' },
    ]);
    expect(active.map((s) => s.id)).toEqual(['mapped-play']);
  });

  it('claims an action for a mapping target even when it has no samples yet', () => {
    const signs = [
      makeSign('mapped-no-samples', { samples: 0, createdAt: 100 }),
      makeSign('old-stamped-play', { action: 'play-pause', createdAt: 500 }),
    ];
    expect(
      buildActiveSigns(signs, [{ signId: 'mapped-no-samples', action: 'play-pause' }])
    ).toEqual([]);
  });

  it('picks the newest stamped sign when an action has several unmapped recordings', () => {
    const signs = [
      makeSign('older', { action: 'scrub', createdAt: 100 }),
      makeSign('newer', { action: 'scrub', createdAt: 300 }),
      makeSign('newest', { action: 'scrub', createdAt: 500 }),
    ];
    expect(buildActiveSigns(signs, []).map((s) => s.id)).toEqual(['newest']);
  });

  it('never assigns two actions to one sign via stamped fallback', () => {
    const signs = [
      makeSign('mapped-as-play', { action: 'mute-unmute' }),
      makeSign('plain-mute', { action: 'mute-unmute' }),
    ];
    // The mapped sign resolves to play-pause, so it cannot also claim
    // mute-unmute; the stamped fallback sign covers mute-unmute.
    expect(
      buildActiveSigns(signs, [
        { signId: 'mapped-as-play', action: 'play-pause' },
      ]).map((s) => s.id)
    ).toEqual(['mapped-as-play', 'plain-mute']);
  });
});
