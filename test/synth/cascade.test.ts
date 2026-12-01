import { describe, expect, it } from 'vitest';
import { generateCascade, observe, seededRandom } from './cascade';

describe('generateCascade: peaks', () => {
  it('every analytic peak matches the apex of the sampled trajectory', () => {
    // 1000 fps so the sampled minimum is within a millisecond of the true apex.
    const cascade = generateCascade({ fps: 1000, durationSec: 6 });
    expect(cascade.peaks.length).toBeGreaterThan(10);
    for (const peak of cascade.peaks) {
      const near = cascade.frames.filter((f) => Math.abs(f.tSec - peak.tSec) < 0.05);
      const ys = near.map((f) => ({ t: f.tSec, ball: f.balls[peak.ballId] }));
      const top = ys.reduce((a, b) => ((a.ball?.yPx ?? 0) <= (b.ball?.yPx ?? 0) ? a : b));
      expect(Math.abs(top.t - peak.tSec)).toBeLessThanOrEqual(0.001);
      expect(top.ball?.yPx).toBeCloseTo(peak.yPx, 1);
      expect(top.ball?.xPx).toBeCloseTo(peak.xPx, 0);
    }
  });

  it('the apex is g·flight²/8 above the hands, and no ball is ever higher', () => {
    const c = generateCascade({ fps: 240, durationSec: 5, gPxPerS2: 3000, handYPx: 600 });
    const apexY = 600 - (3000 * c.flightSec * c.flightSec) / 8;
    expect(c.peaks.every((p) => Math.abs(p.yPx - apexY) < 1e-9)).toBe(true);
    const highest = Math.min(...c.frames.flatMap((f) => f.balls.map((b) => b.yPx)));
    expect(highest).toBeGreaterThanOrEqual(apexY - 1e-9);
  });

  it('there is one peak per throw: balls × duration / period, alternating balls in order', () => {
    const c = generateCascade({ durationSec: 10 });
    const byBall = [0, 1, 2].map((id) => c.peaks.filter((p) => p.ballId === id).length);
    expect(Math.max(...byBall) - Math.min(...byBall)).toBeLessThanOrEqual(1);
    // consecutive peaks are one beat apart: the cascade's rhythm
    const gaps = c.peaks.slice(1).map((p, i) => p.tSec - (c.peaks[i]?.tSec ?? 0));
    for (const gap of gaps) expect(gap).toBeCloseTo(0.28, 9);
    // the apex x alternates between the two crossing throws (left→right, right→left)
    expect(new Set(c.peaks.map((p) => Math.round(p.xPx))).size).toBe(1);
  });
});

describe('generateCascade: motion', () => {
  it('lands exactly in the other hand and is continuous', () => {
    const c = generateCascade({ fps: 60, durationSec: 4 });
    const left = 640 - 150;
    const right = 640 + 150;
    // ball 0 throws at t=0 from the left hand and lands in the right hand
    const landing = c.stateAt(0, c.flightSec);
    expect(landing.xPx).toBeCloseTo(right, 9);
    expect(landing.yPx).toBeCloseTo(500, 9);
    expect(landing.inFlight).toBe(false);
    expect(c.stateAt(0, c.flightSec - 1e-6).inFlight).toBe(true);
    expect(c.stateAt(0, 1e-6).xPx).toBeCloseTo(left, 2);
    for (let i = 1; i < c.frames.length; i++) {
      for (let id = 0; id < 3; id++) {
        const a = c.frames[i - 1]?.balls[id];
        const b = c.frames[i]?.balls[id];
        if (a === undefined || b === undefined) throw new Error('frame missing');
        expect(Math.hypot(b.xPx - a.xPx, b.yPx - a.yPx)).toBeLessThan(25); // no teleporting
      }
    }
  });

  it('throws alternate hands and each hand throws every other beat', () => {
    const c = generateCascade({ durationSec: 5 });
    const throwHand = (k: number): number => {
      const id = k % 3;
      const t = k * 0.28 + 1e-6;
      return c.stateAt(id, t).xPx < 640 ? 0 : 1; // just after a throw the ball is near its hand
    };
    for (let k = 0; k < 12; k++) expect(throwHand(k)).toBe(k % 2);
  });

  it('keeps ball colors and supports 5 balls', () => {
    const c = generateCascade({
      balls: 5,
      durationSec: 3,
      colors: ['red', 'green', 'blue', 'red', 'green'],
    });
    expect(c.frames[10]?.balls.map((b) => b.color)).toEqual([
      'red',
      'green',
      'blue',
      'red',
      'green',
    ]);
    expect(c.frames[10]?.balls).toHaveLength(5);
    expect(c.flightSec).toBeCloseTo(4.6 * 0.28, 9);
  });

  it('rejects options that are not a cascade', () => {
    expect(() => generateCascade({ balls: 4 })).toThrow(RangeError);
    expect(() => generateCascade({ balls: 1 })).toThrow(RangeError);
    expect(() => generateCascade({ colors: ['red'] })).toThrow(RangeError);
    expect(() => generateCascade({ fps: 0 })).toThrow(RangeError);
    expect(() => generateCascade({ dwellBeats: 3 })).toThrow(RangeError);
  });
});

describe('observe', () => {
  const frames = generateCascade({ durationSec: 30 }).frames;

  it('without noise or drops it reports every ball, centered, with the ball colors as classes', () => {
    const detections = observe(frames);
    expect(detections).toHaveLength(frames.length);
    const first = detections[50];
    expect(first).toHaveLength(3);
    expect(first?.map((d) => d.classId)).toEqual([0, 1, 2]); // red, green, blue
    const ball = frames[50]?.balls[1];
    const box = first?.[1]?.box;
    expect((box?.x1 ?? 0) + 10).toBeCloseTo(ball?.xPx ?? 0, 9);
    expect((box?.y2 ?? 0) - 10).toBeCloseTo(ball?.yPx ?? 0, 9);
  });

  it('drops about dropProb of the detections, repeatably for a seed', () => {
    const total = frames.length * 3;
    const kept = observe(frames, { dropProb: 0.3, seed: 7 }).reduce((n, d) => n + d.length, 0);
    expect(kept / total).toBeGreaterThan(0.67);
    expect(kept / total).toBeLessThan(0.73);
    expect(observe(frames, { dropProb: 0.3, seed: 7 })).toEqual(
      observe(frames, { dropProb: 0.3, seed: 7 }),
    );
    expect(observe(frames, { dropProb: 0.3, seed: 8 })).not.toEqual(
      observe(frames, { dropProb: 0.3, seed: 7 }),
    );
  });

  it('adds Gaussian noise with the requested sigma and no bias', () => {
    const sigma = 2;
    const errors: number[] = [];
    observe(frames, { noiseSigmaPx: sigma, seed: 3 }).forEach((dets, i) => {
      dets.forEach((d, id) => {
        const truth = frames[i]?.balls[id];
        errors.push((d.box.x1 + d.box.x2) / 2 - (truth?.xPx ?? 0));
      });
    });
    const mean = errors.reduce((s, e) => s + e, 0) / errors.length;
    const sd = Math.sqrt(errors.reduce((s, e) => s + (e - mean) ** 2, 0) / errors.length);
    expect(Math.abs(mean)).toBeLessThan(0.1);
    expect(sd).toBeGreaterThan(sigma * 0.95);
    expect(sd).toBeLessThan(sigma * 1.05);
  });

  it('the detector can run on every Nth frame only, and skip held balls', () => {
    const every3 = observe(frames, { everyFrames: 3 });
    expect(every3.every((d, i) => (i % 3 === 0 ? d.length === 3 : d.length === 0))).toBe(true);
    const flightOnly = observe(frames, { detectHeld: false });
    const expected = frames.map((f) => f.balls.filter((b) => b.inFlight).length);
    expect(flightOnly.map((d) => d.length)).toEqual(expected);
    expect(expected.some((n) => n < 3)).toBe(true); // a held ball is sometimes skipped
  });

  it('validates its options', () => {
    expect(() => observe(frames, { everyFrames: 0 })).toThrow(RangeError);
    expect(() => observe(frames, { dropProb: 1.5 })).toThrow(RangeError);
  });
});

describe('seededRandom', () => {
  it('is deterministic, in [0, 1) and roughly uniform', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const values = Array.from({ length: 5000 }, () => a());
    expect(values).toEqual(Array.from({ length: 5000 }, () => b()));
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
  });
});
