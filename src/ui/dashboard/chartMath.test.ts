import { describe, expect, it } from 'vitest';
import { cropRect, offsetExtent, timeColor, timeTicks } from './chartMath';

const lightness = (rgb: string): number => {
  const [r = 0, g = 0, b = 0] = (rgb.match(/\d+/g) ?? []).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('timeColor', () => {
  it('gets darker all the way through the round and clamps', () => {
    const levels = Array.from({ length: 21 }, (_, i) => lightness(timeColor(i / 20)));
    for (let i = 1; i < levels.length; i++) expect(levels[i]).toBeLessThan(levels[i - 1] ?? 0);
    expect(timeColor(-1)).toBe(timeColor(0));
    expect(timeColor(2)).toBe(timeColor(1));
  });
});

describe('cropRect', () => {
  it('is the whole frame with nothing to show', () => {
    expect(cropRect([], null, 1280, 720)).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
  });

  it('shows at least 35% of the width, with the frame shape, around a small pattern', () => {
    const r = cropRect([{ xPx: 640, yPx: 300 }], null, 1280, 720);
    expect(r).toEqual({ x: 416, y: 174, w: 448, h: 252 });
  });

  it('stays inside the frame and holds the targets', () => {
    const targets = {
      left: { xPx: 100, yPx: 100, radiusPx: 50 },
      right: { xPx: 900, yPx: 100, radiusPx: 50 },
    };
    const r = cropRect([{ xPx: 20, yPx: 10 }], targets, 1280, 720);
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
    expect(r.x + r.w).toBeGreaterThanOrEqual(950);
    expect(r.w).toBeLessThanOrEqual(1280);
    expect(r.w / r.h).toBeCloseTo(1280 / 720);
  });
});

describe('offsetExtent and timeTicks', () => {
  it('ignores a stray value and keeps a minimum range', () => {
    expect(offsetExtent([])).toBe(1.5);
    expect(offsetExtent([...Array<number>(40).fill(-2), 50])).toBe(2.5);
    expect(offsetExtent([100])).toBe(8);
  });

  it('picks round time steps', () => {
    expect(timeTicks(30)).toEqual([0, 5, 10, 15, 20, 25, 30]);
    expect(timeTicks(60)).toEqual([0, 10, 20, 30, 40, 50, 60]);
  });
});
