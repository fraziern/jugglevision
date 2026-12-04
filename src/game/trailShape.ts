/**
 * Geometry for the feedback trails (SPEC 5.5). Pure: no DOM; `ui/feedbackTrail.ts` draws what this
 * returns. Everything is in unmirrored video pixels, as the tracker's positions are.
 */

export interface TrailSample {
  tSec: number;
  xPx: number;
  yPx: number;
  /** The filter restarted here: it does not connect to the sample before it. */
  gap?: boolean;
}

export interface Pt {
  xPx: number;
  yPx: number;
}

/** The trail looks: 0 is off; 1-5 are the looks the Trails menu offers (SPEC 5.5). */
export type TrailStyle = 0 | 1 | 2 | 3 | 4 | 5;
export const trailStyles: readonly TrailStyle[] = [0, 1, 2, 3, 4, 5];
export const defaultTrailStyle: TrailStyle = 2;
export const isTrailStyle = (v: unknown): v is TrailStyle =>
  typeof v === 'number' && (trailStyles as readonly number[]).includes(v);
export const trailStyleLabels: Record<TrailStyle, string> = {
  0: 'Off',
  1: '1 · Comet',
  2: '2 · Ball color',
  3: '3 · Beads',
  4: '4 · Neon',
  5: '5 · Psychedelic',
};

/**
 * The recent path of a ball, oldest first: the samples of the last `windowSec` since the filter
 * last restarted, with the newest `gapPx` of path cut off so the trail ends behind the ball and
 * never covers it. Empty when the path is not longer than the gap.
 */
export function trailPath(
  trail: readonly TrailSample[],
  windowSec: number,
  gapPx: number,
): (Pt & { tSec: number })[] {
  const newest = trail[trail.length - 1];
  if (newest === undefined) return [];
  const kept: TrailSample[] = [];
  for (let i = trail.length - 1; i >= 0; i--) {
    const p = trail[i];
    if (p === undefined || newest.tSec - p.tSec > windowSec) break;
    kept.push(p);
    if (p.gap === true) break; // the path starts here
  }
  kept.reverse();
  if (kept.length < 2) return [];
  if (!(gapPx > 0)) return kept.map(({ xPx, yPx, tSec }) => ({ xPx, yPx, tSec }));
  // Walk back from the ball until `gapPx` of path is behind us, then keep the rest.
  let left = gapPx;
  for (let i = kept.length - 1; i > 0; i--) {
    const a = kept[i];
    const b = kept[i - 1];
    if (a === undefined || b === undefined) break;
    const d = Math.hypot(a.xPx - b.xPx, a.yPx - b.yPx);
    if (d >= left && d > 0) {
      const f = left / d; // how far back along this segment the cut is
      const cut = {
        xPx: a.xPx + (b.xPx - a.xPx) * f,
        yPx: a.yPx + (b.yPx - a.yPx) * f,
        tSec: a.tSec + (b.tSec - a.tSec) * f,
      };
      const rest = kept.slice(0, i).map(({ xPx, yPx, tSec }) => ({ xPx, yPx, tSec }));
      return rest.length === 0 ? [] : [...rest, cut];
    }
    left -= d;
  }
  return [];
}

/** A smooth curve through the points (Catmull-Rom), `steps` points per original segment. */
export function smoothPath(points: readonly Pt[], steps = 4): Pt[] {
  if (points.length < 3) return points.map(({ xPx, yPx }) => ({ xPx, yPx }));
  const out: Pt[] = [];
  const at = (i: number): Pt =>
    points[Math.min(points.length - 1, Math.max(0, i))] ?? points[0] ?? { xPx: 0, yPx: 0 };
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number): number =>
        0.5 *
        (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ xPx: f(p0.xPx, p1.xPx, p2.xPx, p3.xPx), yPx: f(p0.yPx, p1.yPx, p2.yPx, p3.yPx) });
    }
  }
  const last = points[points.length - 1];
  if (last !== undefined) out.push({ xPx: last.xPx, yPx: last.yPx });
  return out;
}

/**
 * The two edges of a ribbon along the path, `tailWidthPx` wide at the first point and
 * `headWidthPx` at the last, easing between (smoothly, so the taper has no kink).
 */
export function ribbonEdges(
  points: readonly Pt[],
  tailWidthPx: number,
  headWidthPx: number,
): { left: Pt[]; right: Pt[] } {
  const left: Pt[] = [];
  const right: Pt[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    if (p === undefined || a === undefined || b === undefined) continue;
    const dx = b.xPx - a.xPx;
    const dy = b.yPx - a.yPx;
    const len = Math.hypot(dx, dy) || 1;
    const u = n > 1 ? i / (n - 1) : 1;
    const ease = u * u * (3 - 2 * u);
    const half = (tailWidthPx + (headWidthPx - tailWidthPx) * ease) / 2;
    left.push({ xPx: p.xPx - (dy / len) * half, yPx: p.yPx + (dx / len) * half });
    right.push({ xPx: p.xPx + (dy / len) * half, yPx: p.yPx - (dx / len) * half });
  }
  return { left, right };
}

/** Points `stepPx` apart along the path (the first point, then every `stepPx` of length). */
export function resampleByDistance(points: readonly Pt[], stepPx: number): Pt[] {
  const first = points[0];
  if (first === undefined || !(stepPx > 0)) return [];
  const out: Pt[] = [first];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) continue;
    const d = Math.hypot(b.xPx - a.xPx, b.yPx - a.yPx);
    let at = stepPx - carry;
    while (at <= d) {
      const f = at / d;
      out.push({ xPx: a.xPx + (b.xPx - a.xPx) * f, yPx: a.yPx + (b.yPx - a.yPx) * f });
      at += stepPx;
    }
    carry = d - (at - stepPx);
  }
  return out;
}
