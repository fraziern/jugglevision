import { describe, expect, it } from 'vitest';
import { findBlob, type RoiImage } from './roiBlob';

/** A dark image with round glows: [x, y, r, g, b] each, a white core in the middle. */
function scene(
  widthPx: number,
  heightPx: number,
  balls: [number, number, number, number, number][],
  originXPx = 0,
  originYPx = 0,
): RoiImage {
  const rgba = new Uint8ClampedArray(widthPx * heightPx * 4);
  for (let i = 0; i < widthPx * heightPx; i++) {
    rgba.set([20, 20, 20, 255], i * 4); // dark gray background
  }
  for (const [bx, by, r, g, b] of balls) {
    for (let y = 0; y < heightPx; y++) {
      for (let x = 0; x < widthPx; x++) {
        const d = Math.hypot(x - (bx - originXPx), y - (by - originYPx));
        const i = (y * widthPx + x) * 4;
        if (d <= 3)
          rgba.set([255, 255, 255, 255], i); // white-hot core
        else if (d <= 9) rgba.set([r, g, b, 255], i); // colored glow
      }
    }
  }
  return { rgba, widthPx, heightPx, originXPx, originYPx };
}

const green = { hueDeg: 120 };

describe('findBlob', () => {
  describe('hues with a brightness floor', () => {
    const orange = { hueDeg: 16 };
    // A hand: orange-red like the ball, but dim (value 0.65), next to a bright orange-red ball.
    const img = scene(120, 100, [
      [30, 50, 166, 70, 40], // hand, value 0.65
      [90, 50, 255, 110, 60], // ball glow, value 1
    ]);
    it('ignores a dim blob of the ball hue and finds the bright one', () => {
      // Starting at the hand, the search must not settle there.
      const blob = findBlob(img, orange, 36, 50, { windowRadiusPx: 14 });
      expect(blob === null || Math.abs(blob.xPx - 30) > 10).toBe(true);
    });
    it('finds the bright ball when the search starts near it', () => {
      expect(findBlob(img, orange, 84, 50)?.xPx).toBeCloseTo(90, 0);
    });
    it('applies from 8° and 45° inclusive, not at 7° or 46°, and to hues given as 376°', () => {
      const dim = (hueDeg: number) =>
        findBlob(scene(100, 100, [[50, 50, 166, 70, 40]]), { hueDeg }, 52, 50, {
          hueToleranceDeg: 180,
        });
      expect(dim(8)).toBeNull();
      expect(dim(45)).toBeNull();
      expect(dim(376)).toBeNull(); // 16°
      expect(dim(7)).not.toBeNull();
      expect(dim(46)).not.toBeNull();
    });
    it('a larger minValue wins; a smaller one cannot relax the floor', () => {
      const dimImg = scene(100, 100, [[50, 50, 166, 70, 40]]);
      expect(findBlob(dimImg, orange, 52, 50, { minValue: 0.3 })).toBeNull();
      expect(findBlob(dimImg, orange, 52, 50, { minValue: 0.3, brightMinValue: 0 })).not.toBeNull();
    });
    it('takes custom hue ranges', () => {
      const dimImg = scene(100, 100, [[50, 50, 166, 70, 40]]);
      expect(findBlob(dimImg, orange, 52, 50, { brightHueRangesDeg: [[100, 120]] })).not.toBeNull();
    });
    it('finds the dim blob when brightMinValue is 0', () => {
      const blob = findBlob(img, orange, 36, 50, { brightMinValue: 0 });
      expect(blob?.xPx).toBeCloseTo(30, 0);
    });
    it('applies to blue too: a dim blue-violet patch is not the ball', () => {
      const img2 = scene(120, 100, [
        [30, 50, 80, 60, 170], // glow on a shirt, value 0.67
        [90, 50, 60, 100, 255], // ball glow
      ]);
      const blob = findBlob(img2, { hueDeg: 235 }, 36, 50, { windowRadiusPx: 14 });
      expect(blob === null || Math.abs(blob.xPx - 30) > 10).toBe(true);
    });
    it('leaves pure red alone: its dim glow still counts', () => {
      const dimRed = scene(100, 100, [[50, 50, 170, 0, 0]]); // value 0.67
      expect(findBlob(dimRed, { hueDeg: 0 }, 52, 50)?.xPx).toBeCloseTo(50, 0);
    });
  });

  it('finds the center of a ball from a prediction a few pixels off', () => {
    const img = scene(100, 100, [[50.4, 40.2, 0, 230, 0]]);
    const blob = findBlob(img, green, 58, 46);
    expect(blob).not.toBeNull();
    expect(blob?.xPx).toBeCloseTo(50.4, 0);
    expect(blob?.yPx).toBeCloseTo(40.2, 0);
  });

  it('reports frame coordinates when the image is a piece of the frame', () => {
    const img = scene(80, 80, [[1000, 500, 0, 230, 0]], 960, 460);
    const blob = findBlob(img, green, 1006, 505);
    expect(blob?.xPx).toBeCloseTo(1000, 0);
    expect(blob?.yPx).toBeCloseTo(500, 0);
  });

  it('is null when nothing of that color is there', () => {
    const img = scene(100, 100, [[50, 50, 230, 0, 0]]); // a red ball
    expect(findBlob(img, green, 50, 50)).toBeNull();
  });

  it('ignores the white core and a dim background', () => {
    const img = scene(60, 60, []);
    expect(findBlob(img, green, 30, 30)).toBeNull();
  });

  it('stays on the ball nearest the prediction, not a same-colored one at the edge', () => {
    const img = scene(200, 100, [
      [60, 50, 0, 230, 0],
      [150, 50, 0, 230, 0],
    ]);
    const near = findBlob(img, green, 62, 52);
    expect(near?.xPx).toBeGreaterThan(55);
    expect(near?.xPx).toBeLessThan(66);
  });

  it('a neighbor of a different hue does not move it', () => {
    const img = scene(120, 100, [
      [50, 50, 0, 230, 0],
      [75, 50, 0, 80, 230], // a blue ball next to it
    ]);
    const blob = findBlob(img, green, 50, 50);
    expect(blob?.xPx).toBeCloseTo(50, 0);
  });

  it('handles hue across the 0°/360° wrap', () => {
    const img = scene(100, 100, [[50, 50, 230, 0, 20]]); // red, hue ≈ 355°
    const blob = findBlob(img, { hueDeg: 5 }, 52, 48);
    expect(blob?.xPx).toBeCloseTo(50, 0);
  });

  it('works at the edge of the image', () => {
    const img = scene(60, 60, [[4, 30, 0, 230, 0]]);
    const blob = findBlob(img, green, 8, 30, { minPixels: 4 });
    expect(blob).not.toBeNull();
  });
});
