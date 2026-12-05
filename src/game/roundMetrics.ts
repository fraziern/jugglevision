/**
 * The round dashboard's numbers (SPEC 5.8). Pure: no DOM, no clock. Totals, accuracy and streaks
 * come from `game/stats.ts`; here are the spread, the change over the round and against earlier
 * rounds, and the tempo.
 */
import type { RoundRecord } from './history';
import type { Side } from './hits';
import type { RoundThrow } from './roundLog';

const mean = (values: readonly number[]): number | null =>
  values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;

/** Sample standard deviation; null under 2 values. */
export function sampleSd(values: readonly number[]): number | null {
  const m = mean(values);
  if (m === null || values.length < 2) return null;
  return Math.sqrt(values.reduce((a, v) => a + (v - m) ** 2, 0) / (values.length - 1));
}

export interface Spread {
  /** SD of the height offset, in target radii. */
  upRadii: number | null;
  /** SD of the sideways offset, in target radii. */
  outRadii: number | null;
}

export function sideSpread(throws: readonly RoundThrow[], side: Side): Spread {
  const own = throws.filter((t) => t.side === side);
  return {
    upRadii: sampleSd(own.map((t) => t.upRadii)),
    outRadii: sampleSd(own.map((t) => t.outRadii)),
  };
}

export interface Portion {
  throws: number;
  accuracy: number | null;
  meanScore: number | null;
  /**
   * How tightly the peaks cluster, in target radii: the root of the summed height and sideways
   * variances, each side about its own mean (so the two sides' different biases do not count).
   * Null without a side that has 2 throws.
   */
  spreadRadii: number | null;
}

function pooledSpread(throws: readonly RoundThrow[]): number | null {
  let sumSq = 0;
  let freedom = 0;
  for (const side of ['left', 'right'] as const) {
    const own = throws.filter((t) => t.side === side);
    if (own.length < 2) continue;
    const { upRadii, outRadii } = sideSpread(own, side);
    sumSq += ((upRadii ?? 0) ** 2 + (outRadii ?? 0) ** 2) * (own.length - 1);
    freedom += own.length - 1;
  }
  return freedom > 0 ? Math.sqrt(sumSq / freedom) : null;
}

function portion(throws: readonly RoundThrow[]): Portion {
  return {
    throws: throws.length,
    accuracy: mean(throws.map((t) => (t.hit ? 1 : 0))),
    meanScore: mean(throws.map((t) => t.score)),
    spreadRadii: pooledSpread(throws),
  };
}

/** The throws in the first and the last third of the round's time. */
export function firstAndLastThird(
  throws: readonly RoundThrow[],
  endSec: number,
): { first: Portion; last: Portion } {
  return {
    first: portion(throws.filter((t) => t.tSec < endSec / 3)),
    last: portion(throws.filter((t) => t.tSec >= (2 * endSec) / 3)),
  };
}

/** A gap longer than this many median gaps is a pause, a drop or a missed peak: not a beat. */
export const pauseGapFactor = 1.75;
/** Peaks closer together than this are one beat (two balls thrown together). */
export const sameBeatSec = 0.1;
/** Gaps in the rolling tempo. */
export const tempoWindow = 6;

export interface TempoPoint {
  tSec: number;
  bpm: number;
  /** Points in different runs have a left-out gap between them. */
  run: number;
}

export interface Tempo {
  /** Beats (peaks) per minute over every counted gap; null without one. */
  averageBpm: number | null;
  minBpm: number | null;
  maxBpm: number | null;
  /** The rolling tempo; empty when no run has `tempoWindow` gaps. */
  series: TempoPoint[];
}

export function tempoOf(throws: readonly RoundThrow[]): Tempo {
  const beats: RoundThrow[] = [];
  for (const t of [...throws].sort((a, b) => a.tSec - b.tSec)) {
    const last = beats[beats.length - 1];
    if (last?.segment !== t.segment || t.tSec - last.tSec >= sameBeatSec) beats.push(t);
  }
  const gaps: ({ fromSec: number; toSec: number } | null)[] = [];
  for (let i = 1; i < beats.length; i++) {
    const a = beats[i - 1];
    const b = beats[i];
    if (a === undefined || b === undefined) continue;
    gaps.push(a.segment === b.segment ? { fromSec: a.tSec, toSec: b.tSec } : null);
  }
  const lengths = gaps.flatMap((g) => (g === null ? [] : [g.toSec - g.fromSec]));
  lengths.sort((a, b) => a - b);
  const mid = lengths.length >> 1;
  const median =
    lengths.length % 2 === 1
      ? (lengths[mid] ?? 0)
      : ((lengths[mid - 1] ?? 0) + (lengths[mid] ?? 0)) / 2;

  const runs: { fromSec: number; toSec: number }[][] = [[]];
  for (const g of gaps) {
    if (g !== null && g.toSec - g.fromSec <= pauseGapFactor * median)
      runs[runs.length - 1]?.push(g);
    else runs.push([]);
  }
  let count = 0;
  let totalSec = 0;
  const series: TempoPoint[] = [];
  runs.forEach((run, runIndex) => {
    for (const g of run) {
      count++;
      totalSec += g.toSec - g.fromSec;
    }
    for (let i = 0; i + tempoWindow <= run.length; i++) {
      const fromSec = run[i]?.fromSec ?? 0;
      const toSec = run[i + tempoWindow - 1]?.toSec ?? 0;
      if (!(toSec > fromSec)) continue;
      series.push({
        tSec: (fromSec + toSec) / 2,
        bpm: (60 * tempoWindow) / (toSec - fromSec),
        run: runIndex,
      });
    }
  });
  const bpms = series.map((p) => p.bpm);
  return {
    averageBpm: totalSec > 0 ? (60 * count) / totalSec : null,
    minBpm: bpms.length > 0 ? Math.min(...bpms) : null,
    maxBpm: bpms.length > 0 ? Math.max(...bpms) : null,
    series,
  };
}

/** How many earlier rounds of the same kind a round is compared with. */
export const comparedRounds = 5;

export interface PreviousRounds {
  rounds: number;
  /** Null for untimed runs and rounds cut short: their lengths differ, so their totals say nothing. */
  points: number | null;
  accuracy: number | null;
  meanScore: number | null;
  bestStreak: number;
}

/** A timed round that ran at least this share of its length counts as a full one. */
const fullRoundFrac = 0.95;
const ranInFull = (durationSec: number, plannedSec: number): boolean =>
  durationSec >= fullRoundFrac * plannedSec;

/**
 * The mean of the newest earlier rounds (oldest first) of the same length and level; null for none.
 * Rounds ended early are left out, and `durationSec` is how long this one ran: cut short, its
 * points are not compared.
 */
export function previousRounds(
  history: readonly RoundRecord[],
  plannedSec: number,
  difficulty: RoundRecord['difficulty'],
  durationSec: number,
): PreviousRounds | null {
  const like = history
    .filter((r) => r.plannedSec === plannedSec && r.difficulty === difficulty && r.throws > 0)
    .filter((r) => ranInFull(r.durationSec, plannedSec))
    .slice(-comparedRounds);
  if (like.length === 0) return null;
  return {
    rounds: like.length,
    points:
      plannedSec === 0 || !ranInFull(durationSec, plannedSec)
        ? null
        : mean(like.map((r) => r.points)),
    accuracy: mean(like.map((r) => r.hits / r.throws)),
    meanScore: mean(like.map((r) => r.points / r.throws)),
    bestStreak: mean(like.map((r) => r.bestStreak)) ?? 0,
  };
}
