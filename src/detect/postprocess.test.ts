import { describe, expect, it } from 'vitest';
import { computeLetterbox } from './letterbox';
import { defaultPostprocess, postprocess } from './postprocess';
import { cocoClass } from './types';

// 1920x1080 at 320: scale 1/6, padY 70. An input box (x, y) maps to (6x, 6(y - 70)).
const lb = computeLetterbox(1920, 1080, 320);
const balls = { ...defaultPostprocess, classIds: new Set<number>([cocoClass.sportsBall]) };

/** Raw [1, 84, N] tensor from columns of [cx, cy, w, h, classId, score]. */
function raw(columns: [number, number, number, number, number, number][]): {
  data: Float32Array;
  dims: number[];
} {
  const n = columns.length;
  const data = new Float32Array(84 * n);
  columns.forEach(([cx, cy, w, h, classId, score], c) => {
    data[c] = cx;
    data[n + c] = cy;
    data[2 * n + c] = w;
    data[3 * n + c] = h;
    data[(4 + classId) * n + c] = score;
  });
  return { data, dims: [1, 84, n] };
}

describe('postprocess', () => {
  it('raw layout: filters to balls, runs NMS and maps to video pixels', () => {
    const { data, dims } = raw([
      [100, 100, 10, 10, cocoClass.sportsBall, 0.8],
      [101, 100, 10, 10, cocoClass.sportsBall, 0.6], // duplicate of the first
      [200, 150, 10, 10, cocoClass.sportsBall, 0.7],
      [160, 160, 50, 100, cocoClass.person, 0.95], // not a ball
    ]);
    const dets = postprocess(data, dims, lb, 1920, 1080, balls);
    expect(dets.map((d) => d.box)).toEqual([
      { x1: 570, y1: 150, x2: 630, y2: 210 },
      { x1: 1170, y1: 450, x2: 1230, y2: 510 },
    ]);
  });

  it('end-to-end layout: no NMS needed, same mapping', () => {
    const data = new Float32Array([95, 95, 105, 105, 0.8, 32, 0, 0, 0, 0, 0, 0]);
    const dets = postprocess(data, [1, 2, 6], lb, 1920, 1080, balls);
    expect(dets).toEqual([
      {
        box: { x1: 570, y1: 150, x2: 630, y2: 210 },
        score: expect.closeTo(0.8, 6) as number,
        classId: 32,
      },
    ]);
  });

  it('end-to-end layout: mergeAcrossClasses keeps one box per ball whatever its color', () => {
    // The same 20 px ball named red (0.8) and unknown (0.5), 4 px apart (IoU ~0.67, under
    // the per-class 0.7), plus a separate blue ball.
    const data = new Float32Array([
      90, 90, 110, 110, 0.8, 0, 94, 90, 114, 110, 0.5, 3, 190, 140, 210, 160, 0.7, 2,
    ]);
    const all = { ...defaultPostprocess };
    expect(postprocess(data, [1, 3, 6], lb, 1920, 1080, all)).toHaveLength(3);
    const merged = postprocess(data, [1, 3, 6], lb, 1920, 1080, {
      ...all,
      mergeAcrossClasses: true,
    });
    expect(merged.map((d) => [d.classId, d.score.toFixed(1)])).toEqual([
      [0, '0.8'],
      [2, '0.7'],
    ]);
  });

  it('raw layout: per-class NMS, then the looser merge across classes', () => {
    const { data, dims } = raw([
      [100, 100, 20, 20, 0, 0.8], // red
      [104, 100, 20, 20, 3, 0.5], // the same ball as unknown (IoU ~0.67)
      [200, 150, 20, 20, 2, 0.7], // blue
    ]);
    const opts = { ...defaultPostprocess };
    expect(postprocess(data, dims, lb, 1920, 1080, opts)).toHaveLength(3);
    const merged = postprocess(data, dims, lb, 1920, 1080, { ...opts, mergeAcrossClasses: true });
    expect(merged.map((d) => d.classId)).toEqual([0, 2]);
  });

  it('mergeAcrossClasses keeps different-color boxes that overlap less than 0.5', () => {
    // Two 20 px boxes 8 px apart: IoU 12/28 ≈ 0.43.
    const data = new Float32Array([90, 90, 110, 110, 0.8, 0, 98, 90, 118, 110, 0.6, 2]);
    const dets = postprocess(data, [1, 2, 6], lb, 1920, 1080, {
      ...defaultPostprocess,
      mergeAcrossClasses: true,
    });
    expect(dets.map((d) => d.classId)).toEqual([0, 2]);
  });

  it('caps maxDetections after the cross-class merge', () => {
    // Red/unknown on one ball (merged) and a separate blue ball: a cap of 2 keeps both balls.
    const data = new Float32Array([
      90, 90, 110, 110, 0.9, 0, 94, 90, 114, 110, 0.8, 3, 190, 140, 210, 160, 0.7, 2,
    ]);
    const dets = postprocess(data, [1, 3, 6], lb, 1920, 1080, {
      ...defaultPostprocess,
      mergeAcrossClasses: true,
      maxDetections: 2,
    });
    expect(dets.map((d) => d.classId)).toEqual([0, 2]);
  });

  it('caps the output after dropping padding-only boxes', () => {
    const { data, dims } = raw([
      [160, 30, 10, 10, cocoClass.sportsBall, 0.95], // padding only: dropped
      [100, 100, 10, 10, cocoClass.sportsBall, 0.9],
      [200, 150, 10, 10, cocoClass.sportsBall, 0.8],
    ]);
    const dets = postprocess(data, dims, lb, 1920, 1080, { ...balls, maxDetections: 1 });
    expect(dets.map((d) => d.box)).toEqual([{ x1: 570, y1: 150, x2: 630, y2: 210 }]);
  });

  it('end-to-end layout: also drops padding-only boxes before the cap', () => {
    // prettier-ignore
    const data = new Float32Array([
      150, 20, 160, 30, 0.99, 32, // padding only
      95, 95, 105, 105, 0.8, 32,
      195, 145, 205, 155, 0.7, 32,
    ]);
    const dets = postprocess(data, [1, 3, 6], lb, 1920, 1080, { ...balls, maxDetections: 1 });
    expect(dets.map((d) => d.box)).toEqual([{ x1: 570, y1: 150, x2: 630, y2: 210 }]);
  });

  it('a padding-only box cannot suppress an in-frame box it overlaps in the padding', () => {
    // The padding box scores higher and overlaps by IoU 15/17 = 0.88 > 0.7 in input space,
    // so NMS before the padding drop would suppress the in-frame box.
    const { data, dims } = raw([
      [100, 62, 20, 16, cocoClass.sportsBall, 0.95], // y 54..70: padding only (top is 70)
      [100, 63, 20, 16, cocoClass.sportsBall, 0.9], // y 55..71: just inside the frame
    ]);
    const dets = postprocess(data, dims, lb, 1920, 1080, balls);
    expect(dets).toHaveLength(1);
    expect(dets[0]?.score).toBeCloseTo(0.9, 6);
  });

  it('edge boxes are compared after clamping (documented difference from Ultralytics)', () => {
    // Input x [-10,30] and [0,40] (IoU 0.6 < 0.7) become [0,30] and [0,40] (IoU 0.75).
    const { data, dims } = raw([
      [10, 160, 40, 20, cocoClass.sportsBall, 0.9],
      [20, 160, 40, 20, cocoClass.sportsBall, 0.8],
    ]);
    expect(postprocess(data, dims, lb, 1920, 1080, balls)).toHaveLength(1);
  });

  it('clamps boxes to the frame and drops boxes entirely in the padding', () => {
    const { data, dims } = raw([
      [2, 75, 10, 10, cocoClass.sportsBall, 0.9], // overhangs the top-left corner
      [160, 30, 10, 10, cocoClass.sportsBall, 0.9], // inside the top padding only
    ]);
    const dets = postprocess(data, dims, lb, 1920, 1080, balls);
    expect(dets.map((d) => d.box)).toEqual([{ x1: 0, y1: 0, x2: 42, y2: 60 }]);
  });
});
