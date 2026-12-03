import { describe, expect, it } from 'vitest';
import { generateCascade, observe, seededRandom } from '../../test/synth/cascade';
import { fitApex, PeakDetector, peakOptionsForFrame, type Peak } from './peakDetector';
import { TrackManager, type Track, type TrailPoint, type TrackStatus } from './trackManager';

const gPxPerS2 = 2400;
const fps = 60;

/** A track view with just what the detector reads. */
function track(id: number, trail: TrailPoint[], status: TrackStatus = 'active', sizePx = 0): Track {
  const last = trail[trail.length - 1];
  return {
    id,
    status,
    classId: 1,
    xPx: last?.xPx ?? 0,
    yPx: last?.yPx ?? 0,
    vxPxPerS: 0,
    vyPxPerS: 0,
    color: null,
    sinceRestart: 10,
    hits: 10,
    missedRounds: 0,
    coastSec: 0,
    sizePx,
    trail,
  };
}

/** One throw from (x0, y0): leaves at t = 0 with vy0 < 0, apex at t = -vy0 / g. */
function flight(
  tSec: number,
  opts: { vxPxPerS?: number; apexAtSec?: number; x0?: number; y0?: number } = {},
): { xPx: number; yPx: number } {
  const apexAt = opts.apexAtSec ?? 0.42;
  const vy0 = -gPxPerS2 * apexAt;
  return {
    xPx: (opts.x0 ?? 500) + (opts.vxPxPerS ?? 350) * tSec,
    yPx: (opts.y0 ?? 600) + vy0 * tSec + 0.5 * gPxPerS2 * tSec * tSec,
  };
}

/** Feeds a trail of a flight frame by frame (as the tracker's 1 s trail would grow); returns the peaks. */
function runFlight(
  noiseSigmaPx: number,
  seed: number,
  opts: { vxPxPerS?: number; apexAtSec?: number; durationSec?: number } = {},
  detector = new PeakDetector(),
): Peak[] {
  const rand = seededRandom(seed);
  const gauss = (): number =>
    Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const trail: TrailPoint[] = [];
  const peaks: Peak[] = [];
  const frames = Math.round((opts.durationSec ?? 1) * fps);
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    const p = flight(t, opts);
    trail.push({
      tSec: t,
      xPx: p.xPx + noiseSigmaPx * gauss(),
      yPx: p.yPx + noiseSigmaPx * gauss(),
      ...(i === 0 ? { gap: true } : {}),
    });
    peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
  }
  return peaks;
}

describe('fitApex', () => {
  it('finds the exact apex of a noiseless parabola', () => {
    const points = Array.from({ length: 12 }, (_, i) => {
      const t = i / fps;
      return { tSec: t, ...flight(t, { apexAtSec: 0.4, vxPxPerS: -200 }) };
    });
    const fit = fitApex(points, gPxPerS2);
    expect(fit).not.toBeNull();
    expect(fit?.tSec).toBeCloseTo(0.4, 9);
    const apex = flight(0.4, { apexAtSec: 0.4, vxPxPerS: -200 });
    expect(fit?.yPx).toBeCloseTo(apex.yPx, 6);
    expect(fit?.xPx).toBeCloseTo(apex.xPx, 6);
    expect(fit?.rmsPx).toBeLessThan(1e-6);
  });

  it('finds an apex that lies after the last sample, and one before the first', () => {
    const rising = Array.from({ length: 8 }, (_, i) => ({
      tSec: i / fps,
      ...flight(i / fps),
    }));
    expect(fitApex(rising, gPxPerS2)?.tSec).toBeCloseTo(0.42, 9);
    const falling = Array.from({ length: 8 }, (_, i) => ({
      tSec: 0.6 + i / fps,
      ...flight(0.6 + i / fps),
    }));
    expect(fitApex(falling, gPxPerS2)?.tSec).toBeCloseTo(0.42, 9);
  });

  it('refuses too few points, no time span, and non-positive gravity', () => {
    const p = { tSec: 0, xPx: 0, yPx: 0 };
    expect(fitApex([p, p, p], gPxPerS2)).toBeNull();
    expect(
      fitApex(
        Array.from({ length: 8 }, () => p),
        gPxPerS2,
      ),
    ).toBeNull();
    const pts = Array.from({ length: 8 }, (_, i) => ({ tSec: i / fps, xPx: 0, yPx: i }));
    expect(fitApex(pts, 0)).toBeNull();
    expect(fitApex(pts, -5)).toBeNull();
  });
});

describe('PeakDetector: one flight', () => {
  it('reports one peak with the exact apex, within a frame of it, with no noise', () => {
    const peaks = runFlight(0, 1);
    expect(peaks).toHaveLength(1);
    const apex = flight(0.42);
    const [peak] = peaks;
    expect(peak?.tSec).toBeCloseTo(0.42, 6);
    expect(Math.hypot((peak?.xPx ?? 0) - apex.xPx, (peak?.yPx ?? 0) - apex.yPx)).toBeLessThan(0.5);
    expect(peak?.trackId).toBe(1);
    expect(peak?.classId).toBe(1);
    // Detected at the first frame at or after the apex, so the feedback latency is about a frame.
    expect((peak?.detectedSec ?? 0) - (peak?.tSec ?? 0)).toBeLessThan(1.5 / fps);
    expect((peak?.detectedSec ?? 0) - (peak?.tSec ?? 0)).toBeGreaterThanOrEqual(0);
  });

  it('is within a ball radius with 2 px of noise, and never reports twice', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const peaks = runFlight(2, seed);
      expect(peaks).toHaveLength(1);
      const apex = flight(0.42);
      const [peak] = peaks;
      expect(Math.hypot((peak?.xPx ?? 0) - apex.xPx, (peak?.yPx ?? 0) - apex.yPx)).toBeLessThan(10);
    }
  });

  it('handles a short throw (apex 0.25 s after the throw) and a leftward one', () => {
    for (const opts of [{ apexAtSec: 0.25 }, { vxPxPerS: -400 }]) {
      const peaks = runFlight(0, 1, opts);
      expect(peaks).toHaveLength(1);
      expect(peaks[0]?.tSec).toBeCloseTo(opts.apexAtSec ?? 0.42, 6);
    }
  });

  it('does not report a ball that is only falling', () => {
    const detector = new PeakDetector();
    const trail: TrailPoint[] = [];
    const peaks: Peak[] = [];
    for (let i = 0; i < 40; i++) {
      const t = 0.6 + i / fps; // already past the apex when the track starts
      trail.push({ tSec: t, ...flight(t), ...(i === 0 ? { gap: true } : {}) });
      peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
    }
    expect(peaks).toHaveLength(0);
  });

  it('does not report a ball at rest, a dormant or unconfirmed track, or a bad fit', () => {
    const still: TrailPoint[] = Array.from({ length: 40 }, (_, i) => ({
      tSec: i / fps,
      xPx: 300,
      yPx: 500,
    }));
    const detector = new PeakDetector();
    const flightTrail: TrailPoint[] = Array.from({ length: 40 }, (_, i) => ({
      tSec: i / fps,
      ...flight(i / fps),
    }));
    for (let i = 8; i < 40; i++) {
      const t = i / fps;
      const upTo = (trail: TrailPoint[]): TrailPoint[] => trail.slice(0, i + 1);
      expect(detector.update(t, [track(1, upTo(still))], gPxPerS2)).toEqual([]);
      expect(detector.update(t, [track(2, upTo(flightTrail), 'dormant')], gPxPerS2)).toEqual([]);
      expect(detector.update(t, [track(2, upTo(flightTrail), 'tentative')], gPxPerS2)).toEqual([]);
      expect(detector.update(t, [track(0, upTo(flightTrail))], gPxPerS2)).toEqual([]);
    }
  });

  it('a restart gap limits the fit to the points after it', () => {
    // A perfect flight whose filter "restarted" (gap) at frame 15. The apex is at frame 25.2 and
    // is reported at frame 26, so only frames 15–26 (12 points) may be used; a 0.4 s window would
    // otherwise reach back to frame 2 and use 24.
    const detector = new PeakDetector();
    const peaks: Peak[] = [];
    const trail: TrailPoint[] = [];
    for (let i = 0; i < 40; i++) {
      const t = i / fps;
      trail.push({ tSec: t, ...flight(t), ...(i === 0 || i === 15 ? { gap: true } : {}) });
      peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
    }
    expect(peaks).toHaveLength(1);
    expect(peaks[0]?.tSec).toBeCloseTo(0.42, 6);
    expect(peaks[0]?.samples).toBeLessThanOrEqual(12);
    // Without the gap the longest window is used.
    expect(runFlight(0, 1)[0]?.samples).toBeGreaterThan(12);
  });

  it('reports a second peak for a second throw of the same track', () => {
    const detector = new PeakDetector();
    const peaks: Peak[] = [];
    for (let throwNo = 0; throwNo < 3; throwNo++) {
      const trail: TrailPoint[] = [];
      for (let i = 0; i < 50; i++) {
        const t = throwNo * 1 + i / fps;
        const p = flight(i / fps);
        trail.push({ tSec: t, xPx: p.xPx, yPx: p.yPx, ...(i === 0 ? { gap: true } : {}) });
        peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
      }
    }
    expect(peaks).toHaveLength(3);
    expect(peaks.map((p) => p.tSec)).toEqual([
      expect.closeTo(0.42, 5),
      expect.closeTo(1.42, 5),
      expect.closeTo(2.42, 5),
    ]);
  });

  /** The rising half of a flight up to frame `upTo`, then updates for frames `upTo + 1`…`to`. */
  function risingThenApex(
    detector: PeakDetector,
    midway: (detector: PeakDetector) => void,
  ): Peak[] {
    const peaks: Peak[] = [];
    const trail: TrailPoint[] = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / fps;
      trail.push({ tSec: t, ...flight(t), ...(i === 0 ? { gap: true } : {}) });
      if (i === 24) midway(detector); // armed by now (the apex is at frame 25.2)
      peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
    }
    return peaks;
  }

  it('reset forgets that a track was rising: its apex is then not reported', () => {
    expect(risingThenApex(new PeakDetector(), () => undefined)).toHaveLength(1);
    expect(
      risingThenApex(new PeakDetector(), (d) => {
        d.reset();
      }),
    ).toHaveLength(0);
  });

  it('time going backwards (an unannounced seek) resets it', () => {
    const peaks = risingThenApex(new PeakDetector(), (d) => {
      // The clock jumps back while the track is still there (no fit yet, so its state would stay).
      d.update(0, [track(1, [{ tSec: 0, xPx: 0, yPx: 0 }])], gPxPerS2);
    });
    // The rising state from before the jump is gone, so the apex that follows is not reported.
    expect(peaks).toHaveLength(0);
  });

  it('the same frame time twice reports a peak once', () => {
    const detector = new PeakDetector();
    const trail: TrailPoint[] = [];
    const peaks: Peak[] = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / fps;
      trail.push({ tSec: t, ...flight(t), ...(i === 0 ? { gap: true } : {}) });
      peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
      peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
    }
    expect(peaks).toHaveLength(1);
  });

  it('a coasting track whose trail has stopped is not fitted', () => {
    const detector = new PeakDetector();
    const trail: TrailPoint[] = [];
    const peaks: Peak[] = [];
    // The trail stops at frame 20 (the tracker has not seen the ball for a while); the frames
    // keep coming. Its old points would put the apex at 0.42 s and report it at 0.5 s.
    for (let i = 0; i <= 20; i++) {
      trail.push({ tSec: i / fps, ...flight(i / fps), ...(i === 0 ? { gap: true } : {}) });
      peaks.push(...detector.update(i / fps, [track(1, [...trail])], gPxPerS2));
    }
    for (let i = 21; i <= 40; i++)
      peaks.push(...detector.update(i / fps, [track(1, [...trail])], gPxPerS2));
    expect(peaks).toHaveLength(0);
  });

  it('drops an apex that is too old by the time it would be reported', () => {
    const report = (opts: { maxStaleSec?: number }): number => {
      const detector = new PeakDetector(opts);
      const trail: TrailPoint[] = [];
      let count = 0;
      for (let i = 0; i <= 43; i++) {
        const t = i / fps;
        trail.push({ tSec: t, ...flight(t), ...(i === 0 ? { gap: true } : {}) });
        if (i <= 20 || i === 43)
          count += detector.update(t, [track(1, [...trail])], gPxPerS2).length;
      }
      return count; // frames 21–42 were never seen: the first look past the apex is 0.3 s late
    };
    expect(report({})).toBe(0);
    expect(report({ maxStaleSec: 1 })).toBe(1);
  });

  it('a track reports at most one peak per minPeakGapSec', () => {
    const run = (opts: { minPeakGapSec?: number }): number => {
      const detector = new PeakDetector(opts);
      const peaks: Peak[] = [];
      const trail: TrailPoint[] = [];
      // First throw: apex at 0.42 s. Second throw leaves at 0.6 s with its apex 0.2 s later (0.8 s):
      // two apexes 0.38 s apart on one track.
      for (let i = 0; i < 60; i++) {
        const t = i / fps;
        const second = t >= 0.6;
        const p = second ? flight(t - 0.6, { apexAtSec: 0.2, y0: 600 }) : flight(t);
        trail.push({
          tSec: t,
          ...p,
          ...(i === 0 || Math.abs(t - 0.6) < 1e-9 ? { gap: true } : {}),
        });
        peaks.push(...detector.update(t, [track(1, [...trail])], gPxPerS2));
      }
      return peaks.length;
    };
    expect(run({})).toBe(2);
    expect(run({ minPeakGapSec: 0.5 })).toBe(1);
  });

  it('accepts a noisier trail for a bigger ball: the residual limit scales with its size', () => {
    // 6 px of noise per axis is about 8.5 px RMS: more than the 4 px floor, under 0.18 × a 90 px ball.
    const report = (sizePx: number, opts: { maxRmsBallFrac?: number } = {}): number => {
      let total = 0;
      for (const seed of [1, 2, 3, 4, 5]) {
        const rand = seededRandom(seed);
        const gauss = (): number =>
          Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
        const detector = new PeakDetector(opts);
        const trail: TrailPoint[] = [];
        for (let i = 0; i < 40; i++) {
          const t = i / fps;
          const p = flight(t);
          trail.push({
            tSec: t,
            xPx: p.xPx + 6 * gauss(),
            yPx: p.yPx + 6 * gauss(),
            ...(i === 0 ? { gap: true } : {}),
          });
          total += detector.update(t, [track(1, [...trail], 'active', sizePx)], gPxPerS2).length;
        }
      }
      return total;
    };
    expect(report(0)).toBeLessThan(2); // a ball of unknown size: the floor only, so noise is refused
    expect(report(90)).toBeGreaterThanOrEqual(4); // a big ball: most of the five flights are found
    expect(report(90, { maxRmsBallFrac: 0 })).toBe(report(0)); // the fraction is what lets them in
    expect(report(Number.NaN)).toBe(report(0)); // an unusable size falls back to the floor
  });

  it('validates its options', () => {
    expect(() => new PeakDetector({ maxRmsBallFrac: -0.1 })).toThrow(RangeError);
    expect(() => new PeakDetector({ maxRmsBallFrac: Number.NaN })).toThrow(RangeError);
    expect(() => new PeakDetector({ maxRmsBallFrac: 0 })).not.toThrow(); // scaling off
    expect(() => new PeakDetector({ windowsSec: [] })).toThrow(RangeError);
    expect(() => new PeakDetector({ windowsSec: [0.3, -1] })).toThrow(RangeError);
    expect(() => new PeakDetector({ maxRmsPx: 0 })).toThrow(RangeError);
    expect(() => new PeakDetector({ minSamples: Number.NaN })).toThrow(RangeError);
    expect(() => new PeakDetector({ maxTrailAgeSec: 0 })).toThrow(RangeError);
    expect(() => new PeakDetector({ minPeakGapSec: -1 })).toThrow(RangeError);
    expect(() => new PeakDetector().update(Number.NaN, [], gPxPerS2)).toThrow(RangeError);
    expect(peakOptionsForFrame(1080).maxRmsPx).toBeCloseTo(6);
    expect(() => peakOptionsForFrame(0)).toThrow(RangeError);
  });
});

describe('PeakDetector: through the tracker on a synthetic 3-ball cascade', () => {
  /** Runs a cascade through TrackManager + PeakDetector; returns the detected and the exact peaks. */
  function run(opts: {
    noiseSigmaPx: number;
    dropProb: number;
    seed: number;
    durationSec?: number;
  }) {
    const cascade = generateCascade({ durationSec: opts.durationSec ?? 30, fps });
    const dets = observe(cascade.frames, {
      noiseSigmaPx: opts.noiseSigmaPx,
      dropProb: opts.dropProb,
      seed: opts.seed,
    });
    const mgr = new TrackManager();
    const detector = new PeakDetector();
    const found: Peak[] = [];
    cascade.frames.forEach((frame, i) => {
      mgr.advance(frame.tSec);
      mgr.ingest(frame.tSec, dets[i] ?? []);
      found.push(...detector.update(frame.tSec, mgr.tracks, mgr.gravityPxPerS2));
    });
    // Skip the first seconds (births, gravity settling) and the last (no time to detect).
    const exact = cascade.peaks.filter((p) => p.tSec > 2 && p.tSec < (opts.durationSec ?? 30) - 1);
    return { found, exact };
  }

  /** Detected peaks within `windowSec` of an exact one, nearest first. */
  function nearby(found: Peak[], exact: { tSec: number }, windowSec = 0.15): Peak[] {
    return found
      .filter((p) => Math.abs(p.tSec - exact.tSec) <= windowSec)
      .sort((a, b) => Math.abs(a.tSec - exact.tSec) - Math.abs(b.tSec - exact.tSec));
  }

  it('noiseless: every throw has one peak within 0.5 px and no double peaks', () => {
    const { found, exact } = run({ noiseSigmaPx: 0, dropProb: 0, seed: 1 });
    expect(exact.length).toBeGreaterThan(60);
    let worstPx = 0;
    let missing = 0;
    for (const e of exact) {
      const near = nearby(found, e);
      expect(near.length).toBeLessThanOrEqual(1);
      const p = near[0];
      if (p === undefined) {
        missing++;
        continue;
      }
      worstPx = Math.max(worstPx, Math.hypot(p.xPx - e.xPx, p.yPx - e.yPx));
    }
    expect(missing / exact.length).toBeLessThan(0.05);
    expect(worstPx).toBeLessThan(0.5);
  });

  it('noisy (2 px) with 30% dropped detections: within a ball radius, no double peaks', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { found, exact } = run({ noiseSigmaPx: 2, dropProb: 0.3, seed });
      let missing = 0;
      const errors: number[] = [];
      for (const e of exact) {
        const near = nearby(found, e);
        expect(near.length).toBeLessThanOrEqual(1);
        const p = near[0];
        if (p === undefined) missing++;
        else errors.push(Math.hypot(p.xPx - e.xPx, p.yPx - e.yPx));
      }
      expect(missing / exact.length).toBeLessThan(0.1);
      expect(Math.max(...errors)).toBeLessThan(10);
      // Nothing reported that is not near a real apex.
      const stray = found.filter(
        (p) => p.tSec > 2 && p.tSec < 29 && !exact.some((e) => Math.abs(p.tSec - e.tSec) <= 0.15),
      );
      expect(stray.length).toBeLessThanOrEqual(2);
    }
  });

  it('reports each peak about a frame after the apex, so feedback can stay under 100 ms', () => {
    const { found, exact } = run({ noiseSigmaPx: 2, dropProb: 0.3, seed: 2 });
    const lags = exact
      .map((e) => nearby(found, e)[0])
      .filter((p): p is Peak => p !== undefined)
      .map((p) => p.detectedSec - p.tSec)
      .sort((a, b) => a - b);
    const p95 = lags[Math.floor(0.95 * (lags.length - 1))] ?? Infinity;
    expect(p95).toBeLessThan(0.1);
  });
});
