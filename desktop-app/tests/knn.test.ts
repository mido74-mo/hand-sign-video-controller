import { describe, it, expect } from 'vitest';
import { matchVector, checkConflict } from '../src/core/knn';
import type { Sign } from '../src/types/sign';

function makeSign(id: string, vector: number[], confidence = 0.9): Sign {
  return {
    id,
    name: id,
    samples: [{ landmarks: vector, confidence, timestamp: 0 }],
    handRole: 'right',
    createdAt: 0,
    updatedAt: 0,
  };
}

const zeroVec = new Array(63).fill(0);

describe('matchVector / knn', () => {
  it('matches an exact vector below threshold', () => {
    const signA = makeSign('a', zeroVec);
    const probe = new Array(63).fill(0);
    probe[0] = 0.05;
    const res = matchVector(probe, [signA], { threshold: 0.18 });
    // RMS distance = sqrt(0.05^2 / 63) ≈ 0.0063
    expect(res.matched).toBe(true);
    expect(res.sign?.id).toBe('a');
    expect(res.distance).toBeLessThan(0.18);
  });

  it('returns unmatched when best distance exceeds threshold', () => {
    const signA = makeSign('a', zeroVec);
    const probe = new Array(63).fill(1);
    const res = matchVector(probe, [signA], { threshold: 0.18 });
    expect(res.matched).toBe(false);
    expect(res.sign?.id).toBe('a'); // best candidate still surfaced
    expect(res.confidence).toBe(0);
  });

  it('returns no match with no samples or low confidence', () => {
    expect(matchVector(zeroVec, []).matched).toBe(false);
    const lowConf = makeSign('a', zeroVec, 0.4);
    expect(matchVector(zeroVec, [lowConf], { minSampleConfidence: 0.5 }).matched).toBe(false);
  });

  it('prefers the sign with the lowest mean distance', () => {
    const far = makeSign('far', new Array(63).fill(0.1));
    const near = makeSign('near', new Array(63).fill(0.01));
    const res = matchVector(zeroVec, [far, near], { threshold: 0.18 });
    expect(res.matched).toBe(true);
    expect(res.sign?.id).toBe('near');
  });

  it('checkConflict flags similar signs and ignores distinct ones', () => {
    const a = makeSign('a', zeroVec);
    const b = makeSign('b', new Array(63).fill(0.05));
    const c = makeSign('c', new Array(63).fill(0.5));
    expect(checkConflict(a, b, 0.12).conflicting).toBe(true);
    expect(checkConflict(a, c, 0.12).conflicting).toBe(false);
  });
});
