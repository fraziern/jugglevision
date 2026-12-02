import { describe, expect, it } from 'vitest';
import type { Detection } from '../detect/types';
import { refineWithRoi, type RoiSource } from './roiRefiner';
import type { RoiImage } from './roiBlob';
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

/** Renders the ball at the truth position of the current frame into the requested regions. */
function sourceAt(tSec: number): RoiSource {
  return {
    read(regions) {
      const ball = truth(tSec);
      return regions.map((r): RoiImage => {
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
      });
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

/** Runs 3 s with the detector every 4th frame, 2 frames late; returns the errors in flight. */
function run(useRoi: boolean): { errors: number[]; found: number; requested: number } {
  const m = new TrackManager({ filter: { gPxPerS2: g } });
  const errors: number[] = [];
  let found = 0;
  let requested = 0;
  for (let i = 0; i < 180; i++) {
    const tSec = i / fps;
    m.advance(tSec);
    if (useRoi) {
      const stats = refineWithRoi(m, sourceAt(tSec));
      if (tSec > 0.6 && tSec < 0.9) {
        found += stats.found;
        requested += stats.requested;
      }
    }
    const j = i - 2;
    if (j >= 0 && j % 4 === 0) {
      const p = truth(j / fps);
      m.ingest(j / fps, [det(p.x, p.y)]);
    }
    const t = m.tracks.find((x) => x.status === 'active');
    if (t !== undefined && i > 40) {
      const p = truth(tSec);
      if (tSec > 0.5 && tSec < 0.9) errors.push(Math.hypot(t.xPx - p.x, t.yPx - p.y)); // in flight
    }
  }
  return { errors, found, requested };
}

describe('refineWithRoi', () => {
  it('finds the ball every frame once the track knows its color', () => {
    const r = run(true);
    expect(r.requested).toBeGreaterThan(10);
    expect(r.found / r.requested).toBeGreaterThan(0.95);
  });

  it('keeps the ring on the ball between detector rounds, much better than without', () => {
    const without = run(false);
    const withRoi = run(true);
    expect(withRoi.errors.length).toBeGreaterThan(10);
    const worstWith = Math.max(...withRoi.errors);
    expect(worstWith).toBeLessThan(6);
    expect(Math.max(...without.errors)).toBeGreaterThan(worstWith);
  });

  it('does nothing before any track knows its color', () => {
    const m = new TrackManager();
    m.advance(0);
    expect(refineWithRoi(m, sourceAt(0))).toEqual({ requested: 0, found: 0 });
  });
});
