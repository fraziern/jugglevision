import { describe, expect, it } from 'vitest';
import {
  accuracyOf,
  addRecord,
  historyVersion,
  maxRecords,
  parseHistory,
  serializeHistory,
  summarizeHistory,
  trendWindow,
  type RoundRecord,
} from './history';

const round = (over: Partial<RoundRecord> = {}): RoundRecord => ({
  endedAtMs: 1_700_000_000_000,
  durationSec: 60,
  plannedSec: 60,
  difficulty: 'medium',
  points: 100,
  hits: 8,
  throws: 10,
  bestStreak: 4,
  ...over,
});

describe('parseHistory / serializeHistory', () => {
  it('round-trips the records in order', () => {
    const list = [round({ points: 1 }), round({ points: 2 })];
    expect(parseHistory(serializeHistory(list))).toEqual(list);
  });

  it('gives an empty history for missing, unreadable or another-version text', () => {
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory('not json')).toEqual([]);
    expect(parseHistory('[]')).toEqual([]);
    expect(
      parseHistory(JSON.stringify({ version: historyVersion + 1, records: [round()] })),
    ).toEqual([]);
    expect(parseHistory(JSON.stringify({ version: historyVersion, records: 5 }))).toEqual([]);
  });

  it('skips bad records and keeps the good ones', () => {
    const text = JSON.stringify({
      version: historyVersion,
      records: [
        round({ points: 1 }),
        { ...round(), points: 'lots' },
        { ...round(), difficulty: 'impossible' },
        { ...round(), hits: 11 }, // more hits than throws
        { ...round(), throws: -1 },
        null,
        round({ points: 2 }),
      ],
    });
    expect(parseHistory(text).map((r) => r.points)).toEqual([1, 2]);
  });

  it('keeps only the newest records', () => {
    const many = Array.from({ length: maxRecords + 5 }, (_, i) => round({ points: i }));
    const back = parseHistory(serializeHistory(many));
    expect(back).toHaveLength(maxRecords);
    expect(back[0]?.points).toBe(5);
  });
});

describe('addRecord', () => {
  it('appends without changing the input, and drops the oldest past the limit', () => {
    const list = Array.from({ length: maxRecords }, (_, i) => round({ points: i }));
    const next = addRecord(list, round({ points: 999 }));
    expect(list).toHaveLength(maxRecords);
    expect(next).toHaveLength(maxRecords);
    expect(next[0]?.points).toBe(1);
    expect(next.at(-1)?.points).toBe(999);
  });
});

describe('accuracyOf', () => {
  it('is hits over throws, or null with no throws', () => {
    expect(accuracyOf(round({ hits: 3, throws: 4 }))).toBe(0.75);
    expect(accuracyOf(round({ hits: 0, throws: 0 }))).toBeNull();
  });
});

describe('summarizeHistory', () => {
  it('is null for no rounds', () => {
    expect(summarizeHistory([])).toBeNull();
  });

  it('gives the best, means and no trend until there are enough rounds', () => {
    const s = summarizeHistory([round({ points: 50 }), round({ points: 150, hits: 5 })]);
    expect(s).toMatchObject({ rounds: 2, bestPoints: 150, meanPoints: 100, pointsTrend: null });
    expect(s?.meanAccuracy).toBeCloseTo(0.65);
  });

  it('compares the newest rounds with the ones before them', () => {
    const before = Array.from({ length: trendWindow }, () => round({ points: 100 }));
    const recent = Array.from({ length: trendWindow }, () => round({ points: 130 }));
    const s = summarizeHistory([...before, ...recent]);
    expect(s?.recentPoints).toBe(130);
    expect(s?.pointsTrend).toBe(30);
  });

  it('ignores rounds without throws in the accuracy mean', () => {
    const s = summarizeHistory([round({ hits: 0, throws: 0, points: 0 }), round()]);
    expect(s?.meanAccuracy).toBeCloseTo(0.8);
  });
});
