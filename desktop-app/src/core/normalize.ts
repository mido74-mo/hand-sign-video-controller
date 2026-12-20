/**
 * Pure landmark normalization.
 *
 * Takes raw MediaPipe hand landmarks (21 points * 3 coords = 63 values) and
 * normalizes them so the same pose yields a near-identical vector regardless of
 * position, scale, or (optionally) rotation in the frame.
 *
 * All functions here have no browser or camera dependencies so they can be
 * unit tested in Vitest with jsdom.
 */

export type Point3 = { x: number; y: number; z: number };

export interface NormalizedLandmarks {
  /** Flattened 63 values (21 * 3), zero-centered, unit-scale. */
  vector: number[];
  /** Points kept as objects for debugging / visualization. */
  points: Point3[];
  /** Scale factor applied (1 / distance between wrist and middle-finger MCP). */
  scale: number;
  /** Translation applied (wrist position before centering). */
  translation: Point3;
}

/** Indexes of the 21 MediaPipe hand landmarks. */
export const LANDMARK_INDEX = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_FINGER_MCP: 5,
  INDEX_FINGER_PIP: 6,
  INDEX_FINGER_DIP: 7,
  INDEX_FINGER_TIP: 8,
  MIDDLE_FINGER_MCP: 9,
  MIDDLE_FINGER_PIP: 10,
  MIDDLE_FINGER_DIP: 11,
  MIDDLE_FINGER_TIP: 12,
  RING_FINGER_MCP: 13,
  RING_FINGER_PIP: 14,
  RING_FINGER_DIP: 15,
  RING_FINGER_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

/** Convert a flat array of 63 numbers into an array of 21 Point3. */
export function flatToPoints(flat: number[]): Point3[] {
  if (flat.length !== 63) {
    throw new Error(`Expected 63 values (21*3), got ${flat.length}`);
  }
  const points: Point3[] = [];
  for (let i = 0; i < 21; i += 1) {
    points.push({ x: flat[i * 3], y: flat[i * 3 + 1], z: flat[i * 3 + 2] });
  }
  return points;
}

/** Convert an array of 21 Point3 into a flat array of 63 numbers. */
export function pointsToFlat(points: Point3[]): number[] {
  const flat: number[] = [];
  for (const p of points) {
    flat.push(p.x, p.y, p.z);
  }
  return flat;
}

/** Euclidean distance between two points. */
export function dist(a: Point3, b: Point3): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
}

/**
 * Normalize a set of landmarks.
 *
 * - Translation: subtract wrist (landmark 0) so the hand is centered at origin.
 * - Scale: divide by the wrist -> middle-finger MCP distance (landmark 9),
 *   making the pose invariant to hand distance from camera.
 * - Rotation: optional. If `normalizeRotation` is true, align the
 *   wrist->middle-MCP vector with the positive X axis so the pose is invariant
 *   to in-plane rotation. This also makes left/right hands mirror-symmetric,
 *   which is desirable for pose matching but loses handedness info.
 */
export function normalizeLandmarks(
  points: Point3[],
  options: { normalizeRotation?: boolean } = {}
): NormalizedLandmarks {
  const { normalizeRotation = false } = options;
  const wrist = points[LANDMARK_INDEX.WRIST];
  const middleMcp = points[LANDMARK_INDEX.MIDDLE_FINGER_MCP];

  // Translation: center on wrist.
  const translated = points.map((p) => ({
    x: p.x - wrist.x,
    y: p.y - wrist.y,
    z: p.z - wrist.z,
  }));

  // Scale: unit distance between wrist and middle MCP.
  const scale = dist(wrist, middleMcp);
  const safeScale = scale > 1e-6 ? scale : 1;

  const scaled = translated.map((p) => ({
    x: p.x / safeScale,
    y: p.y / safeScale,
    z: p.z / safeScale,
  }));

  let rotated = scaled;
  if (normalizeRotation) {
    // Rotate so the wrist->middle-MCP vector points along +X.
    const vx = scaled[LANDMARK_INDEX.MIDDLE_FINGER_MCP].x;
    const vy = scaled[LANDMARK_INDEX.MIDDLE_FINGER_MCP].y;
    const angle = Math.atan2(vy, vx);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    rotated = scaled.map((p) => ({
      x: p.x * cos - p.y * sin,
      y: p.x * sin + p.y * cos,
      z: p.z,
    }));
  }

  const vector = pointsToFlat(rotated);
  return {
    vector,
    points: rotated,
    scale: safeScale,
    translation: wrist,
  };
}

/**
 * Distance between two normalized vectors: root-mean-square (per-coordinate)
 * Euclidean distance, i.e. Euclidean / sqrt(n). RMS keeps thresholds
 * meaningful independent of vector length: same-pose recordings typically
 * measure 0.04–0.15, different poses 0.3+. Returns
 * Number.POSITIVE_INFINITY if lengths differ (or are zero).
 */
export function vectorDistance(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / a.length);
}
