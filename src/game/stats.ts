/**
 * Session statistics for scored peaks (SPEC 3.6). Pure: no DOM, no clock. `addResult` is a reducer
 * over `HitResult`s (3.4); `summarize` turns the running totals into the numbers the panel shows.
 *
 * - Hits are counted by `result.hit`, not by `score > 0` (a hit on the very edge scores 0).
 * - Low passes (`evaluatePeak` returned null) never reach here: they are neither hits nor misses.
 * - The mean score counts a miss as 0, so it falls as accuracy falls.
 * - A streak is consecutive hits; any miss ends it.
 * - Sides are video-space (`Side` in hits.ts). Mapping them to what the player sees is a display
 *   matter (`ui/statsPanel.ts`), so the totals stay right when Mirror is toggled mid-session.
 * - Peak-height consistency is the sample standard deviation of the peak's vertical offset from the
 *   target center (`dyPx`), by Welford's running algorithm so a long session stays accurate. It
 *   measures spread, not how far off-target (that is the mean offset, reported as the bias).
 */
import type { HitResult, Side } from './hits';

export interface SideCounts {
  scored: number;
  hits: number;
  /** Points from this side's throws (a miss adds 0). */
  score: number;
}

/** What the big score counts (SPEC 6.4): the points, or 1 per hit. */
export type ScoreMode = 'points' | 'hits';
export const scoreModes: readonly ScoreMode[] = ['points', 'hits'];
export const isScoreMode = (v: unknown): v is ScoreMode => v === 'points' || v === 'hits';

/** Welford's running mean and sum of squared deviations. */
export interface Running {
  n: number;
  mean: number;
  m2: number;
}

export interface SessionStats {
  scored: number;
  hits: number;
  scoreSum: number;
  /** Consecutive hits now. */
  streak: number;
  bestStreak: number;
  left: SideCounts;
  right: SideCounts;
  /** Vertical offset of each peak from its target's center, px (negative is above it). */
  dyPx: Running;
}

export function emptyStats(): SessionStats {
  return {
    scored: 0,
    hits: 0,
    scoreSum: 0,
    streak: 0,
    bestStreak: 0,
    left: { scored: 0, hits: 0, score: 0 },
    right: { scored: 0, hits: 0, score: 0 },
    dyPx: { n: 0, mean: 0, m2: 0 },
  };
}

function addSide(counts: SideCounts, hit: boolean, score: number): SideCounts {
  return {
    scored: counts.scored + 1,
    hits: counts.hits + (hit ? 1 : 0),
    score: counts.score + score,
  };
}

function addSample(run: Running, x: number): Running {
  const n = run.n + 1;
  const delta = x - run.mean;
  const mean = run.mean + delta / n;
  return { n, mean, m2: run.m2 + delta * (x - mean) };
}

/** The stats after one more scored peak. Returns new totals; the argument is not changed. */
export function addResult(stats: SessionStats, result: HitResult): SessionStats {
  const streak = result.hit ? stats.streak + 1 : 0;
  const side: Side = result.side;
  return {
    scored: stats.scored + 1,
    hits: stats.hits + (result.hit ? 1 : 0),
    scoreSum: stats.scoreSum + result.score,
    streak,
    bestStreak: Math.max(stats.bestStreak, streak),
    left: side === 'left' ? addSide(stats.left, result.hit, result.score) : stats.left,
    right: side === 'right' ? addSide(stats.right, result.hit, result.score) : stats.right,
    dyPx: Number.isFinite(result.dyPx) ? addSample(stats.dyPx, result.dyPx) : stats.dyPx,
  };
}

export interface SideSummary {
  scored: number;
  hits: number;
  score: number;
  /** hits / scored, or null before the first throw on this side. */
  accuracy: number | null;
}

export interface StatsSummary {
  scored: number;
  hits: number;
  misses: number;
  /** hits / scored in 0–1, or null before the first throw. */
  accuracy: number | null;
  /** Mean score with a miss as 0, or null before the first throw. */
  meanScore: number | null;
  /** The points so far: the sum of every throw's score (a miss adds 0). */
  totalScore: number;
  streak: number;
  bestStreak: number;
  left: SideSummary;
  right: SideSummary;
  /** Sample standard deviation of the peak height offset, px; null under 2 throws. */
  heightStdPx: number | null;
  /** Mean peak height offset from the target center, px (negative is above it); null before the first throw. */
  heightBiasPx: number | null;
}

function summarizeSide(c: SideCounts): SideSummary {
  return { ...c, accuracy: c.scored > 0 ? c.hits / c.scored : null };
}

export function summarize(stats: SessionStats): StatsSummary {
  return {
    scored: stats.scored,
    hits: stats.hits,
    misses: stats.scored - stats.hits,
    accuracy: stats.scored > 0 ? stats.hits / stats.scored : null,
    meanScore: stats.scored > 0 ? stats.scoreSum / stats.scored : null,
    totalScore: stats.scoreSum,
    streak: stats.streak,
    bestStreak: stats.bestStreak,
    left: summarizeSide(stats.left),
    right: summarizeSide(stats.right),
    heightStdPx: stats.dyPx.n >= 2 ? Math.sqrt(stats.dyPx.m2 / (stats.dyPx.n - 1)) : null,
    heightBiasPx: stats.dyPx.n >= 1 ? stats.dyPx.mean : null,
  };
}
