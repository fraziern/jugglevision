import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../test/synth/cascade';
import { fitGravity, GravityEstimator, type FlightSample } from './gravityEstimate';

/** A flight at 60 fps with Gaussian-ish noise. */
function flight(
  gPxPerS2: number,
  opts: { durationSec?: number; noisePx?: number; seed?: number; fps?: number } = {},
): FlightSample[] {
  const { durationSec = 0.5, noisePx = 0, seed = 1, fps = 60 } = opts;
  const rand = seededRandom(seed);
  const out: FlightSample[] = [];
  for (let i = 0; i <= durationSec * fps; i++) {
    const tSec = 10 + i / fps;
    const tau = i / fps;
    const noise = noisePx * (rand() + rand() + rand() - 1.5) * 2;
    out.push({ tSec, yPx: 500 - 1800 * tau + 0.5 * gPxPerS2 * tau * tau + noise });
  }
  return out;
}

describe('fitGravity', () => {
  it('recovers g exactly from a clean parabola', () => {
    const fit = fitGravity(flight(10_800));
    expect(fit?.gPxPerS2).toBeCloseTo(10_800, 3);
    expect(fit?.rmsPx).toBeLessThan(1e-6);
  });

  it('does not depend on the order of the samples', () => {
    const fit = fitGravity(flight(7000).reverse());
    expect(fit?.gPxPerS2).toBeCloseTo(7000, 3);
  });

  it('is within 10% for one noisy flight (2 px noise, 0.5 s)', () => {
    const fit = fitGravity(flight(10_800, { noisePx: 2 }), { maxRmsPx: 6 });
    expect(Math.abs((fit?.gPxPerS2 ?? 0) / 10_800 - 1)).toBeLessThan(0.1);
  });

  it('refuses a flight with too few samples or too short a span', () => {
    expect(fitGravity(flight(10_800).slice(0, 5))).toBeNull();
    expect(fitGravity(flight(10_800, { durationSec: 0.15 }))).toBeNull();
  });

  it('refuses a ball that is not falling, and a poor fit', () => {
    expect(fitGravity(flight(-5000))).toBeNull();
    // A turn halfway: two different parabolas glued together.
    const glued = [
      ...flight(10_800, { durationSec: 0.25 }),
      ...flight(10_800, { durationSec: 0.25 }),
    ].map((s, i) => ({ tSec: 10 + i / 60, yPx: s.yPx }));
    expect(fitGravity(glued)).toBeNull();
  });

  it('refuses non-finite samples', () => {
    const bad = flight(10_800);
    bad[3] = { tSec: 10.05, yPx: Number.NaN };
    expect(fitGravity(bad)).toBeNull();
  });
});

describe('GravityEstimator', () => {
  it('keeps the starting value until it has enough fits', () => {
    const e = new GravityEstimator(2400, { minFits: 5 });
    for (let i = 0; i < 4; i++) e.add(10_000);
    expect(e.gPxPerS2).toBe(2400);
    e.add(10_000);
    expect(e.gPxPerS2).toBe(10_000);
  });

  it('takes the median: a few wild fits do not move it', () => {
    const e = new GravityEstimator(2400, { minFits: 5 });
    for (const g of [10_000, 10_200, 9800, 10_100, 9900]) e.add(g);
    for (const g of [20_000, 30_000, 4000]) e.add(g);
    expect(Math.abs(e.gPxPerS2 / 10_000 - 1)).toBeLessThan(0.03);
  });

  it('throws out a fit that is far from a settled estimate, but not early on', () => {
    const e = new GravityEstimator(2400, { minFits: 3 });
    expect(e.add(10_000)).toBe(true); // far from the starting guess: fine before a median exists
    e.add(10_000);
    e.add(10_000);
    expect(e.add(50_000)).toBe(false);
    expect(e.add(1000)).toBe(false);
    expect(e.add(Number.NaN)).toBe(false);
    expect(e.add(-3)).toBe(false);
  });

  it('forgets old fits past the window, so it follows a change', () => {
    const e = new GravityEstimator(10_000, { minFits: 3, window: 9, maxRatio: 3 });
    for (let i = 0; i < 9; i++) e.add(10_000);
    for (let i = 0; i < 9; i++) e.add(14_000);
    expect(e.gPxPerS2).toBe(14_000);
    expect(e.fitCount).toBe(9);
  });

  it('recovers when the first fits were wrong', () => {
    const e = new GravityEstimator(10_000, { minFits: 5, reseedAfter: 10 });
    for (let i = 0; i < 5; i++) e.add(3500); // startup noise: a poisoned median
    expect(e.gPxPerS2).toBe(3500);
    for (let i = 0; i < 9; i++) expect(e.add(11_000)).toBe(false); // outvoted at first
    e.add(11_000); // the tenth in a row: the median was the wrong one
    for (let i = 0; i < 6; i++) e.add(11_000);
    expect(e.gPxPerS2).toBe(11_000);
  });

  it('does not believe a fit far from the starting value', () => {
    const e = new GravityEstimator(10_000, { maxStartRatio: 5 });
    expect(e.add(1900)).toBe(false);
    expect(e.add(51_000)).toBe(false);
    expect(e.add(2100)).toBe(true);
  });

  it('goes back to the starting value on reset', () => {
    const e = new GravityEstimator(10_000, { minFits: 3 });
    for (let i = 0; i < 5; i++) e.add(6000);
    expect(e.gPxPerS2).toBe(6000);
    e.reset();
    expect(e.gPxPerS2).toBe(10_000);
    expect(e.fitCount).toBe(0);
  });

  it('validates its arguments', () => {
    expect(() => new GravityEstimator(0)).toThrow(RangeError);
    expect(() => new GravityEstimator(2400, { window: 0 })).toThrow(RangeError);
    expect(() => new GravityEstimator(2400, { maxRatio: 1 })).toThrow(RangeError);
  });
});
