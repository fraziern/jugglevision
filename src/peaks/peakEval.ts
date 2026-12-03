/**
 * Scores the app's peaks against hand-marked ground truth (SPEC 3.8). Pure: no files, no DOM.
 *
 * Ground truth (`PeakLabel`, SPEC 3.7) covers a stretch of a clip: every apex between the first
 * and last mark was marked. So only the app's peaks inside that stretch are judged, and one the
 * labels don't match there is "extra". A label and a peak are the same throw when their times and
 * positions are close; each matches at most once, closest pairs first.
 *
 * Peak error is the distance in the image between the marked ball center and the app's peak
 * position, reported in pixels and in ball diameters (the unit SPEC 3.8 states its target in).
 */
import type { PeakLabel } from './peakLabels';

/** A peak the app reported (a `p` record of its track log). */
export interface FoundPeak {
  tSec: number;
  xPx: number;
  yPx: number;
  /** What scoring did with it: hit, miss, low, off. */
  outcome: string;
}

export interface MatchOptions {
  /** A label and a peak further apart in time than this are different throws. */
  maxDtSec: number;
  /** ... or further apart in the image than this. */
  maxDistPx: number;
}

export interface Match {
  label: PeakLabel;
  found: FoundPeak;
  distPx: number;
  /** found − label, seconds (positive: the app's apex is later). */
  dtSec: number;
}

export interface PeakEval {
  /** The stretch judged: first to last mark. */
  fromSec: number;
  toSec: number;
  matches: Match[];
  missed: PeakLabel[];
  extra: FoundPeak[];
}

/** Gates for a ball of `diameterPx`: a throw's apex is within 2.5 diameters and 0.15 s (marks are ~0.3 s apart). */
export function defaultMatchOptions(diameterPx: number): MatchOptions {
  return { maxDtSec: 0.15, maxDistPx: 2.5 * diameterPx };
}

export function evaluatePeaks(
  labels: readonly PeakLabel[],
  peaks: readonly FoundPeak[],
  opts: MatchOptions,
): PeakEval {
  const sorted = [...labels].sort((a, b) => a.tSec - b.tSec);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) {
    return { fromSec: 0, toSec: 0, matches: [], missed: [], extra: [] };
  }
  // A peak at the edge of the stretch can belong to a throw whose mark is just inside it.
  const inSpan = peaks.filter(
    (p) => p.tSec >= first.tSec - opts.maxDtSec && p.tSec <= last.tSec + opts.maxDtSec,
  );
  const pairs: { cost: number; li: number; pi: number }[] = [];
  sorted.forEach((label, li) => {
    inSpan.forEach((found, pi) => {
      const dt = Math.abs(found.tSec - label.tSec);
      const dist = Math.hypot(found.xPx - label.xPx, found.yPx - label.yPx);
      if (dt <= opts.maxDtSec && dist <= opts.maxDistPx) {
        pairs.push({ cost: dist / opts.maxDistPx + dt / opts.maxDtSec, li, pi });
      }
    });
  });
  pairs.sort((a, b) => a.cost - b.cost);
  const labelUsed = new Set<number>();
  const peakUsed = new Set<number>();
  const matches: Match[] = [];
  for (const { li, pi } of pairs) {
    const label = sorted[li];
    const found = inSpan[pi];
    if (label === undefined || found === undefined) continue;
    if (labelUsed.has(li) || peakUsed.has(pi)) continue;
    labelUsed.add(li);
    peakUsed.add(pi);
    matches.push({
      label,
      found,
      distPx: Math.hypot(found.xPx - label.xPx, found.yPx - label.yPx),
      dtSec: found.tSec - label.tSec,
    });
  }
  matches.sort((a, b) => a.label.tSec - b.label.tSec);
  return {
    fromSec: first.tSec,
    toSec: last.tSec,
    matches,
    missed: sorted.filter((_, li) => !labelUsed.has(li)),
    // Extra: in the stretch itself (not the matching margin) and matched to no mark.
    extra: inSpan.filter(
      (p, pi) => !peakUsed.has(pi) && p.tSec >= first.tSec && p.tSec <= last.tSec,
    ),
  };
}

function percentile(sortedValues: readonly number[], q: number): number {
  if (sortedValues.length === 0) return Number.NaN;
  // Interpolated between the closest ranks: the median of an even count is the middle two's mean.
  const pos = q * (sortedValues.length - 1);
  const lo = Math.floor(pos);
  const a = sortedValues[lo] ?? Number.NaN;
  const b = sortedValues[Math.min(lo + 1, sortedValues.length - 1)] ?? a;
  return a + (b - a) * (pos - lo);
}

/** The numbers a run is compared by; small enough to save and diff run to run. */
export interface EvalSummary {
  labeled: number;
  matched: number;
  missed: number;
  extra: number;
  /** Position error, ball diameters (NaN with no matches). */
  meanErrDiameters: number;
  medianErrDiameters: number;
  p90ErrDiameters: number;
  meanErrPx: number;
  /** Mean |dt| of matched pairs, ms. */
  meanAbsDtMs: number;
  /** Of the matched peaks, how many scoring called a hit. */
  hits: number;
  /** matched / labeled, 0–1. */
  recall: number;
  /** SPEC 3.8's target, on the error alone: the mean peak error is at most one ball diameter. */
  passed: boolean;
}

export function summarizeEval(result: PeakEval, diameterPx: number): EvalSummary {
  const errs = result.matches.map((m) => m.distPx).sort((a, b) => a - b);
  const n = errs.length;
  const meanPx = n === 0 ? Number.NaN : errs.reduce((s, e) => s + e, 0) / n;
  const meanErrDiameters = meanPx / diameterPx;
  return {
    labeled: result.matches.length + result.missed.length,
    matched: n,
    missed: result.missed.length,
    extra: result.extra.length,
    meanErrDiameters,
    medianErrDiameters: percentile(errs, 0.5) / diameterPx,
    p90ErrDiameters: percentile(errs, 0.9) / diameterPx,
    meanErrPx: meanPx,
    meanAbsDtMs:
      n === 0 ? Number.NaN : (1000 * result.matches.reduce((s, m) => s + Math.abs(m.dtSec), 0)) / n,
    hits: result.matches.filter((m) => m.found.outcome === 'hit').length,
    recall: n / (result.matches.length + result.missed.length),
    passed: n > 0 && meanErrDiameters <= 1,
  };
}

const num = (v: number, digits: number): string => (Number.isNaN(v) ? '–' : v.toFixed(digits));

/** One line per number, with the change since the previous run when there is one. */
export function formatSummary(cur: EvalSummary, prev: EvalSummary | null): string[] {
  const delta = (
    c: number,
    p: number | null | undefined, // a NaN saved to JSON comes back as null
    digits: number,
    lowerIsBetter: boolean,
  ): string => {
    if (typeof p !== 'number' || Number.isNaN(c) || Number.isNaN(p) || c === p) return '';
    const d = c - p;
    const better = lowerIsBetter ? d < 0 : d > 0;
    return `   (${d > 0 ? '+' : ''}${d.toFixed(digits)} ${better ? 'better' : 'worse'})`;
  };
  const rows: [string, string][] = [
    ['marked peaks', String(cur.labeled)],
    ['matched', `${String(cur.matched)}${delta(cur.matched, prev?.matched, 0, false)}`],
    ['missed', `${String(cur.missed)}${delta(cur.missed, prev?.missed, 0, true)}`],
    ['extra', `${String(cur.extra)}${delta(cur.extra, prev?.extra, 0, true)}`],
    [
      'mean error',
      `${num(cur.meanErrDiameters, 2)} diameters (${num(cur.meanErrPx, 1)} px)${delta(cur.meanErrDiameters, prev?.meanErrDiameters, 2, true)}`,
    ],
    [
      'median / p90 error',
      `${num(cur.medianErrDiameters, 2)} / ${num(cur.p90ErrDiameters, 2)} diameters`,
    ],
    ['mean |time error|', `${num(cur.meanAbsDtMs, 1)} ms`],
    ['scored as hit', `${String(cur.hits)} of ${String(cur.matched)} matched`],
    [
      'recall',
      `${num(100 * cur.recall, 0)}%${delta(100 * cur.recall, 100 * (prev?.recall ?? Number.NaN), 0, false)}`,
    ],
    ['error target (mean ≤ 1 diameter)', cur.passed ? 'PASS' : 'FAIL'],
  ];
  const width = Math.max(...rows.map(([l]) => l.length));
  return rows.map(([l, v]) => `${l.padEnd(width)}  ${v}`);
}
