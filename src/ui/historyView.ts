import { formatClock } from '../game/drill';
import { accuracyOf, summarizeHistory, type RoundRecord } from '../game/history';
import { presetLabels } from '../game/presets';

/** How many of the newest rounds the chart and the table show. */
export const shownRounds = 30;
const chart = { widthPx: 320, heightPx: 64, padPx: 4 } as const;

/**
 * The points of each round as chart coordinates, oldest left. The vertical scale starts at 0 so the
 * line's height means something; with a single round it is a point in the middle.
 */
export function sparklinePoints(
  values: readonly number[],
  widthPx: number = chart.widthPx,
  heightPx: number = chart.heightPx,
  padPx: number = chart.padPx,
): [number, number][] {
  if (values.length === 0) return [];
  const top = Math.max(...values, 1);
  const innerW = widthPx - 2 * padPx;
  const innerH = heightPx - 2 * padPx;
  return values.map((v, i) => [
    padPx + (values.length === 1 ? innerW / 2 : (i / (values.length - 1)) * innerW),
    padPx + innerH * (1 - v / top),
  ]);
}

const pct = (a: number | null): string => (a === null ? '–' : `${String(Math.round(a * 100))}%`);
const signed = (n: number): string => `${n >= 0 ? '+' : '−'}${String(Math.round(Math.abs(n)))}`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

function chartSvg(points: readonly [number, number][]): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${String(chart.widthPx)} ${String(chart.heightPx)}`);
  svg.setAttribute('class', 'history-chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Points per round, oldest to newest');
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
  svg.append(line);
  for (const [x, y] of points) {
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', x.toFixed(1));
    dot.setAttribute('cy', y.toFixed(1));
    dot.setAttribute('r', '2.5');
    svg.append(dot);
  }
  return svg;
}

/** Fills `root` with the history: the totals and trend, a points chart and the newest rounds. */
export function renderHistory(root: HTMLElement, records: readonly RoundRecord[]): void {
  root.replaceChildren();
  const summary = summarizeHistory(records);
  if (summary === null) {
    root.append(el('p', 'No rounds yet. Finish a round and it is saved here.', 'muted'));
    return;
  }
  const facts = el('dl', undefined, 'drill-rows mono');
  const add = (label: string, value: string): void => {
    facts.append(el('dt', label), el('dd', value));
  };
  add('rounds', String(summary.rounds));
  add('best', String(summary.bestPoints));
  add('average', String(Math.round(summary.meanPoints)));
  add('accuracy', pct(summary.meanAccuracy));
  add(
    'last 5 vs before',
    summary.pointsTrend === null
      ? '–'
      : `${String(Math.round(summary.recentPoints))} (${signed(summary.pointsTrend)})`,
  );
  root.append(facts);

  const recent = records.slice(-shownRounds);
  root.append(chartSvg(sparklinePoints(recent.map((r) => r.points))));

  const table = el('table', undefined, 'history-table mono');
  const head = table.createTHead().insertRow();
  for (const h of ['when', 'length', 'level', 'points', 'hit', 'streak']) {
    head.append(el('th', h));
  }
  const body = table.createTBody();
  for (const r of [...recent].reverse()) {
    const row = body.insertRow();
    const acc = accuracyOf(r);
    const cells = [
      new Date(r.endedAtMs).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
      r.plannedSec === 0
        ? `${formatClock(Math.round(r.durationSec))} (open)`
        : formatClock(r.plannedSec),
      presetLabels[r.difficulty],
      String(r.points),
      `${String(r.hits)}/${String(r.throws)} ${pct(acc)}`,
      String(r.bestStreak),
    ];
    for (const c of cells) row.insertCell().textContent = c;
  }
  root.append(table);
}
