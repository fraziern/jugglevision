/** Pure helpers for the detector benchmark page (SPEC 1.4). */

export interface Summary {
  n: number;
  mean: number;
  /** 95th percentile (nearest rank). */
  p95: number;
}

export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) return { n: 0, mean: Number.NaN, p95: Number.NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  const rank = Math.ceil(0.95 * sorted.length) - 1;
  return { n: sorted.length, mean, p95: sorted[Math.max(0, rank)] ?? Number.NaN };
}

/**
 * n frame times spread evenly over the clip after skipSec (the clip's still start), each
 * in the middle of its slice so none lands on the very last frame.
 */
export function sampleTimes(durationSec: number, n: number, skipSec = 0): number[] {
  const start = Math.min(skipSec, durationSec);
  const span = durationSec - start;
  if (n <= 0 || span <= 0) return [];
  return Array.from({ length: n }, (_, i) => start + ((i + 0.5) * span) / n);
}

export interface BenchRow {
  model: string;
  backend: string;
  gpu: string | null;
  initMs: number;
  modelMs: Summary;
  roundTripMs: Summary;
  ballsPerFrame: number;
  boxesPerFrame: number;
}

/** A number for the results table, or '–' when there is none (NaN: no frames). */
export const fmt = (v: number, digits = 1): string =>
  Number.isFinite(v) ? v.toFixed(digits) : '–';

/** Detections per second at this round trip (one in flight at a time), rounded down. */
export function detectionsPerSec(roundTripMs: number): number {
  return roundTripMs > 0 ? Math.floor(1000 / roundTripMs) : 0;
}

/** Results as a Markdown table, ready to paste into SPEC.md. */
export function markdownTable(rows: readonly BenchRow[]): string {
  const head =
    '| Model | Backend | GPU | Init ms | Model ms (mean / p95) | Round trip ms (mean / p95) | Detections/s | Balls/frame | Boxes/frame |\n' +
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const lines = rows.map(
    (r) =>
      `| ${r.model} | ${r.backend} | ${r.gpu ?? '–'} | ${fmt(r.initMs, 0)} | ` +
      `${fmt(r.modelMs.mean)} / ${fmt(r.modelMs.p95)} | ` +
      `${fmt(r.roundTripMs.mean)} / ${fmt(r.roundTripMs.p95)} | ` +
      `${String(detectionsPerSec(r.roundTripMs.mean))} | ${fmt(r.ballsPerFrame, 2)} | ${fmt(r.boxesPerFrame, 2)} |`,
  );
  return [head, ...lines].join('\n');
}
