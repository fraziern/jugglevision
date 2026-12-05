import { describe, expect, it } from 'vitest';
import type { RoundRecord } from './history';
import type { RoundThrow } from './roundLog';
import { firstAndLastThird, previousRounds, sampleSd, sideSpread, tempoOf } from './roundMetrics';

const at = (tSec: number, extra: Partial<RoundThrow> = {}): RoundThrow => ({
  tSec,
  segment: 0,
  side: 'left',
  hit: true,
  score: 50,
  xPx: 0,
  yPx: 0,
  upRadii: 0,
  outRadii: 0,
  ...extra,
});

describe('spread', () => {
  it('is the sample SD, null under 2 values', () => {
    expect(sampleSd([1, 3])).toBeCloseTo(Math.SQRT2);
    expect(sampleSd([1])).toBeNull();
  });

  it('is per side', () => {
    const throws = [
      at(1, { upRadii: 1, outRadii: 2 }),
      at(2, { upRadii: 3, outRadii: 2 }),
      at(3, { side: 'right', upRadii: 9 }),
    ];
    expect(sideSpread(throws, 'left')).toEqual({ upRadii: Math.SQRT2, outRadii: 0 });
    expect(sideSpread(throws, 'right')).toEqual({ upRadii: null, outRadii: null });
  });
});

describe('firstAndLastThird', () => {
  it('splits by round time and ignores a bias that differs between the sides', () => {
    const { first, last } = firstAndLastThird(
      [
        at(1, { upRadii: 2, hit: false, score: 0 }),
        at(2, { upRadii: 2 }),
        at(3, { side: 'right', upRadii: -2 }),
        at(4, { side: 'right', upRadii: -2 }),
        at(15),
        at(29),
      ],
      30,
    );
    expect(first).toEqual({ throws: 4, accuracy: 0.75, meanScore: 37.5, spreadRadii: 0 });
    expect(last).toEqual({ throws: 1, accuracy: 1, meanScore: 50, spreadRadii: null });
  });
});

describe('tempoOf', () => {
  /** A peak every 0.5 s: 120 BPM. */
  const steady = (from: number, count: number, segment = 0): RoundThrow[] =>
    Array.from({ length: count }, (_, i) => at(from + i * 0.5, { segment }));

  it('counts a peak as a beat', () => {
    const t = tempoOf(steady(0, 10));
    expect(t.averageBpm).toBeCloseTo(120);
    expect(t.minBpm).toBeCloseTo(120);
    expect(t.maxBpm).toBeCloseTo(120);
    expect(t.series).toHaveLength(4);
  });

  it('leaves out a pause, a missed peak and the gap across a loop', () => {
    const missed = steady(0, 16).filter((_, i) => i !== 8);
    const t = tempoOf([...missed, ...steady(30, 8), ...steady(33.6, 8, 1)]);
    expect(t.averageBpm).toBeCloseTo(120);
    expect(t.minBpm).toBeCloseTo(120);
    expect(new Set(t.series.map((p) => p.run)).size).toBeGreaterThan(2);
  });

  it('counts balls thrown together as one beat', () => {
    const pairs = steady(0, 10).flatMap((t) => [t, { ...t, tSec: t.tSec + 0.01 }]);
    const t = tempoOf(pairs);
    expect(t.averageBpm).toBeCloseTo(120);
    expect(t.maxBpm).toBeCloseTo(120);
  });

  it('shows only the average without a long enough run, and nothing without a gap', () => {
    const short = tempoOf(steady(0, 4));
    expect(short.averageBpm).toBeCloseTo(120);
    expect(short.minBpm).toBeNull();
    expect(short.series).toEqual([]);
    expect(tempoOf([at(1)]).averageBpm).toBeNull();
    expect(tempoOf([]).averageBpm).toBeNull();
  });
});

describe('previousRounds', () => {
  const record = (points: number, plannedSec = 60): RoundRecord => ({
    endedAtMs: 0,
    durationSec: plannedSec,
    plannedSec,
    difficulty: 'medium',
    points,
    hits: 5,
    throws: 10,
    bestStreak: 3,
  });

  it('averages the newest five of the same length and level', () => {
    const history = [1000, 100, 200, 300, 400, 500].map((p) => record(p));
    history.push(record(9999, 30), { ...record(9999), difficulty: 'hard' });
    expect(previousRounds(history, 60, 'medium', 60)).toEqual({
      rounds: 5,
      points: 300,
      accuracy: 0.5,
      meanScore: 30,
      bestStreak: 3,
    });
  });

  it('leaves out earlier rounds ended early, and the points of one cut short now', () => {
    const history = [record(100), { ...record(5), durationSec: 5 }];
    expect(previousRounds(history, 60, 'medium', 60)).toMatchObject({ rounds: 1, points: 100 });
    expect(previousRounds(history, 60, 'medium', 5)).toMatchObject({ rounds: 1, points: null });
  });

  it('does not compare the totals of untimed runs, and is null with nothing alike', () => {
    expect(previousRounds([record(100, 0)], 0, 'medium', 40)?.points).toBeNull();
    expect(previousRounds([record(100)], 90, 'medium', 90)).toBeNull();
  });
});
