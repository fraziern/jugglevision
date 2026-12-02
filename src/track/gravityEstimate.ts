/**
 * Gravity from flights (SPEC 2.7). Pure: no DOM, no clock; times are media seconds, positions
 * unmirrored video pixels, y down.
 *
 * A ball in free flight follows y(t) = y0 + v0 t + g t² / 2. `fitGravity` fits that parabola to
 * the measured heights of one flight (a stretch between two filter restarts) and returns g;
 * `GravityEstimator` keeps the most recent fits and answers with their median, so a flight
 * that was cut short or contaminated by another ball is outvoted.
 */

export interface FlightSample {
  tSec: number;
  yPx: number;
}

export interface GravityFitOptions {
  /** Fewest samples for a fit. Default 6. */
  minSamples?: number;
  /** Shortest flight (first to last sample) worth fitting; a short arc says little about g. Default 0.2 s. */
  minSpanSec?: number;
  /** Largest RMS residual of the parabola; a larger one means this was not one free flight. Default 4 px. */
  maxRmsPx?: number;
}

export interface GravityFit {
  gPxPerS2: number;
  rmsPx: number;
  samples: number;
  spanSec: number;
}

/**
 * Least-squares parabola through the samples (in any order); null when there are too few, they
 * span too little time, the fit is poor, or the ball is not falling (g ≤ 0).
 */
export function fitGravity(
  samples: readonly FlightSample[],
  opts: GravityFitOptions = {},
): GravityFit | null {
  const minSamples = opts.minSamples ?? 6;
  const minSpanSec = opts.minSpanSec ?? 0.2;
  const maxRmsPx = opts.maxRmsPx ?? 4;
  const n = samples.length;
  if (n < minSamples) return null;
  let t0 = 0;
  let tMin = Number.POSITIVE_INFINITY;
  let tMax = Number.NEGATIVE_INFINITY;
  for (const s of samples) {
    if (!Number.isFinite(s.tSec) || !Number.isFinite(s.yPx)) return null;
    t0 += s.tSec;
    tMin = Math.min(tMin, s.tSec);
    tMax = Math.max(tMax, s.tSec);
  }
  t0 /= n;
  const spanSec = tMax - tMin;
  if (spanSec < minSpanSec) return null;
  // Normal equations for y = a + b τ + c τ², τ centered on the mean time (well conditioned).
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const r = [0, 0, 0];
  for (const s of samples) {
    const tau = s.tSec - t0;
    const basis = [1, tau, tau * tau];
    for (let i = 0; i < 3; i++) {
      r[i] = (r[i] ?? 0) + (basis[i] ?? 0) * s.yPx;
      for (let j = 0; j < 3; j++) {
        const row = m[i];
        if (row !== undefined) row[j] = (row[j] ?? 0) + (basis[i] ?? 0) * (basis[j] ?? 0);
      }
    }
  }
  const coef = solve3(m, r);
  if (coef === null) return null;
  const [a, b, c] = coef;
  let sumSq = 0;
  for (const s of samples) {
    const tau = s.tSec - t0;
    sumSq += (s.yPx - (a + b * tau + c * tau * tau)) ** 2;
  }
  const rmsPx = Math.sqrt(sumSq / n);
  const gPxPerS2 = 2 * c;
  if (!(gPxPerS2 > 0) || rmsPx > maxRmsPx) return null;
  return { gPxPerS2, rmsPx, samples: n, spanSec };
}

/** Solves a 3×3 system by Gaussian elimination with pivoting; null if singular. */
function solve3(m: number[][], r: number[]): [number, number, number] | null {
  const a = m.map((row, i) => [...row, r[i] ?? 0]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row]?.[col] ?? 0) > Math.abs(a[pivot]?.[col] ?? 0)) pivot = row;
    }
    const p = a[pivot];
    const c = a[col];
    if (p === undefined || c === undefined || Math.abs(p[col] ?? 0) < 1e-12) return null;
    a[pivot] = c;
    a[col] = p;
    for (let row = col + 1; row < 3; row++) {
      const cur = a[row];
      if (cur === undefined) return null;
      const f = (cur[col] ?? 0) / (p[col] ?? 1);
      for (let k = col; k < 4; k++) cur[k] = (cur[k] ?? 0) - f * (p[k] ?? 0);
    }
  }
  const x = [0, 0, 0];
  for (let row = 2; row >= 0; row--) {
    const cur = a[row];
    if (cur === undefined) return null;
    let v = cur[3] ?? 0;
    for (let k = row + 1; k < 3; k++) v -= (cur[k] ?? 0) * (x[k] ?? 0);
    x[row] = v / (cur[row] ?? 1);
  }
  return [x[0] ?? 0, x[1] ?? 0, x[2] ?? 0];
}

export interface GravityEstimatorOptions {
  /** How many of the most recent fits the median is taken over. Default 40. */
  window?: number;
  /** Fits needed before the estimate replaces the starting value. Default 8. */
  minFits?: number;
  /** A fit farther than this factor from the current value (either way) is thrown out. Default 3. */
  maxRatio?: number;
}

export class GravityEstimator {
  private readonly window: number;
  private readonly minFits: number;
  private readonly maxRatio: number;
  private fits: number[] = [];
  private accepted = 0;
  private current: number;

  /** `startPxPerS2` is the value in use until `minFits` flights have been fitted. */
  constructor(startPxPerS2: number, opts: GravityEstimatorOptions = {}) {
    if (!(startPxPerS2 > 0) || !Number.isFinite(startPxPerS2)) {
      throw new RangeError('startPxPerS2 must be positive');
    }
    this.current = startPxPerS2;
    this.window = opts.window ?? 40;
    this.minFits = opts.minFits ?? 8;
    this.maxRatio = opts.maxRatio ?? 3;
    if (!Number.isInteger(this.window) || this.window < 1) {
      throw new RangeError('window must be a positive integer');
    }
    if (!(this.maxRatio > 1)) throw new RangeError('maxRatio must be above 1');
  }

  /** The estimate (the starting value until there are enough fits). */
  get gPxPerS2(): number {
    return this.current;
  }

  /** How many fits the estimate rests on (at most `window`). */
  get fitCount(): number {
    return this.fits.length;
  }

  /** Fits taken in all, including those that scrolled out of the window. */
  get acceptedCount(): number {
    return this.accepted;
  }

  /** Adds one flight's fit. Returns false if it was thrown out as implausible. */
  add(gPxPerS2: number): boolean {
    if (!(gPxPerS2 > 0) || !Number.isFinite(gPxPerS2)) return false;
    // Until there is a median the starting value is a rough guess: don't hold the fits to it.
    if (this.fits.length >= this.minFits) {
      const ratio = gPxPerS2 / this.current;
      if (ratio > this.maxRatio || ratio < 1 / this.maxRatio) return false;
    }
    this.fits.push(gPxPerS2);
    if (this.fits.length > this.window) this.fits.shift();
    this.accepted++;
    if (this.fits.length >= this.minFits) {
      const sorted = [...this.fits].sort((p, q) => p - q);
      const mid = sorted.length >> 1;
      this.current =
        sorted.length % 2 === 1
          ? (sorted[mid] ?? this.current)
          : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
    }
    return true;
  }
}
