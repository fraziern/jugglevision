import { describe, expect, it } from 'vitest';
import { decodeEnd2End, decodeRaw, detectLayout } from './decode';

/**
 * Builds a raw [1, 4+C, N] tensor from per-anchor columns: [cx, cy, w, h, ...C scores].
 * The model stores it row-major by row (feature), so this transposes the columns.
 */
function rawTensor(columns: number[][]): { data: Float32Array; dims: number[] } {
  const rows = columns[0]?.length ?? 0;
  const n = columns.length;
  const data = new Float32Array(rows * n);
  columns.forEach((col, c) => {
    col.forEach((v, r) => {
      data[r * n + c] = v;
    });
  });
  return { data, dims: [1, rows, n] };
}

describe('detectLayout', () => {
  it('recognizes both exported layouts', () => {
    expect(detectLayout([1, 84, 2100])).toBe('raw');
    expect(detectLayout([1, 300, 6])).toBe('end2end');
  });

  it('rejects anything else', () => {
    expect(() => detectLayout([1, 84])).toThrow(RangeError);
    expect(() => detectLayout([2, 84, 2100])).toThrow(RangeError);
    expect(() => detectLayout([1, 3, 2100])).toThrow(RangeError);
  });
});

describe('decodeRaw', () => {
  // 3 classes; anchor 0 = class 2 (0.9), anchor 1 = below threshold, anchor 2 = class 0 (0.6)
  const { data, dims } = rawTensor([
    [50, 60, 10, 20, 0.1, 0.2, 0.9],
    [10, 10, 4, 4, 0.1, 0.1, 0.1],
    [200, 100, 30, 30, 0.6, 0.3, 0.0],
  ]);

  it('converts cx,cy,w,h to corners and picks the best class per anchor', () => {
    expect(decodeRaw(data, dims, { minScore: 0.25 })).toEqual([
      {
        box: { x1: 45, y1: 50, x2: 55, y2: 70 },
        score: expect.closeTo(0.9, 6) as number,
        classId: 2,
      },
      {
        box: { x1: 185, y1: 85, x2: 215, y2: 115 },
        score: expect.closeTo(0.6, 6) as number,
        classId: 0,
      },
    ]);
  });

  it('the class filter drops anchors whose best class is not allowed (Ultralytics)', () => {
    // Anchor 2 is mostly class 0 (0.6) with some class 1 (0.3): it must not become a
    // class-1 detection, like a hand that scores a bit "ball": dropped, not demoted.
    expect(decodeRaw(data, dims, { minScore: 0.15, classIds: new Set([1]) })).toEqual([]);
    const dets = decodeRaw(data, dims, { minScore: 0.15, classIds: new Set([0]) });
    expect(dets.map((d) => d.classId)).toEqual([0]);
  });

  it('keeps a score exactly at minScore', () => {
    const t = rawTensor([[10, 10, 2, 2, 0.5]]);
    expect(decodeRaw(t.data, t.dims, { minScore: 0.5 })).toHaveLength(1);
  });

  it('rejects data that does not match the dims', () => {
    expect(() => decodeRaw(new Float32Array(5), [1, 7, 3], { minScore: 0 })).toThrow(RangeError);
  });
});

describe('decodeEnd2End', () => {
  // prettier-ignore
  const data = new Float32Array([
    10, 20, 30, 40, 0.8, 32, // sports ball
    50, 60, 70, 80, 0.9, 0, // person
    1, 2, 3, 4, 0.01, 32, // padding row (low score)
  ]);
  const dims = [1, 3, 6];

  it('reads x1,y1,x2,y2,score,class rows above the threshold', () => {
    const dets = decodeEnd2End(data, dims, { minScore: 0.25 });
    expect(dets.map((d) => [d.classId, d.box])).toEqual([
      [32, { x1: 10, y1: 20, x2: 30, y2: 40 }],
      [0, { x1: 50, y1: 60, x2: 70, y2: 80 }],
    ]);
  });

  it('applies the class filter', () => {
    const dets = decodeEnd2End(data, dims, { minScore: 0.25, classIds: new Set([32]) });
    expect(dets).toHaveLength(1);
    expect(dets[0]?.classId).toBe(32);
  });
});
