/**
 * ID stability from a track log (SPEC 2.8). Pure: no DOM, no clock, no file access.
 *
 * The log has no ground truth of which ball is which, but the LED balls have different colors,
 * so the detector's color stands in for identity. Every flight frame of a track that has a
 * detector box on it (the track's ring inside the box) with a saturated color is a sample
 * `(id, color)`. Colors are grouped by hue (a gap of `hueGapDeg` between sorted hues starts a
 * new group). A sample is stable when its color group is the one its ID carries the most: an ID
 * that follows a ball and then jumps to a ball of another color (a swap) is wrong on the samples
 * where it follows the other ball.
 *
 * Reborn IDs (the old one died, a new one was issued for the same ball) are not swaps, so they
 * are reported apart: `idsIssued` against `maxActive` (the most balls tracked at once) says how
 * much the IDs churned.
 *
 * Limits: balls of the same color or with no saturated color (a white ball) cannot be told
 * apart, so a swap between them is not seen (`colorsSeparateBalls` says whether there were fewer
 * color groups than balls); samples are only taken where a detector box is, so a ball the
 * detector misses for long is not scored. The result is a proxy, good for comparing runs of the
 * tracker on one clip, not an absolute truth.
 */
import type { LogRecord, TrackLogMeta } from './trackLog';

export interface TrackLogFile {
  meta: TrackLogMeta;
  records: readonly LogRecord[];
}

export interface IdStabilityOptions {
  /** A track is in flight above this speed, in frame heights per second. Default 0.2. */
  flightSpeedHeightsPerS?: number;
  /** A box is on a track when the track is within this fraction of the box's longer side from its center. Default 0.6. */
  boxReach?: number;
  /** Boxes less saturated than this have no reliable hue. Default 0.45. */
  minSaturation?: number;
  /** Hues farther apart than this are different colors. Default 20°. */
  hueGapDeg?: number;
  /** A color group with fewer than this share of the samples is noise. Default 0.02. */
  minGroupShare?: number;
}

export interface IdStability {
  durationSec: number;
  /** Frames the log has tracks for. */
  frames: number;
  /** Track-frames in flight (active and moving). */
  flightFrames: number;
  /** Of those, the ones with a box and a color on them. */
  samples: number;
  /** Color groups found, each with the IDs that carried it and the samples per ID. */
  groups: { hueDeg: number; samples: number; ids: Record<number, number> }[];
  /** Samples whose color group is the one their ID follows the most. */
  stableSamples: number;
  /** `stableSamples / samples`; NaN when there are no samples. */
  stableFraction: number;
  /** Samples whose ID, mostly on another color group, followed the wrong ball. */
  swappedSamples: number;
  /** Distinct IDs seen on active tracks. */
  idsIssued: number;
  /** Most active tracks at once (the number of balls, if the tracker had them all). */
  maxActive: number;
  /** IDs beyond the most balls tracked at once: balls that got a second ID. */
  excessIds: number;
  /** There were at least as many color groups as balls, so a swap between two balls shows. */
  colorsSeparateBalls: boolean;
}

const circularDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** Groups hues (degrees) into colors: sorted around the circle, a gap starts a new group. */
export function groupHues(hues: readonly number[], gapDeg: number): number[] {
  if (hues.length === 0) return [];
  const sorted = [...hues].map((h) => ((h % 360) + 360) % 360).sort((a, b) => a - b);
  // Start at the widest gap, so a group is never split by the 0/360 seam.
  let widest = -1;
  let start = 0;
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length] ?? 0;
    const cur = sorted[i] ?? 0;
    const gap = (next - cur + 360) % 360 || (sorted.length === 1 ? 360 : 0);
    if (gap > widest) {
      widest = gap;
      start = (i + 1) % sorted.length;
    }
  }
  const centers: number[] = [];
  let group: number[] = [];
  const flush = (): void => {
    if (group.length === 0) return;
    const first = group[0] ?? 0;
    // Mean of the offsets from the first hue, so the seam does not matter.
    const mean = group.reduce((s, h) => s + ((h - first + 540) % 360) - 180, 0) / group.length;
    centers.push((((first + mean) % 360) + 360) % 360);
    group = [];
  };
  for (let k = 0; k < sorted.length; k++) {
    const h = sorted[(start + k) % sorted.length] ?? 0;
    const prev = group[group.length - 1];
    if (prev !== undefined && circularDistance(prev, h) > gapDeg) flush();
    group.push(h);
  }
  flush();
  return centers;
}

export function evaluateIdStability(log: TrackLogFile, opts: IdStabilityOptions = {}): IdStability {
  const flightSpeedHeightsPerS = opts.flightSpeedHeightsPerS ?? 0.2;
  const boxReach = opts.boxReach ?? 0.6;
  const minSaturation = opts.minSaturation ?? 0.45;
  const hueGapDeg = opts.hueGapDeg ?? 20;
  const minGroupShare = opts.minGroupShare ?? 0.02;
  const heightPx = log.meta.heightPx > 0 ? log.meta.heightPx : 720;
  const minSpeedPxPerS = flightSpeedHeightsPerS * heightPx;

  // Frames by time (ms), to find the frame a detector result is of.
  const frameAt = new Map<number, Extract<LogRecord, { k: 'f' }>>();
  let firstSec = Number.POSITIVE_INFINITY;
  let lastSec = Number.NEGATIVE_INFINITY;
  let frames = 0;
  let flightFrames = 0;
  let maxActive = 0;
  const ids = new Set<number>();
  for (const r of log.records) {
    if (r.k !== 'f') continue;
    frames++;
    firstSec = Math.min(firstSec, r.t);
    lastSec = Math.max(lastSec, r.t);
    frameAt.set(Math.round(r.t * 1000), r);
    let active = 0;
    for (const [id, , , vx, vy, status] of r.tracks) {
      if (status !== 'a') continue;
      active++;
      ids.add(id);
      if (Math.hypot(vx, vy) >= minSpeedPxPerS) flightFrames++;
    }
    maxActive = Math.max(maxActive, active);
  }

  // Samples: (id, hue) wherever an in-flight track sits on a saturated detector box.
  const samples: { id: number; hueDeg: number }[] = [];
  for (const r of log.records) {
    if (r.k !== 'd') continue;
    const frame = frameAt.get(Math.round(r.t * 1000));
    if (frame === undefined) continue;
    for (const box of r.boxes) {
      const [x1, y1, x2, y2, , hueDeg, saturation] = box;
      if (
        x1 === undefined ||
        y1 === undefined ||
        x2 === undefined ||
        y2 === undefined ||
        hueDeg === undefined ||
        saturation === undefined ||
        saturation < minSaturation
      ) {
        continue;
      }
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const reachPx = boxReach * Math.max(x2 - x1, y2 - y1);
      let best: { id: number; d: number } | null = null;
      for (const [id, x, y, vx, vy, status] of frame.tracks) {
        if (status !== 'a' || Math.hypot(vx, vy) < minSpeedPxPerS) continue;
        const d = Math.hypot(x - cx, y - cy);
        if (d <= reachPx && (best === null || d < best.d)) best = { id, d };
      }
      if (best !== null) samples.push({ id: best.id, hueDeg });
    }
  }

  const empty: IdStability = {
    durationSec: frames > 0 ? lastSec - firstSec : 0,
    frames,
    flightFrames,
    samples: 0,
    groups: [],
    stableSamples: 0,
    stableFraction: Number.NaN,
    swappedSamples: 0,
    idsIssued: ids.size,
    maxActive,
    excessIds: Math.max(0, ids.size - maxActive),
    colorsSeparateBalls: false,
  };
  if (samples.length === 0) return empty;

  // Color groups, dropping the tiny ones (a stray box of another color).
  const centers = groupHues(
    samples.map((s) => s.hueDeg),
    hueGapDeg,
  );
  const groupOf = (hueDeg: number): number => {
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    centers.forEach((c, i) => {
      const d = circularDistance(c, hueDeg);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const counts = centers.map(() => new Map<number, number>()); // per group: id → samples
  const idGroups = new Map<number, number[]>(); // per id: samples per group
  const labeled = samples.map((s) => ({ id: s.id, group: groupOf(s.hueDeg) }));
  for (const { id, group } of labeled) {
    const m = counts[group];
    if (m !== undefined) m.set(id, (m.get(id) ?? 0) + 1);
    const g = idGroups.get(id) ?? centers.map(() => 0);
    g[group] = (g[group] ?? 0) + 1;
    idGroups.set(id, g);
  }
  const groupTotals = counts.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const keep = groupTotals.map((n) => n >= minGroupShare * samples.length);
  const majorityGroup = new Map<number, number>();
  for (const [id, g] of idGroups) {
    let best = 0;
    g.forEach((n, i) => {
      if (n > (g[best] ?? 0)) best = i;
    });
    majorityGroup.set(id, best);
  }

  let used = 0;
  let stable = 0;
  let swapped = 0;
  for (const { id, group } of labeled) {
    if (keep[group] !== true) continue;
    used++;
    const own = majorityGroup.get(id) === group;
    if (!own) swapped++;
    if (own) stable++;
  }
  const keptGroups = centers
    .map((hueDeg, i) => ({ hueDeg, i }))
    .filter(({ i }) => keep[i] === true);
  return {
    ...empty,
    samples: used,
    groups: keptGroups.map(({ hueDeg, i }) => ({
      hueDeg: Math.round(hueDeg),
      samples: groupTotals[i] ?? 0,
      ids: Object.fromEntries(counts[i] ?? []),
    })),
    stableSamples: stable,
    stableFraction: used > 0 ? stable / used : Number.NaN,
    swappedSamples: swapped,
    colorsSeparateBalls: keptGroups.length >= maxActive,
  };
}
