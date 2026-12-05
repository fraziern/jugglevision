/** The dashboard's numbers (SPEC 5.8): score, spread, change over time and tempo. */
import { formatClock } from '../../game/drill';
import type { Side } from '../../game/hits';
import {
  firstAndLastThird,
  sideSpread,
  type PreviousRounds,
  type Tempo,
} from '../../game/roundMetrics';
import type { RoundThrow } from '../../game/roundLog';
import type { ScoreMode, SideSummary, StatsSummary } from '../../game/stats';
import { scoreboardText } from '../statsPanel';
import { el } from './dom';

export interface MetricsData {
  throws: readonly RoundThrow[];
  endSec: number;
  /** How long the round ran on the clock, in seconds. */
  durationSec: number;
  summary: StatsSummary;
  mode: ScoreMode;
  mirrored: boolean;
  /** The video-space side of the circle drawn on the left, and of the one on the right. */
  sides: readonly [Side, Side];
  previous: PreviousRounds | null;
  tempo: Tempo;
}

const percent = (v: number | null): string => (v === null ? '–' : `${(100 * v).toFixed(0)}%`);
const whole = (v: number | null): string => (v === null ? '–' : v.toFixed(0));
const radii = (v: number | null): string => (v === null ? '–' : `±${v.toFixed(2)}`);

/** The change from `before` to `now` as a signed number, '' when either is missing. */
export function changeText(
  now: number | null,
  before: number | null,
  scale = 1,
  unit = '',
): string {
  if (now === null || before === null) return '';
  const d = Math.round((now - before) * scale);
  return `${d > 0 ? '+' : d < 0 ? '−' : '±'}${String(Math.abs(d))}${unit}`;
}

function table(head: readonly string[], rows: readonly (readonly string[])[]): HTMLTableElement {
  const node = el('table', undefined, 'dash-table mono');
  const headRow = node.createTHead().insertRow();
  for (const h of head) headRow.append(el('th', h));
  const body = node.createTBody();
  for (const [label, ...cells] of rows) {
    const row = body.insertRow();
    row.append(el('th', label));
    for (const c of cells) row.insertCell().textContent = c;
  }
  return node;
}

function block(title: string, ...children: Node[]): HTMLElement {
  const node = el('section', undefined, 'dash-block');
  node.append(el('h3', title), ...children);
  return node;
}

function scoreBlock(data: MetricsData): HTMLElement {
  const { summary, mode, sides } = data;
  const headline = el('p', undefined, 'dash-headline');
  headline.append(
    el('strong', String(scoreboardText(summary, mode, data.mirrored).value)),
    el('span', mode === 'hits' ? ' hits' : ' points', 'muted'),
  );
  const line = el(
    'p',
    `${formatClock(Math.round(data.durationSec))} · best streak ${String(summary.bestStreak)}`,
    'muted mono',
  );
  const [left, right] = [summary[sides[0]], summary[sides[1]]];
  const meanScore = (s: SideSummary): number | null => (s.scored > 0 ? s.score / s.scored : null);
  return block(
    'Accuracy and score',
    headline,
    line,
    table(
      ['', 'all', 'left', 'right'],
      [
        ['throws', String(summary.scored), String(left.scored), String(right.scored)],
        ['hits', String(summary.hits), String(left.hits), String(right.hits)],
        ['accuracy', percent(summary.accuracy), percent(left.accuracy), percent(right.accuracy)],
        ['points', String(summary.totalScore), String(left.score), String(right.score)],
        ['mean score', whole(summary.meanScore), whole(meanScore(left)), whole(meanScore(right))],
      ],
    ),
  );
}

function spreadBlock(data: MetricsData): HTMLElement {
  const [left, right] = data.sides.map((side) => sideSpread(data.throws, side));
  return block(
    'Consistency (spread, target radii)',
    table(
      ['', 'left', 'right'],
      [
        ['height', radii(left?.upRadii ?? null), radii(right?.upRadii ?? null)],
        ['sideways', radii(left?.outRadii ?? null), radii(right?.outRadii ?? null)],
      ],
    ),
    el('p', 'Smaller is tighter.', 'muted dash-note'),
  );
}

function changeBlock(data: MetricsData): HTMLElement {
  const { first, last } = firstAndLastThird(data.throws, data.endSec);
  const thirds = table(
    ['', 'first third', 'last third', 'change'],
    [
      ['throws', String(first.throws), String(last.throws), ''],
      [
        'accuracy',
        percent(first.accuracy),
        percent(last.accuracy),
        changeText(last.accuracy, first.accuracy, 100, ' pts'),
      ],
      [
        'mean score',
        whole(first.meanScore),
        whole(last.meanScore),
        changeText(last.meanScore, first.meanScore),
      ],
      ['spread', radii(first.spreadRadii), radii(last.spreadRadii), ''],
    ],
  );
  const { previous, summary } = data;
  if (previous === null) {
    return block(
      'Change over time',
      thirds,
      el('p', 'No earlier round of this length and level to compare with.', 'muted dash-note'),
    );
  }
  const rows: string[][] = [
    [
      'accuracy',
      percent(summary.accuracy),
      percent(previous.accuracy),
      changeText(summary.accuracy, previous.accuracy, 100, ' pts'),
    ],
    [
      'mean score',
      whole(summary.meanScore),
      whole(previous.meanScore),
      changeText(summary.meanScore, previous.meanScore),
    ],
    [
      'best streak',
      String(summary.bestStreak),
      previous.bestStreak.toFixed(1),
      changeText(summary.bestStreak, previous.bestStreak),
    ],
  ];
  if (previous.points !== null) {
    rows.unshift([
      'points',
      String(summary.totalScore),
      whole(previous.points),
      changeText(summary.totalScore, previous.points),
    ]);
  }
  const of =
    previous.rounds === 1 ? '1 earlier round' : `${String(previous.rounds)} earlier rounds`;
  return block(
    'Change over time',
    thirds,
    el('p', `Against the average of ${of} of this length and level:`, 'muted dash-note'),
    table(['', 'this', 'earlier', 'change'], rows),
  );
}

function tempoBlock(tempo: Tempo): HTMLElement {
  const range =
    tempo.minBpm === null || tempo.maxBpm === null
      ? '–'
      : `${tempo.minBpm.toFixed(0)}–${tempo.maxBpm.toFixed(0)}`;
  return block(
    'Tempo (a peak is a beat)',
    table(
      ['', 'BPM'],
      [
        ['average', whole(tempo.averageBpm)],
        ['range', range],
      ],
    ),
    el('p', 'Pauses and drops are left out.', 'muted dash-note'),
  );
}

export function renderMetrics(root: HTMLElement, data: MetricsData): void {
  root.replaceChildren(
    scoreBlock(data),
    tempoBlock(data.tempo),
    spreadBlock(data),
    changeBlock(data),
  );
}
