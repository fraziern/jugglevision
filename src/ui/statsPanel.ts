import { formatClock } from '../game/drill';
import type { Side } from '../game/hits';
import type { ScoreMode, SideSummary, StatsSummary } from '../game/stats';

/**
 * The side as drawn. `Side` is video-space; the mirrored display (the default) draws video-left on
 * the right, so the panel labels the sides by where they are on screen, not by the video's.
 * Mirroring is its own inverse, so this maps both ways.
 */
export function screenSide(side: Side, mirrored: boolean): Side {
  if (!mirrored) return side;
  return side === 'left' ? 'right' : 'left';
}

const percent = (v: number | null): string => (v === null ? '–' : `${(100 * v).toFixed(0)}%`);

function sideText(s: SideSummary): string {
  return s.scored === 0 ? '–' : `${String(s.hits)}/${String(s.scored)} (${percent(s.accuracy)})`;
}

/** The panel's label/value rows. The "left" and "right" rows are the sides on screen. */
export function statsRows(summary: StatsSummary, mirrored: boolean): [string, string][] {
  // The video-space summary for the circle drawn on the left of the picture, and on the right.
  const onScreen = (side: Side): SideSummary => summary[screenSide(side, mirrored)];
  const spread = summary.heightStdPx === null ? '–' : `±${summary.heightStdPx.toFixed(0)} px`;
  const bias =
    summary.heightBiasPx === null
      ? '–'
      : `${summary.heightBiasPx > 0 ? '+' : ''}${summary.heightBiasPx.toFixed(0)} px (+ is lower)`;
  return [
    [
      'throws',
      `${String(summary.scored)} (${String(summary.hits)} hit, ${String(summary.misses)} miss)`,
    ],
    ['accuracy', percent(summary.accuracy)],
    ['total score', String(summary.totalScore)],
    ['mean score', summary.meanScore === null ? '–' : summary.meanScore.toFixed(0)],
    ['streak', `${String(summary.streak)} (best ${String(summary.bestStreak)})`],
    ['left circle', sideText(onScreen('left'))],
    ['right circle', sideText(onScreen('right'))],
    ['height spread', spread],
    ['height offset', bias],
  ];
}

/** The corner score (SPEC 6.4): the number, the left/right breakout as drawn, and the detail line. */
export function scoreboardText(
  summary: StatsSummary,
  mode: ScoreMode,
  mirrored: boolean,
): { value: number; breakout: string; detail: string } {
  const count = (s: SideSummary): number => (mode === 'hits' ? s.hits : s.score);
  const onScreen = (side: Side): SideSummary => summary[screenSide(side, mirrored)];
  const value = mode === 'hits' ? summary.hits : summary.totalScore;
  return {
    value,
    breakout: `L ${String(count(onScreen('left')))} · R ${String(count(onScreen('right')))}`,
    detail:
      summary.scored === 0
        ? ''
        : `${String(summary.hits)}/${String(summary.scored)} hit · streak ${String(summary.streak)}`,
  };
}

/** The end-of-round card (SPEC 5.4): the score by the chosen mode, then the round's numbers. */
export function drillSummaryRows(
  summary: StatsSummary,
  mode: ScoreMode,
  mirrored: boolean,
  totalSec = 0,
): [string, string][] {
  const board = scoreboardText(summary, mode, mirrored);
  const rows = Object.fromEntries(statsRows(summary, mirrored));
  return [
    [mode === 'hits' ? 'hits' : 'points', String(board.value)],
    ['time', formatClock(Math.round(totalSec))],
    ['throws', rows['throws'] ?? '–'],
    ['accuracy', rows['accuracy'] ?? '–'],
    ['best streak', String(summary.bestStreak)],
    ['left circle', rows['left circle'] ?? '–'],
    ['right circle', rows['right circle'] ?? '–'],
  ];
}

/** Aligned "label  value" lines, as the HUD writes them. */
export function formatRows(rows: readonly (readonly [string, string])[]): string {
  const width = Math.max(0, ...rows.map(([label]) => label.length));
  return rows.map(([label, value]) => `${label.padEnd(width)}  ${value}`).join('\n');
}
