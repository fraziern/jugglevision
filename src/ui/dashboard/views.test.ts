import { describe, expect, it } from 'vitest';
import type { RoundThrow } from '../../game/roundLog';
import { changeText } from './metricsView';
import { offsetPoints } from './seriesView';

const at = (tSec: number, segment = 0): RoundThrow => ({
  tSec,
  segment,
  side: 'left',
  hit: true,
  score: 50,
  xPx: 0,
  yPx: 0,
  upRadii: tSec,
  outRadii: 0,
});

describe('offsetPoints', () => {
  it('orders by time and breaks the line at a long gap and at a loop', () => {
    const points = offsetPoints([at(2), at(1), at(9), at(10, 1), at(11, 1)], (t) => t.upRadii);
    expect(points.map((p) => p.value)).toEqual([1, 2, 9, 10, 11]);
    expect(points.map((p) => p.run)).toEqual([0, 0, 1, 2, 2]);
  });
});

describe('changeText', () => {
  it('is a signed whole change, empty without both numbers', () => {
    expect(changeText(0.61, 0.44, 100, ' pts')).toBe('+17 pts');
    expect(changeText(10, 53)).toBe('−43');
    expect(changeText(5.2, 5)).toBe('±0');
    expect(changeText(null, 5)).toBe('');
    expect(changeText(5, null)).toBe('');
  });
});
