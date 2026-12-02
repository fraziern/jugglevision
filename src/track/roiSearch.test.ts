import { describe, expect, it } from 'vitest';
import type { Detection } from '../detect/types';
import type { RoiImage } from './roiBlob';
import { searchRegions, type RoiRegion, type RoiSource } from './roiSearch';
import { TrackManager } from './trackManager';

const g = 10800;
const fps = 60;
const radiusPx = 20;
const frameW = 1920;
const frameH = 1080;
const color = { hueDeg: 120, saturation: 0.9, value: 0.9, pixels: 100 };

/** Ground truth of a green ball on a parabola, thrown at t = 0.3 s from the left. */
function truth(tSec: number): { x: number; y: number } {
  const t = tSec - 0.3;
  return { x: 400 + 500 * Math.max(0, t), y: t < 0 ? 800 : 800 - 2800 * t + 0.5 * g * t * t };
}

/** A frame with the ball at its place at `tSec`, read the way the worker does. */
function sourceAt(tSec: number): RoiSource {
  return {
    read(r: RoiRegion): RoiImage {
      const ball = truth(tSec);
      const originXPx = Math.max(0, Math.round(r.xPx - r.halfPx));
      const originYPx = Math.max(0, Math.round(r.yPx - r.halfPx));
      const widthPx = Math.max(0, Math.min(frameW, Math.round(r.xPx + r.halfPx)) - originXPx);
      const heightPx = Math.max(0, Math.min(frameH, Math.round(r.yPx + r.halfPx)) - originYPx);
      const rgba = new Uint8ClampedArray(widthPx * heightPx * 4);
      for (let y = 0; y < heightPx; y++) {
        for (let x = 0; x < widthPx; x++) {
          const d = Math.hypot(x + originXPx - ball.x, y + originYPx - ball.y);
          const px =
            d <= 0.4 * radiusPx ? [255, 255, 255] : d <= radiusPx ? [0, 230, 0] : [20, 20, 20];
          rgba.set([...px, 255], (y * widthPx + x) * 4);
        }
      }
      return { rgba, widthPx, heightPx, originXPx, originYPx };
    },
  };
}

function det(x: number, y: number): Detection {
  return {
    box: { x1: x - radiusPx, y1: y - radiusPx, x2: x + radiusPx, y2: y + radiusPx },
    score: 0.9,
    classId: 1,
    color,
  };
}

/**
 * 3 s with the detector every 4th frame (2 frames late) and, if `blobLag` is a number, a color
 * search of every frame whose answer arrives that many frames later, as the worker's would.
 */
function run(blobLag: number | null): { errors: number[]; found: number; asked: number } {
  const m = new TrackManager({ filter: { gPxPerS2: g }, maxFlightSpeedPxPerS: 20000 });
  const answers: { due: number; tSec: number; results: ReturnType<typeof searchRegions> }[] = [];
  const errors: number[] = [];
  let found = 0;
  let asked = 0;
  for (let i = 0; i < 180; i++) {
    const tSec = i / fps;
    m.advance(tSec);
    if (blobLag !== null) {
      const regions = m.roiRequests();
      if (regions.length > 0) {
        answers.push({ due: i + blobLag, tSec, results: searchRegions(sourceAt(tSec), regions) });
      }
      for (const a of answers.filter((x) => x.due === i)) {
        for (const r of a.results) {
          if (a.tSec > 0.6 && a.tSec < 0.9) {
            asked++;
            if (r.blob !== null) found++;
          }
          if (r.blob !== null) m.applyBlob(r.id, r.blob.xPx, r.blob.yPx, a.tSec);
        }
      }
    }
    const j = i - 2;
    if (j >= 0 && j % 4 === 0) {
      const p = truth(j / fps);
      m.ingest(j / fps, [det(p.x, p.y)]);
    }
    const t = m.tracks.find((x) => x.status === 'active');
    if (t !== undefined && tSec > 0.6 && tSec < 0.9) {
      const p = truth(tSec);
      errors.push(Math.hypot(t.xPx - p.x, t.yPx - p.y));
    }
  }
  return { errors, found, asked };
}

describe('searchRegions with a late answer', () => {
  it('finds the ball in every region it is asked about', () => {
    const r = run(3);
    expect(r.asked).toBeGreaterThan(10);
    expect(r.found / r.asked).toBeGreaterThan(0.95);
  });

  it('keeps the ring on the ball between detector rounds, even with answers 3 frames late', () => {
    const without = run(null);
    const late = run(3);
    expect(late.errors.length).toBeGreaterThan(10);
    expect(Math.max(...late.errors)).toBeLessThan(8);
    expect(Math.max(...without.errors)).toBeGreaterThan(Math.max(...late.errors));
  });

  it('answers null for a region with no ball in it, and for one outside the frame', () => {
    const results = searchRegions(sourceAt(0), [
      { id: 1, xPx: 1600, yPx: 200, halfPx: 60, windowRadiusPx: 20, hueDeg: 120 },
      { id: 2, xPx: 5000, yPx: 5000, halfPx: 60, windowRadiusPx: 20, hueDeg: 120 },
    ]);
    expect(results.map((r) => r.blob)).toEqual([null, null]);
    expect(results.map((r) => r.id)).toEqual([1, 2]);
  });

  it('does nothing before any track knows its color', () => {
    const m = new TrackManager();
    m.advance(0);
    expect(m.roiRequests()).toEqual([]);
  });
});
