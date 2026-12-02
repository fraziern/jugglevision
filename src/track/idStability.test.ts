import { describe, expect, it } from 'vitest';
import { evaluateIdStability, groupHues, type TrackLogFile } from './idStability';
import type { LogRecord } from './trackLog';

/** Two balls (hues 355 and 120) crossing a 1080 px frame; `idAt(i, ball)` says each frame's IDs. */
function twoBalls(
  frames: number,
  idAt: (i: number, ball: 0 | 1) => number,
  opts: { saturation?: number; second?: boolean } = {},
): TrackLogFile {
  const records: LogRecord[] = [];
  for (let i = 0; i < frames; i++) {
    const t = Math.round((i / 60) * 1000) / 1000;
    const x = [100 + 4 * i, 900 - 4 * i];
    const balls = opts.second === false ? [0] : [0, 1];
    records.push({
      k: 'f',
      t,
      tracks: balls.map((b) => [
        idAt(i, b as 0 | 1),
        x[b] ?? 0,
        500 + 200 * b, // at different heights: the balls never touch
        b === 0 ? 240 : -240,
        0,
        'a',
        0,
      ]),
    });
    records.push({
      k: 'd',
      now: t,
      t,
      boxes: balls.map((b) => [
        (x[b] ?? 0) - 20,
        480 + 200 * b,
        (x[b] ?? 0) + 20,
        520 + 200 * b,
        0.9,
        b === 0 ? 355 : 120,
        opts.saturation ?? 0.9,
      ]),
    });
  }
  return { meta: { clip: 'synthetic', widthPx: 1920, heightPx: 1080, options: {} }, records };
}

describe('groupHues', () => {
  it('splits at gaps and joins across the 0/360 seam', () => {
    const centers = groupHues([350, 355, 5, 10, 118, 122, 125], 20);
    expect(centers).toHaveLength(2);
    const red = centers.find((c) => c > 300 || c < 30) ?? NaN;
    expect(Math.min(red, 360 - red)).toBeLessThan(5);
    expect(centers.some((c) => Math.abs(c - 122) < 5)).toBe(true);
  });

  it('handles one hue and none', () => {
    expect(groupHues([], 20)).toEqual([]);
    expect(groupHues([90], 20)).toEqual([90]);
  });
});

describe('evaluateIdStability', () => {
  it('scores two balls that keep their IDs as fully stable', () => {
    const r = evaluateIdStability(twoBalls(120, (_, b) => b + 1));
    expect(r.stableFraction).toBe(1);
    expect(r.swappedSamples).toBe(0);
    expect(r.groups).toHaveLength(2);
    expect(r.idsIssued).toBe(2);
    expect(r.excessIds).toBe(0);
    expect(r.colorsSeparateBalls).toBe(true);
  });

  it('counts the frames after an ID swap between two colors as errors', () => {
    // From frame 90 of 120 the IDs trade places: ID 1 follows the green ball, ID 2 the red one.
    const r = evaluateIdStability(twoBalls(120, (i, b) => (i < 90 ? b + 1 : 2 - b)));
    expect(r.swappedSamples).toBeGreaterThan(0);
    // The majority of each ID's samples is on its original ball: the last 30 frames are wrong.
    expect(r.stableFraction).toBeCloseTo(0.75, 1);
  });

  it('does not call a reborn ID a swap, but counts it as an excess ID', () => {
    // Red ball: ID 1 for 60 frames, then ID 3 (a rebirth). Green keeps ID 2.
    const r = evaluateIdStability(twoBalls(120, (i, b) => (b === 1 ? 2 : i < 60 ? 1 : 3)));
    expect(r.stableFraction).toBe(1);
    expect(r.idsIssued).toBe(3);
    expect(r.maxActive).toBe(2);
    expect(r.excessIds).toBe(1);
  });

  it('has no score without saturated colors, and says so', () => {
    const r = evaluateIdStability(twoBalls(60, (_, b) => b + 1, { saturation: 0.2 }));
    expect(r.samples).toBe(0);
    expect(Number.isNaN(r.stableFraction)).toBe(true);
  });

  it('ignores tracks that are not in flight', () => {
    const log = twoBalls(60, (_, b) => b + 1);
    for (const r of log.records) {
      if (r.k !== 'f') continue;
      for (const t of r.tracks) {
        t[3] = 0; // at rest
        t[4] = 0;
      }
    }
    expect(evaluateIdStability(log).samples).toBe(0);
  });

  it('warns when one color group has to stand for several balls', () => {
    const log = twoBalls(60, (_, b) => b + 1);
    for (const r of log.records) {
      if (r.k === 'd') for (const b of r.boxes) b[5] = 120; // both green
    }
    const r = evaluateIdStability(log);
    expect(r.groups).toHaveLength(1);
    expect(r.colorsSeparateBalls).toBe(false);
  });

  it('works on an empty log', () => {
    const r = evaluateIdStability({
      meta: { clip: 'x', widthPx: 1, heightPx: 1, options: {} },
      records: [],
    });
    expect(r.frames).toBe(0);
    expect(r.durationSec).toBe(0);
  });
});
