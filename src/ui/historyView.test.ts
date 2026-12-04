import { describe, expect, it } from 'vitest';
import { sparklinePoints } from './historyView';

describe('sparklinePoints', () => {
  it('is empty for no rounds', () => {
    expect(sparklinePoints([])).toEqual([]);
  });

  it('puts the oldest at the left edge and the best at the top, on a scale from 0', () => {
    const pts = sparklinePoints([0, 50, 100], 100, 40, 4);
    expect(pts[0]).toEqual([4, 36]);
    expect(pts[1]?.[0]).toBe(50);
    expect(pts[1]?.[1]).toBeCloseTo(20);
    expect(pts[2]).toEqual([96, 4]);
  });

  it('centers a single round, and survives all zeros', () => {
    expect(sparklinePoints([10], 100, 40, 4)[0]?.[0]).toBe(50);
    const zeros = sparklinePoints([0, 0], 100, 40, 4);
    expect(zeros.every(([, y]) => y === 36)).toBe(true);
  });
});
