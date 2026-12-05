import { describe, expect, it } from 'vitest';
import { cropRect, offsetExtent, timeColor, timeTicks, viewBoxOf } from './chartMath';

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
    expect(cropRect([], null, 1280, 720)).toEqual({ xPx: 0, yPx: 0, widthPx: 1280, heightPx: 720 });
  });

  it('shows at least 35% of the width, with the frame shape, around a small pattern', () => {
    const r = cropRect([{ xPx: 640, yPx: 300 }], null, 1280, 720);
    expect(r).toEqual({ xPx: 416, yPx: 174, widthPx: 448, heightPx: 252 });
  });

  it('stays inside the frame and holds the targets', () => {
    const targets = {
      left: { xPx: 100, yPx: 100, radiusPx: 50 },
      right: { xPx: 900, yPx: 100, radiusPx: 50 },
    };
    const r = cropRect([{ xPx: 20, yPx: 10 }], targets, 1280, 720);
    expect(r.xPx).toBe(0);
    expect(r.yPx).toBe(0);
    expect(r.xPx + r.widthPx).toBeGreaterThanOrEqual(950);
    expect(r.widthPx).toBeLessThanOrEqual(1280);
    expect(r.widthPx / r.heightPx).toBeCloseTo(1280 / 720);
  });
});

describe('viewBoxOf', () => {
  it('flips the crop about the frame when mirrored', () => {
    const crop = { xPx: 100, yPx: 20, widthPx: 400, heightPx: 225 };
    expect(viewBoxOf(crop, 1280, false)).toBe('100 20 400 225');
    expect(viewBoxOf(crop, 1280, true)).toBe('780 20 400 225');
  });
});

describe('offsetExtent and timeTicks', () => {
  it('ignores a stray value and keeps a minimum range', () => {
    expect(offsetExtent([])).toBe(1.5);
    expect(offsetExtent([...Array<number>(40).fill(-2), 50])).toBe(2.5);
    expect(offsetExtent([100])).toBe(8);
    expect(offsetExtent([0, 4])).toBe(4.5);
  });

  it('picks round time steps', () => {
    expect(timeTicks(30)).toEqual([0, 5, 10, 15, 20, 25, 30]);
    expect(timeTicks(60)).toEqual([0, 10, 20, 30, 40, 50, 60]);
  });
});
