/**
 * The round dashboard (SPEC 5.8): the peaks on a still, the numbers beside them and the time series
 * across the bottom.
 */
import type { RoundRecord } from '../../game/history';
import type { Side } from '../../game/hits';
import type { RoundThrow } from '../../game/roundLog';
import { previousRounds, tempoOf } from '../../game/roundMetrics';
import type { ScoreMode, StatsSummary } from '../../game/stats';
import type { TargetPair } from '../../game/targets';
import { screenSide } from '../statsPanel';
import { el } from './dom';
import { renderMetrics } from './metricsView';
import { renderScatter } from './scatterView';
import { renderSeries } from './seriesView';

export interface DashboardData {
  throws: readonly RoundThrow[];
  /** Seconds of footage the round covered. */
  endSec: number;
  /** How long the round ran on the clock, in seconds. */
  durationSec: number;
  /** The length it was set to, 0 for an untimed run. */
  plannedSec: number;
  difficulty: RoundRecord['difficulty'];
  /** The saved rounds from before this one. */
  history: readonly RoundRecord[];
  summary: StatsSummary;
  mode: ScoreMode;
  mirrored: boolean;
  targets: TargetPair | null;
  frame: { widthPx: number; heightPx: number };
  stillUrl: string | null;
}

export class Dashboard {
  private drawSeries: (() => void) | null = null;
  private readonly observer: ResizeObserver | null;

  /** `root` is the dashboard's body; it must be on screen (not `hidden`) when `show` is called. */
  constructor(private readonly root: HTMLElement) {
    this.observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.drawSeries?.());
  }

  show(data: DashboardData): void {
    const endSec = Math.max(1, data.endSec, ...data.throws.map((t) => t.tSec));
    const sides: readonly [Side, Side] = [
      screenSide('left', data.mirrored),
      screenSide('right', data.mirrored),
    ];
    const tempo = tempoOf(data.throws);
    const scatter = el('section', undefined, 'dash-panel dash-peaks');
    const metrics = el('div', undefined, 'dash-panel dash-metrics');
    const series = el('section', undefined, 'dash-panel dash-series');
    this.root.replaceChildren(scatter, metrics, series);
    renderScatter(scatter, { ...data, endSec });
    renderMetrics(metrics, {
      ...data,
      endSec,
      sides,
      tempo,
      previous: previousRounds(data.history, data.plannedSec, data.difficulty, data.durationSec),
    });
    this.drawSeries = renderSeries(series, { throws: data.throws, endSec, tempo, sides });
    this.observer?.disconnect();
    this.observer?.observe(series);
    this.drawSeries();
    this.root.scrollTop = 0;
  }

  /** Drops the charts (and the still) once the dashboard is closed. */
  clear(): void {
    this.observer?.disconnect();
    this.drawSeries = null;
    this.root.replaceChildren();
  }
}
