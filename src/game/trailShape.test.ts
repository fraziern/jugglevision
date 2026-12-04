import { describe, expect, it } from 'vitest';
import {
  defaultTrailStyle,
  isTrailStyle,
  resampleByDistance,
  ribbonEdges,
  smoothPath,
  trailPath,
  trailStyles,
  type TrailSample,
} from './trailShape';

/** A ball moving right at 1000 px/s, a sample every 10 ms. */
const line = (n: number, extra: Partial<TrailSample> = {}): TrailSample[] =>
  Array.from({ length: n }, (_, i) => ({ tSec: i * 0.01, xPx: i * 10, yPx: 100, ...extra }));

describe('trail styles', () => {
  it('offers off and five looks, and the default is one of them', () => {
    expect(trailStyles).toEqual([0, 1, 2, 3, 4, 5]);
    expect(isTrailStyle(defaultTrailStyle)).toBe(true);
    expect(isTrailStyle(6)).toBe(false);
    expect(isTrailStyle('2')).toBe(false);
  });
});

describe('trailPath', () => {
  it('keeps only the window and ends the gap behind the ball', () => {
    const path = trailPath(line(100), 0.3, 25); // ball at x = 990
    const first = path[0];
    const last = path[path.length - 1];
    expect(first?.xPx).toBeCloseTo(690, 0); // 0.3 s back
    expect(last?.xPx).toBeCloseTo(965, 5); // 25 px behind the ball
    expect(last?.tSec).toBeCloseTo(0.965, 5);
  });

  it('is empty when the path is shorter than the gap', () => {
    expect(trailPath(line(3), 0.3, 50)).toEqual([]);
    expect(trailPath([], 0.3, 10)).toEqual([]);
  });

  it('starts at the last restart', () => {
    const t = line(20);
    t[10] = { tSec: 0.1, xPx: 100, yPx: 100, gap: true };
    const path = trailPath(t, 1, 0);
    expect(path[0]?.xPx).toBe(100);
    expect(path).toHaveLength(10);
  });

  it('does not cut when the gap is zero', () => {
    expect(trailPath(line(10), 1, 0)).toHaveLength(10);
  });
});

describe('smoothPath', () => {
  it('passes through the original points', () => {
    const pts = [
      { xPx: 0, yPx: 0 },
      { xPx: 10, yPx: 20 },
      { xPx: 30, yPx: 25 },
      { xPx: 60, yPx: 0 },
    ];
    const out = smoothPath(pts, 4);
    expect(out).toHaveLength(3 * 4 + 1);
    expect(out[0]).toEqual({ xPx: 0, yPx: 0 });
    expect(out[4]?.xPx).toBeCloseTo(10);
    expect(out[4]?.yPx).toBeCloseTo(20);
    expect(out[12]).toEqual({ xPx: 60, yPx: 0 });
  });

  it('leaves a very short path alone', () => {
    expect(smoothPath([{ xPx: 1, yPx: 2 }])).toEqual([{ xPx: 1, yPx: 2 }]);
  });
});

describe('ribbonEdges', () => {
  it('tapers from the tail width to the head width, centered on the path', () => {
    const pts = Array.from({ length: 11 }, (_, i) => ({ xPx: i * 10, yPx: 50 }));
    const { left, right } = ribbonEdges(pts, 0, 20);
    expect(left).toHaveLength(11);
    const width = (i: number): number => Math.abs((left[i]?.yPx ?? 0) - (right[i]?.yPx ?? 0));
    expect(width(0)).toBeCloseTo(0);
    expect(width(10)).toBeCloseTo(20);
    expect(width(5)).toBeCloseTo(10); // the ease is symmetric about the middle
    expect(((left[5]?.yPx ?? 0) + (right[5]?.yPx ?? 0)) / 2).toBeCloseTo(50);
  });
});

describe('resampleByDistance', () => {
  it('spaces points evenly along the path, across corners', () => {
    const pts = [
      { xPx: 0, yPx: 0 },
      { xPx: 25, yPx: 0 },
      { xPx: 25, yPx: 30 },
    ];
    const out = resampleByDistance(pts, 10);
    expect(out.map((p) => [Math.round(p.xPx), Math.round(p.yPx)])).toEqual([
      [0, 0],
      [10, 0],
      [20, 0],
      [25, 5],
      [25, 15],
      [25, 25],
    ]);
  });

  it('gives nothing for no points or a bad step', () => {
    expect(resampleByDistance([], 5)).toEqual([]);
    expect(resampleByDistance([{ xPx: 0, yPx: 0 }], 0)).toEqual([]);
  });
});

describe('trailPath edge cases', () => {
  it('starts at a restart inside the window, even when the newest sample is one', () => {
    const t = line(30);
    t[29] = { tSec: 0.29, xPx: 290, yPx: 100, gap: true };
    expect(trailPath(t, 1, 0)).toEqual([]); // a lone sample is no path
    const u = line(30);
    u[20] = { tSec: 0.2, xPx: 200, yPx: 100, gap: true };
    expect(trailPath(u, 1, 0)[0]?.xPx).toBe(200);
  });

  it('copes with repeated samples and with a cut that lands on a sample', () => {
    const t: TrailSample[] = [
      { tSec: 0, xPx: 0, yPx: 0 },
      { tSec: 0.01, xPx: 10, yPx: 0 },
      { tSec: 0.01, xPx: 10, yPx: 0 }, // a repeat
      { tSec: 0.02, xPx: 20, yPx: 0 },
    ];
    const path = trailPath(t, 1, 10); // 10 px back from x = 20 is exactly the sample at 10
    expect(path.at(-1)?.xPx).toBeCloseTo(10);
    expect(path.every((p) => Number.isFinite(p.xPx) && Number.isFinite(p.tSec))).toBe(true);
  });
});

describe('smoothPath and ribbonEdges on tiny paths', () => {
  it('smoothPath keeps two points as they are', () => {
    const two = [
      { xPx: 0, yPx: 0 },
      { xPx: 5, yPx: 5 },
    ];
    expect(smoothPath(two)).toEqual(two);
  });

  it('ribbonEdges handles one point and duplicate points without NaN', () => {
    const one = ribbonEdges([{ xPx: 3, yPx: 4 }], 0, 10);
    expect(one.left).toHaveLength(1);
    const dup = ribbonEdges(
      [
        { xPx: 1, yPx: 1 },
        { xPx: 1, yPx: 1 },
        { xPx: 1, yPx: 1 },
      ],
      2,
      4,
    );
    for (const p of [...dup.left, ...dup.right]) {
      expect(Number.isFinite(p.xPx) && Number.isFinite(p.yPx)).toBe(true);
    }
  });
});
