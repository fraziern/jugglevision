/**
 * Every peak of the round on a dimmed still, colored by when it happened (SPEC 5.8). The data stays
 * in unmirrored video pixels; mirroring is one transform on the drawn group.
 */
import { formatClock } from '../../game/drill';
import type { Side } from '../../game/hits';
import type { RoundThrow } from '../../game/roundLog';
import type { TargetPair } from '../../game/targets';
import { screenSide } from '../statsPanel';
import { cropRect, timeColor, timeGradient } from './chartMath';
import { el, svgEl } from './dom';

export interface ScatterData {
  throws: readonly RoundThrow[];
  endSec: number;
  targets: TargetPair | null;
  frame: { widthPx: number; heightPx: number };
  /** A data URL of the frame at the start of the round, or null for a plain background. */
  stillUrl: string | null;
  mirrored: boolean;
}

export const offsetText = (t: RoundThrow): string =>
  `${Math.abs(t.upRadii).toFixed(1)} ${t.upRadii >= 0 ? 'high' : 'low'}, ` +
  `${Math.abs(t.outRadii).toFixed(1)} ${t.outRadii >= 0 ? 'wide' : 'narrow'} (radii)`;

export const sideName = (side: Side, mirrored: boolean): string =>
  screenSide(side, mirrored) === 'left' ? 'left' : 'right';

function plot(data: ScatterData): SVGSVGElement {
  const { frame, targets, mirrored } = data;
  const crop = cropRect(data.throws, targets, frame.widthPx, frame.heightPx);
  const viewX = mirrored ? frame.widthPx - crop.x - crop.w : crop.x;
  const svg = svgEl('svg', {
    viewBox: `${String(viewX)} ${String(crop.y)} ${String(crop.w)} ${String(crop.h)}`,
    class: 'dash-scatter',
    role: 'img',
    'aria-label': 'Throw peaks on the picture, lighter early in the round and darker later',
  });
  const group = svgEl(
    'g',
    mirrored ? { transform: `translate(${String(frame.widthPx)} 0) scale(-1 1)` } : {},
  );
  const size = { width: frame.widthPx, height: frame.heightPx };
  group.append(svgEl('rect', { ...size, class: 'dash-backdrop' }));
  if (data.stillUrl !== null) {
    group.append(svgEl('image', { ...size, href: data.stillUrl, class: 'dash-still' }));
  }
  if (targets !== null) {
    const centerPx = (targets.left.xPx + targets.right.xPx) / 2;
    group.append(
      svgEl('line', { x1: centerPx, x2: centerPx, y1: 0, y2: frame.heightPx, class: 'dash-guide' }),
    );
  }
  // Oldest first, so later throws lie on top.
  for (const t of [...data.throws].sort((a, b) => a.tSec - b.tSec)) {
    const dot = svgEl('circle', {
      cx: t.xPx,
      cy: t.yPx,
      r: crop.w * 0.007,
      fill: timeColor(t.tSec / data.endSec),
      class: 'dash-dot',
    });
    dot.append(
      svgEl(
        'title',
        {},
        `${formatClock(Math.floor(t.tSec))} · ${sideName(t.side, mirrored)} · ` +
          `${t.hit ? `hit ${String(t.score)}` : 'miss'} · ${offsetText(t)}`,
      ),
    );
    group.append(dot);
  }
  // Over the dots, so a thick cluster cannot hide the circle it was aimed at.
  for (const c of targets === null ? [] : [targets.left, targets.right]) {
    group.append(svgEl('circle', { cx: c.xPx, cy: c.yPx, r: c.radiusPx, class: 'dash-target' }));
    group.append(svgEl('circle', { cx: c.xPx, cy: c.yPx, r: crop.w * 0.0025, class: 'dash-pin' }));
  }
  svg.append(group);
  return svg;
}

export function renderScatter(root: HTMLElement, data: ScatterData): void {
  const legend = el('div', undefined, 'dash-time-legend mono');
  const bar = el('span', undefined, 'dash-ramp');
  bar.style.background = timeGradient();
  legend.append(
    el('span', 'start 0:00'),
    bar,
    el('span', `${formatClock(Math.round(data.endSec))} end`),
  );
  const holder = el('div', undefined, 'dash-plot');
  holder.append(plot(data));
  if (data.throws.length === 0)
    holder.append(el('p', 'No scored throws this round.', 'dash-empty'));
  root.replaceChildren(el('h3', 'Peaks'), legend, holder);
}
