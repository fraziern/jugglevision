import { describe, expect, it } from 'vitest';
import { generateCascade, seededRandom } from '../../test/synth/cascade';
import { GravityKalman } from './gravityKalman';

const gPxPerS2 = 2400;
const radiusPx = 10;

function gaussian(rand: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

/** Contiguous in-flight runs of one ball: [startIndex, endIndex] inclusive. */
function flightRuns(flags: boolean[]): [number, number][] {
  const runs: [number, number][] = [];
  let start = -1;
  flags.forEach((f, i) => {
    if (f && start < 0) start = i;
    if ((!f || i === flags.length - 1) && start >= 0) {
      runs.push([start, f ? i : i - 1]);
      start = -1;
    }
  });
  return runs;
}

describe('GravityKalman: noisy synthetic cascade', () => {
  const sigma = 2;
  const fps = 60;
  const cascade = generateCascade({ fps, durationSec: 60, gPxPerS2 });
  const dt = 1 / fps;
  const rand = seededRandom(11);

  let sumSq = 0;
  let sumSqRaw = 0;
  let n = 0;
  let worstAhead = 0;
  for (let id = 0; id < 3; id++) {
    const flags = cascade.frames.map((f) => f.balls[id]?.inFlight ?? false);
    for (const [a, b] of flightRuns(flags)) {
      const kf = new GravityKalman({ gPxPerS2, measurementSigmaPx: sigma });
      for (let i = a; i <= b; i++) {
        const truth = cascade.frames[i]?.balls[id];
        if (truth === undefined) throw new Error('frame missing');
        const mx = truth.xPx + sigma * gaussian(rand);
        const my = truth.yPx + sigma * gaussian(rand);
        if (i === a) {
          kf.init(mx, my);
        } else {
          kf.predict(dt);
          kf.update(mx, my);
        }
        if (i - a >= 5) {
          const s = kf.state;
          sumSq += (s.xPx - truth.xPx) ** 2 + (s.yPx - truth.yPx) ** 2;
          sumSqRaw += (mx - truth.xPx) ** 2 + (my - truth.yPx) ** 2;
          n += 2;
          const ahead = cascade.frames[i + 3]?.balls[id];
          if (i + 3 <= b && ahead !== undefined) {
            const p = kf.predictAt(3 * dt);
            worstAhead = Math.max(worstAhead, Math.hypot(p.xPx - ahead.xPx, p.yPx - ahead.yPx));
          }
        }
      }
    }
  }

  it('position RMSE is below the measurement noise', () => {
    expect(n).toBeGreaterThan(1000);
    const rmse = Math.sqrt(sumSq / n);
    expect(Math.sqrt(sumSqRaw / n)).toBeGreaterThan(sigma * 0.95);
    expect(rmse).toBeLessThan(sigma * 0.75);
  });

  it('the position 3 frames ahead is within one ball radius', () => {
    expect(worstAhead).toBeLessThan(radiusPx);
  });
});

describe('GravityKalman: mechanics', () => {
  it('free flight without noise follows the exact parabola, for variable dt', () => {
    const kf = new GravityKalman({ gPxPerS2 });
    kf.init(100, 500, 200, -900);
    let t = 0;
    for (const dt of [0.016, 0.02, 0.033, 0.005, 0.1]) {
      kf.predict(dt);
      t += dt;
    }
    const s = kf.state;
    expect(s.xPx).toBeCloseTo(100 + 200 * t, 9);
    expect(s.yPx).toBeCloseTo(500 - 900 * t + 0.5 * gPxPerS2 * t * t, 9);
    expect(s.vyPxPerS).toBeCloseTo(-900 + gPxPerS2 * t, 9);
    expect(s.vxPxPerS).toBeCloseTo(200, 9);
  });

  it('predictAt does not change the filter, and the uncertainty grows with predict', () => {
    const kf = new GravityKalman();
    kf.init(0, 0);
    kf.update(1, 1);
    const before = kf.state;
    const sigmaBefore = kf.positionSigmaPx.y;
    kf.predictAt(0.5);
    expect(kf.state).toEqual(before);
    kf.predict(0.1);
    expect(kf.positionSigmaPx.y).toBeGreaterThan(sigmaBefore);
  });

  it('a measurement pulls the estimate toward it and shrinks the uncertainty', () => {
    const kf = new GravityKalman({ measurementSigmaPx: 2 });
    kf.init(0, 0, 0, 0);
    kf.predict(1 / 60);
    const sigmaBefore = kf.positionSigmaPx.x;
    kf.update(10, 0);
    expect(kf.state.xPx).toBeGreaterThan(0);
    expect(kf.state.xPx).toBeLessThan(10);
    expect(kf.positionSigmaPx.x).toBeLessThan(sigmaBefore);
  });

  it('recovers when the gravity is changed with setGravity', () => {
    const kf = new GravityKalman({ gPxPerS2: 0 });
    kf.init(0, 0, 0, 0);
    kf.setGravity(1000);
    kf.predict(1);
    expect(kf.state.yPx).toBeCloseTo(500, 9);
    expect(kf.gravityPxPerS2).toBe(1000);
  });

  it('validates input and requires init', () => {
    expect(() => new GravityKalman({ measurementSigmaPx: 0 })).toThrow(RangeError);
    expect(() => new GravityKalman({ gPxPerS2: -1 })).toThrow(RangeError);
    const kf = new GravityKalman();
    expect(kf.initialized).toBe(false);
    expect(() => {
      kf.predict(0.1);
    }).toThrow(/init/);
    kf.init(0, 0);
    expect(kf.initialized).toBe(true);
    expect(() => {
      kf.predict(-0.1);
    }).toThrow(RangeError);
    expect(() => {
      kf.update(0, 0, 0);
    }).toThrow(RangeError);
  });
});

describe('GravityKalman: robustness', () => {
  it('a known initial velocity is trusted more than an unknown one', () => {
    const known = new GravityKalman();
    known.init(0, 0, 100, 0);
    const unknown = new GravityKalman();
    unknown.init(0, 0);
    known.predict(0.1);
    unknown.predict(0.1);
    expect(known.positionSigmaPx.x).toBeLessThan(unknown.positionSigmaPx.x);
  });

  it('a larger sigmaPx moves the estimate less', () => {
    const make = (sigma: number): number => {
      const kf = new GravityKalman();
      kf.init(0, 0, 0, 0);
      kf.predict(1 / 60);
      kf.update(10, 0, sigma);
      return kf.state.xPx;
    };
    expect(make(10)).toBeLessThan(make(1));
  });

  it('rejects non-finite coordinates', () => {
    const kf = new GravityKalman();
    expect(() => {
      kf.init(NaN, 0);
    }).toThrow(RangeError);
    kf.init(0, 0);
    expect(() => {
      kf.update(0, Infinity);
    }).toThrow(RangeError);
  });

  it('converges after a catch/throw velocity jump, even with a wrong gravity', () => {
    for (const g of [2400, 1800]) {
      const kf = new GravityKalman({ gPxPerS2: g, measurementSigmaPx: 2, accelSigmaPxPerS2: 400 });
      const dt = 1 / 60;
      kf.init(0, 500, 0, 0);
      // true motion: still for 20 frames, then a throw straight up at 1000 px/s under 2400
      let y = 500;
      let vy = 0;
      let lastErr = Infinity;
      for (let i = 0; i < 60; i++) {
        if (i === 20) vy = -1000;
        y += vy * dt + 0.5 * 2400 * dt * dt;
        vy += 2400 * dt;
        kf.predict(dt);
        kf.update(0, y);
        lastErr = Math.abs(kf.state.yPx - y);
      }
      expect(lastErr).toBeLessThan(3);
    }
  });
});

describe('GravityKalman: meanAt and updateDelayed', () => {
  it('meanAt looks back and forward along the parabola without changing the filter', () => {
    const kf = new GravityKalman({ gPxPerS2 });
    kf.init(100, 500, 200, -900);
    const before = kf.state;
    const back = kf.meanAt(-0.1);
    expect(back.xPx).toBeCloseTo(100 - 20, 9);
    expect(back.yPx).toBeCloseTo(500 + 90 + 0.5 * gPxPerS2 * 0.01, 9);
    expect(kf.meanAt(0.1).yPx).toBeCloseTo(500 - 90 + 0.5 * gPxPerS2 * 0.01, 9);
    expect(kf.meanAt(0.1, false).yPx).toBeCloseTo(500 - 90, 9);
    expect(kf.state).toEqual(before);
  });

  it('a delayed measurement of the true past position leaves a correct filter unchanged', () => {
    const kf = new GravityKalman({ gPxPerS2 });
    kf.init(100, 500, 200, -900);
    kf.predict(0.1);
    const now = kf.state;
    const past = kf.meanAt(-0.05);
    kf.updateDelayed(past.xPx, past.yPx, 0.05);
    expect(kf.state.xPx).toBeCloseTo(now.xPx, 6);
    expect(kf.state.yPx).toBeCloseTo(now.yPx, 6);
  });

  it('a delayed measurement pulls the estimate in the right direction', () => {
    const kf = new GravityKalman({ gPxPerS2 });
    kf.init(0, 0, 0, 0);
    kf.predict(0.1);
    const past = kf.meanAt(-0.05);
    kf.updateDelayed(past.xPx + 10, past.yPx, 0.05);
    expect(kf.state.xPx).toBeGreaterThan(0);
    expect(() => {
      kf.updateDelayed(0, 0, -1);
    }).toThrow(RangeError);
  });
});

describe('GravityKalman: snapshot and velocity sigma', () => {
  it('restore goes back exactly to a snapshot, covariance included', () => {
    const kf = new GravityKalman({ gPxPerS2 });
    kf.init(100, 500, 200, -900);
    kf.predict(0.02);
    kf.update(104, 480);
    const snap = kf.snapshot();
    const state = kf.state;
    const sigma = kf.positionSigmaPx;
    kf.predict(0.1);
    kf.update(0, 0);
    kf.restore(snap);
    expect(kf.state).toEqual(state);
    expect(kf.positionSigmaPx).toEqual(sigma);
  });

  it('a larger initial velocity sigma means more position uncertainty after a step', () => {
    const tight = new GravityKalman();
    tight.init(0, 0, 100, 0, 20);
    tight.predict(0.1);
    const loose = new GravityKalman();
    loose.init(0, 0, 100, 0, 600);
    loose.predict(0.1);
    expect(loose.positionSigmaPx.x).toBeGreaterThan(tight.positionSigmaPx.x);
  });
});
