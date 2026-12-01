import { describe, expect, it } from 'vitest';
import { debugMarkerFraction } from './debugMarker';
import { mirrorTransform, mirrorX } from './mirror';

/** Applies a canvas transform [a, b, c, d, e, f] to a point. */
function apply(m: readonly number[], x: number, y: number): [number, number] {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  return [a * x + c * y + e, b * x + d * y + f];
}

describe('mirror', () => {
  const widthPx = 1280;

  it('the identity transform leaves video coords unchanged', () => {
    expect(apply(mirrorTransform(widthPx, false), 100, 50)).toEqual([100, 50]);
  });

  it('the mirrored transform flips x across the frame and keeps y', () => {
    expect(apply(mirrorTransform(widthPx, true), 100, 50)).toEqual([1180, 50]);
    expect(apply(mirrorTransform(widthPx, true), 0, 0)).toEqual([widthPx, 0]);
  });

  it('mirrorX matches the canvas transform and is its own inverse', () => {
    for (const mirrored of [false, true]) {
      const [xDisplay] = apply(mirrorTransform(widthPx, mirrored), 321, 0);
      expect(mirrorX(321, widthPx, mirrored)).toBe(xDisplay);
      expect(mirrorX(mirrorX(321, widthPx, mirrored), widthPx, mirrored)).toBe(321);
    }
  });

  it('the debug marker is off-center, so mirroring visibly moves it on screen', () => {
    const xPx = widthPx * debugMarkerFraction.x;
    expect(mirrorX(xPx, widthPx, true)).not.toBe(xPx);
  });
});
