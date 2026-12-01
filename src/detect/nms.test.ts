import { describe, expect, it } from 'vitest';
import { iou, nms } from './nms';
import type { Detection } from './types';

const det = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  score: number,
  classId = 32,
): Detection => ({
  box: { x1, y1, x2, y2 },
  score,
  classId,
});

describe('iou', () => {
  it('is 1 for identical boxes, 0 for disjoint or touching ones', () => {
    const a = { x1: 0, y1: 0, x2: 10, y2: 10 };
    expect(iou(a, a)).toBe(1);
    expect(iou(a, { x1: 20, y1: 0, x2: 30, y2: 10 })).toBe(0);
    expect(iou(a, { x1: 10, y1: 0, x2: 20, y2: 10 })).toBe(0);
  });

  it('computes partial overlap', () => {
    // overlap 5x10 = 50; union 100 + 100 - 50 = 150
    expect(iou({ x1: 0, y1: 0, x2: 10, y2: 10 }, { x1: 5, y1: 0, x2: 15, y2: 10 })).toBeCloseTo(
      1 / 3,
    );
  });
});

describe('nms', () => {
  it('keeps the best of overlapping boxes and separate boxes, sorted by score', () => {
    const kept = nms(
      [
        det(0, 0, 10, 10, 0.7),
        det(1, 1, 11, 11, 0.9), // overlaps the first heavily, higher score
        det(100, 100, 110, 110, 0.5), // separate ball
      ],
      0.5,
    );
    expect(kept.map((d) => d.score)).toEqual([0.9, 0.5]);
  });

  it('keeps boxes whose overlap is at or below the threshold', () => {
    const kept = nms([det(0, 0, 10, 10, 0.9), det(5, 0, 15, 10, 0.8)], 0.5); // IoU 1/3
    expect(kept).toHaveLength(2);
  });

  it('keeps a box whose IoU equals the threshold (suppresses only above it)', () => {
    const exact = nms([det(0, 0, 10, 10, 0.9), det(0, 0, 10, 5, 0.8)], 0.5); // IoU 0.5
    expect(exact).toHaveLength(2);
  });

  it('does not suppress across classes', () => {
    const kept = nms([det(0, 0, 10, 10, 0.9, 0), det(0, 0, 10, 10, 0.8, 32)], 0.5);
    expect(kept.map((d) => d.classId)).toEqual([0, 32]);
  });

  it('caps the output and does not mutate its input', () => {
    const input = [det(0, 0, 1, 1, 0.1), det(5, 5, 6, 6, 0.9), det(9, 9, 10, 10, 0.5)];
    const copy = [...input];
    expect(nms(input, 0.5, 2).map((d) => d.score)).toEqual([0.9, 0.5]);
    expect(input).toEqual(copy);
  });
});

describe('nms across classes', () => {
  it('suppresses an overlapping box of another class only when asked', () => {
    const dets = [det(0, 0, 10, 10, 0.9, 0), det(1, 0, 11, 10, 0.6, 3), det(50, 0, 60, 10, 0.5, 0)];
    expect(nms(dets, 0.5)).toHaveLength(3);
    expect(nms(dets, 0.5, Number.POSITIVE_INFINITY, true).map((d) => d.score)).toEqual([0.9, 0.5]);
  });
});
