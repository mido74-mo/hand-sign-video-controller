/**
 * Nearest-neighbor sign matcher (spec Phase D3).
 *
 * Matches a live normalized landmark vector against recorded sign samples
 * using Euclidean distance. Returns a "no match" result when the best
 * candidate is above the configured distance threshold.
 *
 * Pure TypeScript — no browser or camera dependencies — so it is unit
 * testable in Vitest.
 */

import type { Sign } from '../types/sign';
import { vectorDistance } from '../core/normalize';

export interface MatchResult {
  /** Best-matching sign, or null when no candidate samples exist. */
  sign: Sign | null;
  /** Mean distance to the k nearest neighbors (lower = better). */
  distance: number;
  /** Confidence in [0, 1]. 1 = exact match, 0 = at threshold. */
  confidence: number;
  /** Whether the result is a confident match (below threshold). */
  matched: boolean;
}

export interface KnnOptions {
  /** Number of neighbors to consider (default 5). */
  k?: number;
  /** Distance threshold above which no match is returned (default 0.18, RMS units). */
  threshold?: number;
  /** Minimum sample confidence to consider during matching (default 0.5). */
  minSampleConfidence?: number;
}

export const DEFAULT_KNN_OPTIONS: Required<KnnOptions> = {
  k: 5,
  threshold: 0.18,
  minSampleConfidence: 0.5,
};

/** Collect all samples from a sign, optionally filtering by min confidence. */
function collectSamples(sign: Sign, minConfidence: number): { sample: { landmarks: number[]; confidence: number }; signId: string }[] {
  const out: { sample: { landmarks: number[]; confidence: number }; signId: string }[] = [];
  for (const sample of sign.samples) {
    if (sample.confidence >= minConfidence) {
      out.push({ sample, signId: sign.id });
    }
  }
  return out;
}

/**
 * Match a live vector against all recorded signs.
 *
 * Uses the mean distance to the k nearest neighbors across all samples of each
 * sign as the sign's score, then picks the sign with the lowest score below
 * the threshold.
 */
export function matchVector(vector: number[], signs: Sign[], options: KnnOptions = {}): MatchResult {
  const { k, threshold, minSampleConfidence } = { ...DEFAULT_KNN_OPTIONS, ...options };

  // Gather (distance, signId) for every valid sample of every sign.
  const candidates: { distance: number; signId: string }[] = [];
  for (const sign of signs) {
    if (!sign.samples || sign.samples.length === 0) continue;
    for (const sample of collectSamples(sign, minSampleConfidence)) {
      const d = vectorDistance(vector, sample.sample.landmarks);
      candidates.push({ distance: d, signId: sample.signId });
    }
  }

  if (candidates.length === 0) {
    return { sign: null, distance: Number.POSITIVE_INFINITY, confidence: 0, matched: false };
  }

  // Sort by distance ascending.
  candidates.sort((a, b) => a.distance - b.distance);

  // Take the k nearest neighbors.
  const nearest = candidates.slice(0, k);

  // Group by signId and compute mean distance per sign.
  const signDistances = new Map<string, { sum: number; count: number }>();
  for (const c of nearest) {
    const entry = signDistances.get(c.signId);
    if (entry) {
      entry.sum += c.distance;
      entry.count += 1;
    } else {
      signDistances.set(c.signId, { sum: c.distance, count: 1 });
    }
  }

  // Pick the sign with the lowest mean distance.
  let bestSignId: string | null = null;
  let bestMean = Number.POSITIVE_INFINITY;
  for (const [signId, { sum, count }] of signDistances.entries()) {
    const mean = sum / count;
    if (mean < bestMean) {
      bestMean = mean;
      bestSignId = signId;
    }
  }

  if (bestSignId === null) {
    return { sign: null, distance: Number.POSITIVE_INFINITY, confidence: 0, matched: false };
  }

  const matched = bestMean < threshold;
  const confidence = matched ? Math.max(0, 1 - bestMean / threshold) : 0;

  const sign = signs.find((s) => s.id === bestSignId) ?? null;
  return {
    // Always surface the best candidate; callers gate on `matched`.
    sign,
    distance: bestMean,
    confidence,
    matched,
  };
}

/**
 * Check whether two signs are too similar (conflict).
 *
 * Computes the minimum distance between any sample of sign A and any sample of
 * sign B. Returns the distance and whether it is below the conflict threshold.
 */
export function checkConflict(
  signA: Sign,
  signB: Sign,
  threshold: number = 0.12
): { distance: number; conflicting: boolean } {
  let min = Number.POSITIVE_INFINITY;
  for (const sa of signA.samples) {
    for (const sb of signB.samples) {
      const d = vectorDistance(sa.landmarks, sb.landmarks);
      if (d < min) min = d;
    }
  }
  return { distance: min, conflicting: min < threshold };
}
