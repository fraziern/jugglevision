import { describe, expect, it } from 'vitest';
import { fitView, pan, toVideo, zoomAt } from './viewTransform';

describe('viewTransform', () => {
  it('fitView letterboxes the frame in the canvas', () => {
    expect(fitView(1920, 1080, 960, 1000)).toEqual({ scale: 0.5, offsetX: 0, offsetY: 230 });
  });

  it('zoomAt keeps the point under the cursor fixed and clamps the scale', () => {
    const v = fitView(1920, 1080, 960, 540);
    const before = toVideo(v, 300, 200);
    const z = zoomAt(v, 4, 300, 200, 0.5, 4);
    expect(z.scale).toBe(2);
    const after = toVideo(z, 300, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(z, 100, 0, 0, 0.5, 4).scale).toBe(4);
    expect(zoomAt(z, 0.01, 0, 0, 0.5, 4).scale).toBe(0.5);
  });

  it('pan shifts the offset in canvas pixels', () => {
    const v = pan({ scale: 2, offsetX: 1, offsetY: 2 }, 10, -5);
    expect(v).toEqual({ scale: 2, offsetX: 11, offsetY: -3 });
    expect(toVideo(v, 11, -3)).toEqual({ x: 0, y: 0 });
  });
});
