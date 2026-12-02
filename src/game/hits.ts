/**
 * Hit evaluation (SPEC §4, step 3.4). Pure: no DOM, no clock. A peak (3.1) and the two target
 * circles (3.3) in, one result out. Everything is in unmirrored video pixels, y down, so "left" and
 * "right" are video-space sides, not display-space ones.
 */
import type { Peak } from '../track/peakDetector';
import type { TargetPair } from './targets';

/**
 * A side of the center line in *video* space. On a mirrored display 'left' is drawn on the right,
 * and neither is the juggler's own left or right: label the sides for the user in `ui/`.
 */
export type Side = 'left' | 'right';

export interface HitOptions {
  /**
   * How far below the targets' bottom edge a peak may be and still count, in target radii. SPEC §4:
   * the minimum height is "bottom of target − 1 radius", so 1 (the default): a peak lower than that
   * is a low pass or a carry and is ignored, one between the target and that line is a miss.
   */
  belowTargetRadii?: number;
}

export interface HitResult {
  /** The peak, so the caller can read its track, class and time. */
  peak: Peak;
  /** The target the peak is attributed to: the side of the center line it is on. */
  side: Side;
  hit: boolean;
  /** 0 for a miss; for a hit `round(100 × (1 − distPx / radiusPx))`, so 100 at the center. */
  score: number;
  /** The peak's signed offset from the target's center (peak − target), for consistency stats. */
  dxPx: number;
  dyPx: number;
  /** Distance from the target's center. */
  distPx: number;
  radiusPx: number;
}

/**
 * Evaluates one peak against the targets. Returns null when the peak is below the minimum height
 * (a low pass: it counts as neither a hit nor a miss). A hit on the very edge scores 0, so count
 * hits by `hit`, not by `score > 0`.
 *
 * The side is whichever side of the center line (halfway between the circles) the peak is on, and
 * a peak exactly on the line goes to the right. A peak outside both circles is a miss for its side.
 * A peak exactly on a circle's edge is a hit that scores 0.
 */
export function evaluatePeak(
  peak: Peak,
  targets: TargetPair,
  options: HitOptions = {},
): HitResult | null {
  const belowRadii = options.belowTargetRadii ?? 1;
  if (!(belowRadii >= 0) || !Number.isFinite(belowRadii)) {
    throw new RangeError('belowTargetRadii must be zero or positive');
  }
  const { left, right } = targets;
  for (const c of [left, right]) {
    if (![c.xPx, c.yPx, c.radiusPx].every(Number.isFinite)) {
      throw new RangeError('target fields must be finite');
    }
  }
  if (!(left.radiusPx > 0) || !(right.radiusPx > 0)) {
    throw new RangeError('target radii must be positive');
  }
  if (left.xPx > right.xPx) throw new RangeError('left target must not be right of the right one');
  if (!Number.isFinite(peak.xPx) || !Number.isFinite(peak.yPx)) {
    throw new RangeError('peak position must be finite');
  }
  const side: Side = peak.xPx < (left.xPx + right.xPx) / 2 ? 'left' : 'right';
  const target = side === 'left' ? left : right;
  // y is down: the bottom edge is y + r, and the lowest peak that counts is `belowRadii` radii lower.
  const lowestYPx = target.yPx + target.radiusPx * (1 + belowRadii);
  if (peak.yPx > lowestYPx) return null;
  const dxPx = peak.xPx - target.xPx;
  const dyPx = peak.yPx - target.yPx;
  const distPx = Math.hypot(dxPx, dyPx);
  const hit = distPx <= target.radiusPx;
  return {
    peak,
    side,
    hit,
    score: hit ? Math.round(100 * (1 - distPx / target.radiusPx)) : 0,
    dxPx,
    dyPx,
    distPx,
    radiusPx: target.radiusPx,
  };
}
