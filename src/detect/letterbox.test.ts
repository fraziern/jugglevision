import { describe, expect, it } from 'vitest';
import {
  computeLetterbox,
  inputToSource,
  rgbaToChw,
  roundHalfEven,
  sourceToInput,
} from './letterbox';

describe('computeLetterbox', () => {
  it('fits 1920x1080 into 320: full width, centered vertically', () => {
    expect(computeLetterbox(1920, 1080, 320)).toEqual({
      sizePx: 320,
      scale: 320 / 1920,
      scaleX: 320 / 1920,
      scaleY: 180 / 1080,
      scaledWidthPx: 320,
      scaledHeightPx: 180,
      padXPx: 0,
      padYPx: 70,
    });
  });

  it('fits a portrait frame with horizontal padding', () => {
    const lb = computeLetterbox(1080, 1920, 416);
    expect(lb.scaledHeightPx).toBe(416);
    expect(lb.scaledWidthPx).toBe(234);
    expect(lb.padXPx).toBe(91);
    expect(lb.padYPx).toBe(0);
  });

  it('rounds halves to even like Python, so sizes match the Python letterbox', () => {
    // 481 * 320/640 = 240.5: Python round gives 240 (Math.round would give 241)
    const lb = computeLetterbox(640, 481, 320);
    expect(lb.scaledHeightPx).toBe(240);
    expect(lb.padYPx).toBe(40);
    expect([0.5, 1.5, 2.5, 2.4, 2.6, 3].map(roundHalfEven)).toEqual([0, 2, 2, 2, 3, 3]);
  });

  it('odd padding puts the extra pixel at the bottom/right (floor), like Python', () => {
    const lb = computeLetterbox(1000, 497, 320); // scaled 320 x 159, padding 161
    expect(lb.scaledHeightPx).toBe(159);
    expect(lb.padYPx).toBe(80);
  });

  it('rejects empty sizes', () => {
    expect(() => computeLetterbox(0, 1080, 320)).toThrow(RangeError);
  });
});

describe('letterbox mapping', () => {
  it('round-trips source → input → source for several frame shapes', () => {
    const box = { x1: 100.5, y1: 200.25, x2: 140, y2: 260 };
    for (const [w, h, s] of [
      [1920, 1080, 320],
      [1280, 720, 416],
      [1080, 1920, 416],
      [640, 640, 320],
    ] as const) {
      const lb = computeLetterbox(w, h, s);
      const back = inputToSource(sourceToInput(box, lb), lb);
      expect(back.x1).toBeCloseTo(box.x1, 9);
      expect(back.y1).toBeCloseTo(box.y1, 9);
      expect(back.x2).toBeCloseTo(box.x2, 9);
      expect(back.y2).toBeCloseTo(box.y2, 9);
    }
  });

  it('maps the rounded image edges exactly to the frame edges (per-axis scale)', () => {
    // 1366x768 at 416: height 768 * 416/1366 = 233.9 rounds to 234
    const lb = computeLetterbox(1366, 768, 416);
    const edges = {
      x1: lb.padXPx,
      y1: lb.padYPx,
      x2: lb.padXPx + lb.scaledWidthPx,
      y2: lb.padYPx + lb.scaledHeightPx,
    };
    const back = inputToSource(edges, lb);
    expect(back.x1).toBeCloseTo(0, 9);
    expect(back.y1).toBeCloseTo(0, 9);
    expect(back.x2).toBeCloseTo(1366, 9);
    expect(back.y2).toBeCloseTo(768, 9);
  });

  it('maps the input corners of the scaled image to the source frame corners', () => {
    const lb = computeLetterbox(1920, 1080, 320);
    expect(inputToSource({ x1: 0, y1: 70, x2: 320, y2: 250 }, lb)).toEqual({
      x1: 0,
      y1: 0,
      x2: 1920,
      y2: 1080,
    });
  });
});

describe('rgbaToChw', () => {
  it('splits RGBA into planar RGB scaled to 0-1, dropping alpha', () => {
    // 2x2 image: red, green, blue, white (alpha varies and must be ignored)
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 10, 0, 255, 0, 20, 0, 0, 255, 30, 255, 255, 255, 255,
    ]);
    // prettier-ignore
    const expected = [
      1, 0, 0, 1, // R plane
      0, 1, 0, 1, // G plane
      0, 0, 1, 1, // B plane
    ];
    expect(Array.from(rgbaToChw(rgba, 2))).toEqual(expected);
  });

  it('reuses a provided buffer and rejects wrong sizes', () => {
    const out = new Float32Array(12);
    expect(rgbaToChw(new Uint8ClampedArray(16), 2, out)).toBe(out);
    expect(() => rgbaToChw(new Uint8ClampedArray(15), 2)).toThrow(RangeError);
    expect(() => rgbaToChw(new Uint8ClampedArray(16), 2, new Float32Array(3))).toThrow(RangeError);
  });
});
