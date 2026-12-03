/**
 * Peak (apex) detector (SPEC 3.1). Pure: no DOM, no clock; times are media seconds, positions
 * unmirrored video pixels, y down (so a ball's apex is its smallest y).
 *
 * A ball in free flight follows y(t) = y0 + v0 t + g t² / 2 and x(t) = x0 + vx t. With gravity
 * `g` known (the tracker learns it, SPEC 2.7) the apex of the last stretch of a track's trail is
 * a linear least-squares fit: subtract the g t² / 2 term, fit a line to what is left, and the
 * apex is at t* = -c1 / g. That gives a sub-frame time and a position that does not depend on the
 * frame the maximum height happened to fall on, and it uses the trail (filtered positions,
 * corrected by later measurements) rather than the live velocity, which is the noisiest quantity
 * the filter has (SPEC 5.2a).
 *
 * A peak is reported once per throw, when the fitted apex time has passed the current frame time
 * after the track was seen rising. After that the track cannot report again until it has been
 * seen falling (or has had no clean fit for a moment, as after a catch), so noise near the apex
 * cannot make a double peak. A held ball, a dormant track or a stretch that is not one parabola
 * (a throw or catch in the window) never reports.
 */
import type { Track, TrailPoint } from './trackManager';

export interface Peak {
  trackId: number;
  /** The track's color class, so the caller can tell the balls apart. */
  classId: number;
  /** The apex time, sub-frame (not the time it was detected). */
  tSec: number;
  /** Where the ball is at the apex. */
  xPx: number;
  yPx: number;
  /** When it was detected: the frame time of the update that reported it. */
  detectedSec: number;
  /** RMS residual of the fit (x and y together) and the samples it used. */
  rmsPx: number;
  samples: number;
}

export interface PeakDetectorOptions {
  /** Trail windows to try, longest first; the first that is one clean parabola is used. Default 0.4, 0.3, 0.22, 0.16, 0.12 s. */
  windowsSec?: readonly number[];
  /** Fewest trail points in a fit. Default 6. */
  minSamples?: number;
  /** The least RMS residual (x and y together) allowed for a window to count as one free flight: the limit never goes below this. Default 4 px at 720 px high. */
  maxRmsPx?: number;
  /**
   * The residual limit also grows with the ball: `maxRmsBallFrac` × the track's ball size, if that
   * is more than `maxRmsPx`. The live trail carries the jitter of the color-search blobs, which is
   * a share of the ball's size (a 90 px ball jitters by 15 px, a 36 px one by 6). Default 0.18.
   */
  maxRmsBallFrac?: number;
  /** An apex this far ahead of now means the ball is still rising. Default 0.025 s. */
  risingMarginSec?: number;
  /** Without a clean fit for this long, a track may report its next peak. Default 0.15 s. */
  rearmAfterSec?: number;
  /** A fitted apex older than this at the time it would be reported is dropped, not reported. Default 0.25 s. */
  maxStaleSec?: number;
  /**
   * A track whose newest trail point is older than this is not fitted: the tracker stops extending
   * the trail of a track it has not seen for a while, and its old points say nothing about where
   * the ball is now. Default 0.1 s.
   */
  maxTrailAgeSec?: number;
  /** A track reports at most one peak per this many seconds (a throw takes much longer). Default 0.3 s. */
  minPeakGapSec?: number;
}

export interface ApexFit {
  tSec: number;
  xPx: number;
  yPx: number;
  rmsPx: number;
  samples: number;
  /** Time of the first point used. */
  startSec: number;
}

/**
 * The apex of the parabola of height through the points, with gravity fixed at `gPxPerS2`, and
 * the ball's x there (a straight line in x). Null when there are fewer than `minSamples` points,
 * they span no time, or gravity is not positive.
 */
export function fitApex(
  points: readonly Pick<TrailPoint, 'tSec' | 'xPx' | 'yPx'>[],
  gPxPerS2: number,
  minSamples = 6,
): ApexFit | null {
  const n = points.length;
  if (n < minSamples || !(gPxPerS2 > 0)) return null;
  let t0 = 0;
  for (const p of points) t0 += p.tSec;
  t0 /= n;
  // z = y - g τ² / 2 is a line in τ (centered on the mean time, so the sums decouple).
  let sumZ = 0;
  let sumX = 0;
  let sumTauZ = 0;
  let sumTauX = 0;
  let sumTau2 = 0;
  for (const p of points) {
    const tau = p.tSec - t0;
    const z = p.yPx - 0.5 * gPxPerS2 * tau * tau;
    sumZ += z;
    sumX += p.xPx;
    sumTauZ += tau * z;
    sumTauX += tau * p.xPx;
    sumTau2 += tau * tau;
  }
  if (!(sumTau2 > 0)) return null;
  const c0 = sumZ / n;
  const c1 = sumTauZ / sumTau2;
  const a = sumX / n;
  const b = sumTauX / sumTau2;
  let sumSq = 0;
  for (const p of points) {
    const tau = p.tSec - t0;
    const ry = p.yPx - (c0 + c1 * tau + 0.5 * gPxPerS2 * tau * tau);
    const rx = p.xPx - (a + b * tau);
    sumSq += ry * ry + rx * rx;
  }
  const tauStar = -c1 / gPxPerS2;
  return {
    tSec: t0 + tauStar,
    xPx: a + b * tauStar,
    yPx: c0 - (c1 * c1) / (2 * gPxPerS2),
    rmsPx: Math.sqrt(sumSq / n),
    samples: n,
    startSec: points[0]?.tSec ?? t0,
  };
}

interface TrackState {
  /** Seen rising since the last report: the next apex may be reported. */
  armed: boolean;
  /** May arm: no report yet, or the fall (or a gap in clean fits) after the last one was seen. */
  rearmOk: boolean;
  /** Last time a clean fit existed. */
  lastFitSec: number;
  /** Apex time of the last peak reported. */
  lastPeakSec: number;
}

/** Options for a frame of the given height: the pixel residual limit scales with it. */
export function peakOptionsForFrame(heightPx: number): PeakDetectorOptions {
  if (!(heightPx > 0)) throw new RangeError('heightPx must be positive');
  return { maxRmsPx: (4 * heightPx) / 720 };
}

export class PeakDetector {
  private readonly windowsSec: readonly number[];
  private readonly minSamples: number;
  private readonly maxRmsPx: number;
  private readonly maxRmsBallFrac: number;
  private readonly risingMarginSec: number;
  private readonly rearmAfterSec: number;
  private readonly maxStaleSec: number;
  private readonly maxTrailAgeSec: number;
  private readonly minPeakGapSec: number;
  private lastNowSec = Number.NEGATIVE_INFINITY;
  private states = new Map<number, TrackState>();

  constructor(opts: PeakDetectorOptions = {}) {
    this.windowsSec = opts.windowsSec ?? [0.4, 0.3, 0.22, 0.16, 0.12];
    this.minSamples = opts.minSamples ?? 6;
    this.maxRmsPx = opts.maxRmsPx ?? 4;
    this.maxRmsBallFrac = opts.maxRmsBallFrac ?? 0.18;
    this.risingMarginSec = opts.risingMarginSec ?? 0.025;
    this.rearmAfterSec = opts.rearmAfterSec ?? 0.15;
    this.maxStaleSec = opts.maxStaleSec ?? 0.25;
    this.maxTrailAgeSec = opts.maxTrailAgeSec ?? 0.1;
    this.minPeakGapSec = opts.minPeakGapSec ?? 0.3;
    if (this.windowsSec.length === 0 || this.windowsSec.some((w) => !(w > 0)))
      throw new RangeError('windowsSec must be a non-empty list of positive numbers');
    for (const [name, value] of [
      ['minSamples', this.minSamples],
      ['maxRmsPx', this.maxRmsPx],
      ['risingMarginSec', this.risingMarginSec],
      ['rearmAfterSec', this.rearmAfterSec],
      ['maxStaleSec', this.maxStaleSec],
      ['maxTrailAgeSec', this.maxTrailAgeSec],
      ['minPeakGapSec', this.minPeakGapSec],
    ] as const) {
      if (!(value > 0) || !Number.isFinite(value)) throw new RangeError(`${name} must be positive`);
    }
    // Zero turns the ball-size scaling off.
    if (!(this.maxRmsBallFrac >= 0) || !Number.isFinite(this.maxRmsBallFrac))
      throw new RangeError('maxRmsBallFrac must be zero or positive');
  }

  /** Forget every track (a seek, a source switch). */
  reset(): void {
    this.states = new Map();
    this.lastNowSec = Number.NEGATIVE_INFINITY;
  }

  /**
   * One frame: `tNowSec` is the frame's time (the tracks have been advanced to it) and
   * `gPxPerS2` the tracker's learned gravity. Returns the peaks that have just been completed,
   * oldest first (usually none). Time going backwards (a seek the caller did not announce)
   * resets the detector, as it does the tracker.
   */
  update(tNowSec: number, tracks: readonly Track[], gPxPerS2: number): Peak[] {
    if (!Number.isFinite(tNowSec)) throw new RangeError('tNowSec must be finite');
    if (tNowSec < this.lastNowSec) this.reset();
    this.lastNowSec = tNowSec;
    const peaks: Peak[] = [];
    const seen = new Set<number>();
    for (const track of tracks) {
      // Only a confirmed track in the air: a tentative, dormant (caught, hidden) or unconfirmed
      // one has no apex to report.
      if (track.id <= 0 || track.status !== 'active') continue;
      seen.add(track.id);
      const state = this.states.get(track.id) ?? {
        armed: false,
        rearmOk: true,
        lastFitSec: Number.NEGATIVE_INFINITY,
        lastPeakSec: Number.NEGATIVE_INFINITY,
      };
      this.states.set(track.id, state);
      const newest = track.trail[track.trail.length - 1];
      const stale = newest === undefined || tNowSec - newest.tSec > this.maxTrailAgeSec;
      const scaledPx = this.maxRmsBallFrac * track.sizePx;
      const limitPx = Number.isFinite(scaledPx) ? Math.max(this.maxRmsPx, scaledPx) : this.maxRmsPx;
      const fit = stale ? null : this.bestFit(track.trail, tNowSec, gPxPerS2, limitPx);
      if (fit === null) {
        if (tNowSec - state.lastFitSec > this.rearmAfterSec) {
          state.armed = false;
          state.rearmOk = true;
        }
        continue;
      }
      state.lastFitSec = tNowSec;
      if (fit.tSec > tNowSec + this.risingMarginSec) {
        if (state.rearmOk) state.armed = true;
      } else if (fit.tSec <= tNowSec) {
        if (state.armed) {
          state.armed = false;
          state.rearmOk = false;
          if (
            tNowSec - fit.tSec <= this.maxStaleSec &&
            fit.tSec - state.lastPeakSec >= this.minPeakGapSec
          ) {
            state.lastPeakSec = fit.tSec;
            peaks.push({
              trackId: track.id,
              classId: track.classId,
              tSec: fit.tSec,
              xPx: fit.xPx,
              yPx: fit.yPx,
              detectedSec: tNowSec,
              rmsPx: fit.rmsPx,
              samples: fit.samples,
            });
          }
        }
        // Clearly past the apex: the fall has been seen, so the next rise is a new throw.
        if (fit.tSec < tNowSec - this.risingMarginSec) state.rearmOk = true;
      }
    }
    for (const id of [...this.states.keys()]) if (!seen.has(id)) this.states.delete(id);
    return peaks.sort((a, b) => a.tSec - b.tSec);
  }

  /** The longest trail window, from the last gap on, that is one clean parabola. */
  private bestFit(
    trail: readonly TrailPoint[],
    tNowSec: number,
    gPxPerS2: number,
    maxRmsPx: number,
  ): ApexFit | null {
    // The trail from its last restart-gap on: a gap is a throw, a catch or a jump.
    let from = 0;
    for (let i = trail.length - 1; i >= 0; i--) {
      if (trail[i]?.gap === true) {
        from = i;
        break;
      }
    }
    // Fit every window. A longer one has less noise in it, but one that reaches back across a
    // throw, a catch or a filter restart has a kink the parabola cannot follow, which shows as a
    // larger residual: take the longest window whose residual is close to the best one's.
    const fits: ApexFit[] = [];
    for (const windowSec of this.windowsSec) {
      let start = from;
      while (start < trail.length && (trail[start]?.tSec ?? 0) < tNowSec - windowSec) start++;
      const points = trail.slice(start);
      if (points.length < this.minSamples) continue;
      const fit = fitApex(points, gPxPerS2, this.minSamples);
      if (fit !== null && fit.rmsPx <= maxRmsPx) fits.push(fit);
    }
    if (fits.length === 0) return null;
    const best = Math.min(...fits.map((f) => f.rmsPx));
    return fits.find((f) => f.rmsPx <= 1.5 * best + 0.5) ?? null;
  }
}
