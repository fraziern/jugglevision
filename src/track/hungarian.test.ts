import { describe, expect, it } from 'vitest';
import { assign } from './hungarian';

function total(cost: number[][], pairs: [number, number][]): number {
  return pairs.reduce((s, [i, j]) => s + (cost[i]?.[j] ?? 0), 0);
}

/** Cheapest assignment of min(rows, cols) pairs, by brute force. */
function brute(cost: number[][]): number {
  const rows = cost.length;
  const cols = cost[0]?.length ?? 0;
  const k = Math.min(rows, cols);
  let best = Infinity;
  const rec = (i: number, used: Set<number>, count: number, sum: number): void => {
    if (count === k) {
      best = Math.min(best, sum);
      return;
    }
    if (i >= rows) return;
    for (let j = 0; j < cols; j++) {
      if (used.has(j)) continue;
      used.add(j);
      rec(i + 1, used, count + 1, sum + (cost[i]?.[j] ?? 0));
      used.delete(j);
    }
    if (rows - i - 1 >= k - count) rec(i + 1, used, count, sum);
  };
  rec(0, new Set(), 0, 0);
  return best;
}

describe('assign', () => {
  it('finds the optimum, not the greedy choice', () => {
    const cost = [
      [1, 2],
      [1, 100],
    ];
    expect(assign(cost)).toEqual([
      [0, 1],
      [1, 0],
    ]);
  });

  it('matches brute force on random square and rectangular matrices', () => {
    let seed = 5;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let trial = 0; trial < 200; trial++) {
      const rows = 1 + Math.floor(rnd() * 5);
      const cols = 1 + Math.floor(rnd() * 5);
      const cost = Array.from({ length: rows }, () =>
        Array.from({ length: cols }, () => Math.floor(rnd() * 50)),
      );
      const pairs = assign(cost);
      expect(pairs).toHaveLength(Math.min(rows, cols));
      expect(new Set(pairs.map((p) => p[0])).size).toBe(pairs.length);
      expect(new Set(pairs.map((p) => p[1])).size).toBe(pairs.length);
      expect(total(cost, pairs)).toBe(brute(cost));
    }
  });

  it('never returns a forbidden (Infinity) pair', () => {
    expect(
      assign([
        [Infinity, 3],
        [Infinity, 1],
      ]),
    ).toEqual([[1, 1]]);
    expect(assign([[Infinity]])).toEqual([]);
  });

  it('handles empty input', () => {
    expect(assign([])).toEqual([]);
    expect(assign([[]])).toEqual([]);
  });
});
