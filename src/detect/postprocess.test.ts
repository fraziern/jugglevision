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

  it('caps the output after dropping padding-only boxes', () => {
    const { data, dims } = raw([
      [160, 30, 10, 10, cocoClass.sportsBall, 0.95], // padding only: dropped
      [100, 100, 10, 10, cocoClass.sportsBall, 0.9],
      [200, 150, 10, 10, cocoClass.sportsBall, 0.8],
    ]);
    const dets = postprocess(data, dims, lb, 1920, 1080, { ...balls, maxDetections: 1 });
    expect(dets.map((d) => d.box)).toEqual([{ x1: 570, y1: 150, x2: 630, y2: 210 }]);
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
