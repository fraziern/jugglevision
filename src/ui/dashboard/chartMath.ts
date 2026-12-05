/** The dashboard charts' pure helpers (SPEC 5.8): colors, the scatter crop and axis ranges. */
import type { TargetPair } from '../../game/targets';

/** Early to late: pale yellow to deep purple, getting steadily darker. */
const timeStops: readonly (readonly [number, number, number])[] = [
  [255, 243, 176],
  [253, 179, 71],
  [228, 85, 63],
  [160, 32, 110],
  [59, 15, 112],
];

/** The color of a moment `frac` (0–1, clamped) of the way through the round. */
export function timeColor(frac: number): string {
  const at = Math.min(1, Math.max(0, Number.isFinite(frac) ? frac : 0)) * (timeStops.length - 1);
  const i = Math.min(timeStops.length - 2, Math.floor(at));
  const a = timeStops[i] ?? [0, 0, 0];
  const b = timeStops[i + 1] ?? a;
  const mix = (k: 0 | 1 | 2): number => Math.round(a[k] + (b[k] - a[k]) * (at - i));
  return `rgb(${String(mix(0))}, ${String(mix(1))}, ${String(mix(2))})`;
}

/** The ramp as a CSS gradient, for the legend. */
export function timeGradient(): string {
  const stops = timeStops.map((_, i) => timeColor(i / (timeStops.length - 1)));
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

export interface Rect {
  xPx: number;
  yPx: number;
  widthPx: number;
  heightPx: number;
}

/** The least share of the frame's width the scatter shows. */
const minCropFrac = 0.35;
/** Margin on each side, as a share of the content's larger dimension. */
const cropMarginFrac = 0.15;

/**
 * The part of the frame the scatter shows (unmirrored video pixels): around the dots and the
 * targets with a margin, with the frame's shape, inside the frame. The whole frame when there is
 * nothing to show or it all needs the whole frame.
 */
export function cropRect(
  points: readonly { xPx: number; yPx: number }[],
  targets: TargetPair | null,
  widthPx: number,
  heightPx: number,
): Rect {
  const xs = points.map((p) => p.xPx);
  const ys = points.map((p) => p.yPx);
  for (const c of targets === null ? [] : [targets.left, targets.right]) {
    xs.push(c.xPx - c.radiusPx, c.xPx + c.radiusPx);
    ys.push(c.yPx - c.radiusPx, c.yPx + c.radiusPx);
  }
  if (xs.length === 0) return { xPx: 0, yPx: 0, widthPx, heightPx };
  const x1 = Math.min(...xs);
  const x2 = Math.max(...xs);
  const y1 = Math.min(...ys);
  const y2 = Math.max(...ys);
  const marginPx = cropMarginFrac * Math.max(x2 - x1, y2 - y1);
  const aspect = widthPx / heightPx;
  const cropWidthPx = Math.min(
    widthPx,
    Math.max(x2 - x1 + 2 * marginPx, (y2 - y1 + 2 * marginPx) * aspect, minCropFrac * widthPx),
  );
  const cropHeightPx = cropWidthPx / aspect;
  const inside = (v: number, max: number): number => Math.min(Math.max(v, 0), Math.max(0, max));
  return {
    xPx: inside((x1 + x2) / 2 - cropWidthPx / 2, widthPx - cropWidthPx),
    yPx: inside((y1 + y2) / 2 - cropHeightPx / 2, heightPx - cropHeightPx),
    widthPx: cropWidthPx,
    heightPx: cropHeightPx,
  };
}

/** The SVG viewBox showing `crop` of a frame drawn mirrored or not (the crop is unmirrored). */
export function viewBoxOf(crop: Rect, frameWidthPx: number, mirrored: boolean): string {
  const leftPx = mirrored ? frameWidthPx - crop.xPx - crop.widthPx : crop.xPx;
  return [leftPx, crop.yPx, crop.widthPx, crop.heightPx].map(String).join(' ');
}

/** The smallest and largest half-range of the offset graphs, in target radii. */
const minExtent = 1.5;
const maxExtent = 8;

/**
 * The half-range of the offset graphs: enough for 95% of the values (a stray throw is clamped to
 * the edge instead of flattening everything else), in half radii.
 */
export function offsetExtent(values: readonly number[]): number {
  const sorted = values.map(Math.abs).sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(0.95 * (sorted.length - 1))] ?? 0;
  return Math.min(maxExtent, Math.max(minExtent, Math.ceil(p95 * 1.1 * 2) / 2));
}

/** Round tick times for a time axis from 0 to `endSec`: at most `maxTicks` steps. */
export function timeTicks(endSec: number, maxTicks = 8): number[] {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step =
    steps.find((s) => endSec / s <= maxTicks) ?? Math.ceil(endSec / maxTicks / 600) * 600;
  const ticks: number[] = [];
  for (let t = 0; t <= endSec + 1e-6; t += step) ticks.push(t);
  return ticks;
}
