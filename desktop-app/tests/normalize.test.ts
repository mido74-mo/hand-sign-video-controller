import { describe, it, expect } from 'vitest';
import {
  normalizeLandmarks,
  flatToPoints,
  pointsToFlat,
  vectorDistance,
  dist,
} from '../src/core/normalize';

describe('normalizeLandmarks', () => {
  const pose: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < 21; i += 1) {
    pose.push({ x: i * 0.05, y: Math.sin(i) * 0.1, z: i * 0.01 });
  }

  it('produces a 63-value vector', () => {
    const n = normalizeLandmarks(pose);
    expect(n.vector).toHaveLength(63);
    expect(n.points).toHaveLength(21);
  });

  it('is translation-invariant: same pose at different positions is near-identical', () => {
    const shifted = pose.map((p) => ({ x: p.x + 10, y: p.y + 20, z: p.z + 30 }));
    const a = normalizeLandmarks(pose);
    const b = normalizeLandmarks(shifted);
    expect(vectorDistance(a.vector, b.vector)).toBeLessThan(1e-6);
  });

  it('is scale-invariant: same pose at different sizes is near-identical', () => {
    const scaled = pose.map((p) => ({ x: p.x * 3, y: p.y * 3, z: p.z * 3 }));
    const a = normalizeLandmarks(pose);
    const b = normalizeLandmarks(scaled);
    expect(vectorDistance(a.vector, b.vector)).toBeLessThan(1e-4);
  });

  it('centers the wrist at the origin', () => {
    const n = normalizeLandmarks(pose);
    expect(n.points[0].x).toBeCloseTo(0, 6);
    expect(n.points[0].y).toBeCloseTo(0, 6);
    expect(n.points[0].z).toBeCloseTo(0, 6);
  });

  it('round-trips flat <-> points', () => {
    const flat = pointsToFlat(pose);
    expect(flat).toHaveLength(63);
    const back = flatToPoints(flat);
    expect(back).toEqual(pose);
  });

  it('vectorDistance returns infinity for mismatched lengths', () => {
    expect(vectorDistance([1, 2, 3], [1, 2])).toBe(Number.POSITIVE_INFINITY);
  });

  it('dist computes Euclidean distance', () => {
    expect(dist({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 })).toBeCloseTo(5, 6);
  });
});
