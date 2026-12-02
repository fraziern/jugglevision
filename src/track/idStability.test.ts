import { describe, expect, it } from 'vitest';
import {
  evaluateIdStability,
  groupHues,
  withLabelsAsDetections,
  type LabelFile,
  type TrackLogFile,
} from './idStability';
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
    expect(r.oneIdFraction).toBe(1);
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
    expect(r.oneIdFraction).toBeCloseTo(0.75, 2); // the red ball's second ID is the odd one out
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

  describe('by the model color class', () => {
    /** The two-ball log with both hues the same (as on G3) and the model's classes added. */
    function sameHueWithClasses(idAt: (i: number, ball: 0 | 1) => number): TrackLogFile {
      const log = twoBalls(120, idAt);
      for (const r of log.records) {
        if (r.k !== 'd') continue;
        for (const b of r.boxes) b[5] = 149; // the hue sampler sees green on both
        r.cls = [0, 1];
      }
      return log;
    }

    it('separates balls the hue cannot, and uses the class', () => {
      const r = evaluateIdStability(sameHueWithClasses((_, b) => b + 1));
      expect(r.identity).toBe('class');
      expect(r.groups.map((g) => g.label)).toEqual(['class 0', 'class 1']);
      expect(r.stableFraction).toBe(1);
      expect(r.colorsSeparateBalls).toBe(true);
    });

    it('sees a swap between balls of the same hue', () => {
      const r = evaluateIdStability(sameHueWithClasses((i, b) => (i < 90 ? b + 1 : 2 - b)));
      expect(r.swappedSamples).toBeGreaterThan(0);
      expect(r.stableFraction).toBeCloseTo(0.75, 1);
    });

    it('ignores the unknown class, and falls back to hue with fewer than two classes', () => {
      const unknown = sameHueWithClasses((_, b) => b + 1);
      for (const r of unknown.records) if (r.k === 'd') r.cls = [3, 3];
      expect(evaluateIdStability(unknown).identity).toBe('hue');
      const one = sameHueWithClasses((_, b) => b + 1);
      for (const r of one.records) if (r.k === 'd') r.cls = [32, 32]; // a COCO sports ball
      expect(evaluateIdStability(one).identity).toBe('hue');
    });
  });

  describe('against labels', () => {
    /** Labels for every 6th frame of the two-ball log: red top ball (class 0), blue lower (2). */
    function labelsFor(frames: number, jitterSec = 0): LabelFile {
      const out: LabelFile['frames'] = [];
      for (let i = 0; i < frames; i += 6) {
        const x = [100 + 4 * i, 900 - 4 * i];
        out.push({
          tSec: i / 60 + jitterSec,
          boxes: [
            { ball: 'red', x1: (x[0] ?? 0) - 20, y1: 480, x2: (x[0] ?? 0) + 20, y2: 520 },
            { ball: 'blue', x1: (x[1] ?? 0) - 20, y1: 680, x2: (x[1] ?? 0) + 20, y2: 720 },
          ],
        });
      }
      return { frames: out };
    }

    it('scores IDs against the label colors, whatever the detector saw', () => {
      const log = twoBalls(120, (_, b) => b + 1);
      for (const r of log.records) if (r.k === 'd') r.boxes = []; // the detector saw nothing
      const r = evaluateIdStability(withLabelsAsDetections(log, labelsFor(120)));
      expect(r.identity).toBe('class');
      expect(r.samples).toBe(40);
      expect(r.stableFraction).toBe(1);
    });

    it('sees an ID swap in the labeled frames', () => {
      const log = twoBalls(120, (i, b) => (i < 60 ? b + 1 : 2 - b));
      const r = evaluateIdStability(withLabelsAsDetections(log, labelsFor(120)));
      expect(r.swappedSamples).toBeGreaterThan(0);
      expect(r.stableFraction).toBeCloseTo(0.5, 1);
    });

    it('snaps a label to the nearest frame, and drops labels outside the log', () => {
      const log = twoBalls(120, (_, b) => b + 1);
      const near = withLabelsAsDetections(log, labelsFor(120, 0.004));
      expect(near.records.filter((r) => r.k === 'd')).toHaveLength(20);
      const far = withLabelsAsDetections(log, labelsFor(120, 0.5));
      expect(far.records.filter((r) => r.k === 'd').length).toBeLessThan(20);
      const outside = withLabelsAsDetections(log, {
        frames: [{ tSec: 99, boxes: [{ ball: 'red', x1: 0, y1: 0, x2: 1, y2: 1 }] }],
      });
      expect(outside.records.filter((r) => r.k === 'd')).toHaveLength(0);
    });

    it('leaves out balls whose label is not a color class', () => {
      const log = twoBalls(60, (_, b) => b + 1);
      const labels: LabelFile = {
        frames: [{ tSec: 0, boxes: [{ ball: 'white', x1: 0, y1: 0, x2: 9, y2: 9 }] }],
      };
      const d = withLabelsAsDetections(log, labels).records.find((r) => r.k === 'd');
      expect(d).toMatchObject({ boxes: [], cls: [] });
    });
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
