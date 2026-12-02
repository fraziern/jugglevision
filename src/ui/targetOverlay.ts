import type { TargetPair } from '../game/targets';
import type { OverlayView } from './videoCanvas';

/**
 * Draws the two target circles. A VideoCanvas overlay in unmirrored video pixels, so mirroring the
 * display flips them with the picture. `draggable` adds a center dot as the grab hint.
 */
export function drawTargets(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  pair: TargetPair,
  draggable: boolean,
): void {
  const lineWidth = Math.max(2, view.heightPx / 240);
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([]);
  for (const c of [pair.left, pair.right]) {
    ctx.fillStyle = 'rgb(255 190 60 / 18%)';
    ctx.strokeStyle = '#ffbe3c';
    ctx.beginPath();
    ctx.arc(c.xPx, c.yPx, c.radiusPx, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    if (draggable) {
      ctx.fillStyle = '#ffbe3c';
      ctx.beginPath();
      ctx.arc(c.xPx, c.yPx, lineWidth * 1.5, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}
