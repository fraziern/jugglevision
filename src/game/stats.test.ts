import { describe, expect, it } from 'vitest';
import type { Peak } from '../track/peakDetector';
import type { HitResult, Side } from './hits';
import { addResult, emptyStats, summarize, type SessionStats } from './stats';

const peak: Peak = {
  trackId: 1,
  classId: 1,
  tSec: 1,
  xPx: 0,
  yPx: 0,
  detectedSec: 1.01,
  rmsPx: 1,
  samples: 20,
};

const result = (side: Side, hit: boolean, score: number, dyPx = 0): HitResult => ({
  peak,
  side,
  hit,
  score,
  dxPx: 0,
  dyPx,
  distPx: Math.abs(dyPx),
  radiusPx: 40,
});

const run = (results: HitResult[]): SessionStats => results.reduce(addResult, emptyStats());

describe('SessionStats', () => {
  it('starts empty, with nothing to average', () => {
    const s = summarize(emptyStats());
    expect(s).toMatchObject({
      scored: 0,
      hits: 0,
      misses: 0,
      accuracy: null,
      meanScore: null,
      totalScore: 0,
      streak: 0,
      bestStreak: 0,
      heightStdPx: null,
      heightBiasPx: null,
    });
    expect(s.left).toEqual({ scored: 0, hits: 0, score: 0, accuracy: null });
  });

  it('counts hits and misses, accuracy, and a mean score with misses as 0', () => {
    const s = summarize(
      run([
        result('right', true, 100),
        result('left', true, 50),
        result('right', false, 0),
        result('left', false, 0),
      ]),
    );
    expect(s).toMatchObject({ scored: 4, hits: 2, misses: 2, accuracy: 0.5, meanScore: 37.5 });
  });

  it('counts a hit that scores 0 (on the edge) as a hit', () => {
    const s = summarize(run([result('right', true, 0)]));
    expect(s).toMatchObject({ hits: 1, misses: 0, accuracy: 1, meanScore: 0, streak: 1 });
  });

  it('tracks the current and best streak: a miss ends the run', () => {
    let stats = run([result('left', true, 80), result('left', true, 80), result('left', true, 80)]);
    expect(summarize(stats)).toMatchObject({ streak: 3, bestStreak: 3 });
    stats = addResult(stats, result('left', false, 0));
    expect(summarize(stats)).toMatchObject({ streak: 0, bestStreak: 3 });
    stats = addResult(addResult(stats, result('left', true, 80)), result('left', true, 80));
    expect(summarize(stats)).toMatchObject({ streak: 2, bestStreak: 3 });
    stats = [1, 2].reduce((s) => addResult(s, result('left', true, 80)), stats);
    expect(summarize(stats)).toMatchObject({ streak: 4, bestStreak: 4 });
  });

  it('keeps accuracy per side, in video-space sides', () => {
    const s = summarize(
      run([
        result('left', true, 90),
        result('left', true, 90),
        result('left', false, 0),
        result('right', true, 90),
      ]),
    );
    expect(s.left).toEqual({ scored: 3, hits: 2, score: 180, accuracy: 2 / 3 });
    expect(s.right).toEqual({ scored: 1, hits: 1, score: 90, accuracy: 1 });
  });

  it('computes the spread and the bias of the peak height offset', () => {
    // dy: -10, 0, 10, 20 → mean 5, sample standard deviation sqrt(500/3).
    const s = summarize(run([-10, 0, 10, 20].map((dy) => result('right', true, 50, dy))));
    expect(s.heightBiasPx).toBeCloseTo(5);
    expect(s.heightStdPx).toBeCloseTo(Math.sqrt(500 / 3));
  });

  it('has no spread from one throw, but already a bias', () => {
    const s = summarize(run([result('right', true, 50, -7)]));
    expect(s.heightStdPx).toBeNull();
    expect(s.heightBiasPx).toBeCloseTo(-7);
  });

  it('stays accurate over a long session (large offsets, many samples)', () => {
    const values: number[] = [];
    for (let i = 0; i < 5000; i++) values.push(1e6 + (i % 7) - 3);
    const s = summarize(run(values.map((dy) => result('left', true, 10, dy))));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
    expect(s.heightStdPx).toBeCloseTo(Math.sqrt(variance), 6);
  });

  it('ignores a non-finite offset for the spread but still counts the throw', () => {
    const s = summarize(run([result('left', true, 50, Number.NaN), result('left', true, 50, 4)]));
    expect(s.scored).toBe(2);
    expect(s.heightBiasPx).toBeCloseTo(4);
    expect(s.heightStdPx).toBeNull();
  });

  it('does not change the stats it is given', () => {
    const before = emptyStats();
    const snapshot = JSON.stringify(before);
    addResult(before, result('left', true, 50, 3));
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});
