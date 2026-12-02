import { describe, expect, it } from 'vitest';
import type { Peak } from '../track/peakDetector';
import { evaluatePeak } from './hits';
import type { TargetPair } from './targets';

/** Center line at x = 300; circles of radius 40 centered at y = 100. */
const targets: TargetPair = {
  left: { xPx: 140, yPx: 100, radiusPx: 40 },
  right: { xPx: 460, yPx: 100, radiusPx: 40 },
};

const peak = (xPx: number, yPx: number): Peak => ({
  trackId: 2,
  classId: 1,
  tSec: 3.2,
  xPx,
  yPx,
  detectedSec: 3.21,
  rmsPx: 0.5,
  samples: 20,
});

describe('evaluatePeak', () => {
  it('scores 100 at the center of the right target, with a zero offset', () => {
    const r = evaluatePeak(peak(460, 100), targets);
    expect(r).toMatchObject({ side: 'right', hit: true, score: 100, dxPx: 0, dyPx: 0, distPx: 0 });
  });

  it('scores 100 at the center of the left target', () => {
    expect(evaluatePeak(peak(140, 100), targets)).toMatchObject({
      side: 'left',
      hit: true,
      score: 100,
    });
  });

  it('falls off linearly: half a radius out is 50', () => {
    expect(evaluatePeak(peak(480, 100), targets)?.score).toBe(50);
    expect(evaluatePeak(peak(460, 110), targets)?.score).toBe(75);
  });

  it('scores about 0 just inside the edge, and a boundary hit scores 0', () => {
    const near = evaluatePeak(peak(499.5, 100), targets); // 39.5 of 40 px out
    expect(near).toMatchObject({ hit: true, score: 1 });
    const onEdge = evaluatePeak(peak(500, 100), targets);
    expect(onEdge).toMatchObject({ hit: true, score: 0, distPx: 40 });
  });

  it('is a miss, scoring 0, just outside the edge', () => {
    expect(evaluatePeak(peak(500.5, 100), targets)).toMatchObject({
      side: 'right',
      hit: false,
      score: 0,
    });
  });

  it('records the signed offset from the target center, for either side', () => {
    const r = evaluatePeak(peak(470, 90), targets);
    expect(r).toMatchObject({ dxPx: 10, dyPx: -10 });
    const l = evaluatePeak(peak(130, 112), targets);
    expect(l).toMatchObject({ side: 'left', dxPx: -10, dyPx: 12 });
  });

  it('attributes by the center line, so the wrong-side case is a miss for the side it is on', () => {
    // Just left of the center line but 159 px from the left circle's center: a miss for the left
    // target, scored against the left circle only.
    const r = evaluatePeak(peak(299, 100), targets);
    expect(r).toMatchObject({ side: 'left', hit: false, score: 0, dxPx: 159 });
    // Large circles that overlap across the line (centers 30 px either side, radius 60): a peak
    // inside both is attributed by the line, and scored against that side's circle only.
    const overlap: TargetPair = {
      left: { xPx: 270, yPx: 100, radiusPx: 60 },
      right: { xPx: 330, yPx: 100, radiusPx: 60 },
    };
    expect(evaluatePeak(peak(290, 100), overlap)).toMatchObject({ side: 'left', distPx: 20 });
    expect(evaluatePeak(peak(310, 100), overlap)).toMatchObject({ side: 'right', distPx: 20 });
  });

  it('sends a peak exactly on the center line to the right', () => {
    expect(evaluatePeak(peak(300, 100), targets)?.side).toBe('right');
  });

  it('ignores a peak below the minimum height, and counts one at it', () => {
    // Bottom edge 140; one radius lower is 180.
    expect(evaluatePeak(peak(460, 180.5), targets)).toBeNull();
    expect(evaluatePeak(peak(140, 200), targets)).toBeNull();
    expect(evaluatePeak(peak(460, 180), targets)).toMatchObject({ hit: false, score: 0 });
    expect(evaluatePeak(peak(460, 150), targets)).toMatchObject({ hit: false });
  });

  it('counts a peak above the targets as a miss, not ignored', () => {
    expect(evaluatePeak(peak(460, 20), targets)).toMatchObject({ hit: false, score: 0, dyPx: -80 });
  });

  it('takes the minimum height from the option', () => {
    // belowTargetRadii 0: the bottom edge (140) is the lowest that counts.
    expect(evaluatePeak(peak(460, 141), targets, { belowTargetRadii: 0 })).toBeNull();
    expect(evaluatePeak(peak(460, 140), targets, { belowTargetRadii: 0 })).not.toBeNull();
    // 3 radii: up to 140 + 120 = 260.
    expect(evaluatePeak(peak(460, 260), targets, { belowTargetRadii: 3 })).not.toBeNull();
    expect(evaluatePeak(peak(460, 261), targets, { belowTargetRadii: 3 })).toBeNull();
  });

  it('is mirror symmetric: the mirrored peak gets the same score, the offset in x flips', () => {
    for (const [x, y] of [
      [470, 90],
      [455, 125],
      [520, 100],
      [300 + 5, 60],
    ] as const) {
      const a = evaluatePeak(peak(x, y), targets);
      const b = evaluatePeak(peak(600 - x, y), targets);
      expect(b?.hit).toBe(a?.hit);
      expect(b?.score).toBe(a?.score);
      expect(b?.dyPx).toBeCloseTo(a?.dyPx ?? 0);
      expect(b?.dxPx).toBeCloseTo(-(a?.dxPx ?? 0));
    }
  });

  it('rejects a pair whose sides are swapped, and non-finite target fields', () => {
    const swapped = { left: targets.right, right: targets.left };
    expect(() => evaluatePeak(peak(300, 100), swapped)).toThrow(RangeError);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        evaluatePeak(peak(460, 100), { ...targets, right: { ...targets.right, xPx: bad } }),
      ).toThrow(RangeError);
      expect(() =>
        evaluatePeak(peak(460, 100), { ...targets, left: { ...targets.left, radiusPx: bad } }),
      ).toThrow(RangeError);
    }
  });

  it('sends a peak on the center line to the right at any height', () => {
    expect(evaluatePeak(peak(300, 60), targets)).toMatchObject({ side: 'right', dyPx: -40 });
    expect(evaluatePeak(peak(300, 170), targets)).toMatchObject({ side: 'right', hit: false });
  });

  it('keeps the peak it evaluated', () => {
    const p = peak(460, 100);
    expect(evaluatePeak(p, targets)?.peak).toBe(p);
  });

  it('ignores a peak with a non-finite position, and rejects bad settings', () => {
    expect(() => evaluatePeak(peak(Number.NaN, 100), targets)).toThrow(RangeError);
    expect(() => evaluatePeak(peak(460, Number.POSITIVE_INFINITY), targets)).toThrow(RangeError);
    expect(() => evaluatePeak(peak(460, 100), targets, { belowTargetRadii: -1 })).toThrow(
      RangeError,
    );
    expect(() =>
      evaluatePeak(peak(460, 100), { ...targets, right: { ...targets.right, radiusPx: 0 } }),
    ).toThrow(RangeError);
  });
});
