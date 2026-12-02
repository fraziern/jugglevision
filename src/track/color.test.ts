import { describe, expect, it } from 'vitest';
import { ColorLearner, hsvToCss, hueDistanceDeg, rgbToHsv, sampleBoxColor } from './color';

/** A size×size image: gray background with a colored disc (white core) at the center. */
function ball(rgb: [number, number, number], size = 40, background = 40): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4);
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      const px = d < 3 ? [255, 255, 255] : d < 10 ? rgb : [background, background, background];
      data[i] = px[0] ?? 0;
      data[i + 1] = px[1] ?? 0;
      data[i + 2] = px[2] ?? 0;
      data[i + 3] = 255;
    }
  }
  return data;
}

const box = { x1: 5, y1: 5, x2: 35, y2: 35 };

describe('rgbToHsv', () => {
  it('maps the primaries and grays', () => {
    expect(rgbToHsv(255, 0, 0)).toEqual([0, 1, 1]);
    expect(rgbToHsv(0, 255, 0)[0]).toBe(120);
    expect(rgbToHsv(0, 0, 255)[0]).toBe(240);
    expect(rgbToHsv(128, 128, 128)).toEqual([0, 0, 128 / 255]);
    expect(rgbToHsv(0, 0, 0)).toEqual([0, 0, 0]);
    expect(rgbToHsv(255, 0, 1)[0]).toBeGreaterThan(350); // slightly below red wraps to ~360
  });
});

describe('sampleBoxColor', () => {
  it.each([
    ['red', [255, 40, 40], 0],
    ['green', [40, 255, 60], 125],
    ['blue', [50, 90, 255], 225],
  ] as const)('reads a %s ball', (_name, rgb, hue) => {
    const s = sampleBoxColor(ball([...rgb]), 40, 40, box);
    expect(s).not.toBeNull();
    expect(hueDistanceDeg(s?.hueDeg ?? -999, hue)).toBeLessThan(10);
    expect(s?.saturation).toBeGreaterThan(0.6);
  });

  it('ignores the white core and the gray background', () => {
    const s = sampleBoxColor(ball([255, 40, 40]), 40, 40, { x1: 0, y1: 0, x2: 40, y2: 40 });
    expect(hueDistanceDeg(s?.hueDeg ?? -999, 0)).toBeLessThan(5);
  });

  it('returns null for a white ball, a dim ball, or an empty box', () => {
    expect(sampleBoxColor(ball([255, 255, 255]), 40, 40, box)).toBeNull();
    expect(sampleBoxColor(ball([60, 10, 10]), 40, 40, box)).toBeNull();
    expect(sampleBoxColor(ball([255, 40, 40]), 40, 40, { x1: 0, y1: 0, x2: 4, y2: 4 })).toBeNull();
  });

  it('clips a box that hangs over the image edge', () => {
    const s = sampleBoxColor(ball([40, 255, 60]), 40, 40, { x1: -10, y1: -10, x2: 60, y2: 60 });
    expect(s).not.toBeNull();
  });
});

describe('ColorLearner', () => {
  it('starts empty and converges to the average, hue wrapping through 0', () => {
    const learner = new ColorLearner();
    expect(learner.signature).toBeNull();
    for (const hueDeg of [350, 10, 355, 5, 0]) {
      learner.add({ hueDeg, saturation: 0.8, value: 0.9, pixels: 50 });
    }
    expect(hueDistanceDeg(learner.signature?.hueDeg ?? -999, 0)).toBeLessThan(5);
    expect(learner.samples).toBe(5);
    expect(learner.signature?.saturation).toBeCloseTo(0.8, 6);
  });

  it('forgets slowly: late samples move the hue, but only a little each', () => {
    const learner = new ColorLearner(0.1);
    for (let i = 0; i < 50; i++) learner.add({ hueDeg: 0, saturation: 1, value: 1, pixels: 50 });
    learner.add({ hueDeg: 50, saturation: 1, value: 1, pixels: 50 });
    const hue = learner.signature?.hueDeg ?? -999;
    expect(hue).toBeGreaterThan(2);
    expect(hue).toBeLessThan(20);
  });
});

describe('hueDistanceDeg / hsvToCss', () => {
  it('measures around the circle', () => {
    expect(hueDistanceDeg(350, 10)).toBe(20);
    expect(hueDistanceDeg(0, 180)).toBe(180);
    expect(hueDistanceDeg(90, 90)).toBe(0);
  });

  it('writes a CSS color', () => {
    expect(hsvToCss({ hueDeg: 0, saturation: 1, value: 1 })).toBe('hsl(0 100% 50%)');
    expect(hsvToCss({ hueDeg: 120, saturation: 0, value: 1 })).toBe('hsl(120 0% 100%)');
  });
});

describe('ColorLearner: outliers', () => {
  const sample = (hueDeg: number) => ({ hueDeg, saturation: 0.8, value: 0.9, pixels: 40 });

  it('skips a sample far from the average once it has settled, and sums the pixels', () => {
    const learner = new ColorLearner();
    for (let i = 0; i < 6; i++) expect(learner.add(sample(10))).toBe(true);
    expect(learner.add(sample(200))).toBe(false); // a neighbor ball in the box
    expect(learner.samples).toBe(6);
    expect(learner.signature?.pixels).toBe(240);
    expect(hueDistanceDeg(learner.signature?.hueDeg ?? -999, 10)).toBeLessThan(1);
  });

  it('starts over when the new color keeps coming (the first average was wrong)', () => {
    const learner = new ColorLearner();
    for (let i = 0; i < 6; i++) learner.add(sample(10));
    for (let i = 0; i < 14; i++) expect(learner.add(sample(200))).toBe(false);
    expect(learner.add(sample(200))).toBe(true);
    expect(hueDistanceDeg(learner.signature?.hueDeg ?? -999, 200)).toBeLessThan(1);
    expect(learner.samples).toBe(1);
  });
});

describe('sampleBoxColor: white core', () => {
  it('does not count the white core, only the colored glow', () => {
    const s = sampleBoxColor(ball([255, 40, 40]), 40, 40, { x1: 19, y1: 19, x2: 21, y2: 21 });
    expect(s).toBeNull(); // the 2×2 box at the center holds only the white core (radius 3)
  });
});
