import type { TargetPair } from '../game/targets';
import type { OverlayView } from './videoCanvas';

/**
 * Draws the two target circles. A VideoCanvas overlay in unmirrored video pixels, so mirroring the
 * display flips them with the picture. `draggable` adds a center dot as the grab hint. `ringAlpha`
 * (0..1) fades the outline out during a timed round; the fill stays (a bit stronger) and the center
 * dot grows as it goes, so the target is still marked without the clutter.
 */
export function drawTargets(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  pair: TargetPair,
  draggable: boolean,
  ringAlpha = 1,
): void {
  const lineWidth = Math.max(2, view.heightPx / 240);
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([]);
  const alpha = Math.min(1, Math.max(0, ringAlpha));
  // The outline fades out during a timed round while the fill firms up and the center dot grows.
  const fillAlpha = 0.18 + 0.14 * (1 - alpha);
  const dotRadiusPx = lineWidth * (1.5 + 1.5 * (1 - alpha));
  for (const c of [pair.left, pair.right]) {
    ctx.fillStyle = `rgb(255 190 60 / ${String(fillAlpha)})`;
    ctx.beginPath();
    ctx.arc(c.xPx, c.yPx, c.radiusPx, 0, 2 * Math.PI);
    ctx.fill();
    if (alpha > 0) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffbe3c';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (draggable) {
      ctx.fillStyle = '#ffbe3c';
      ctx.beginPath();
      ctx.arc(c.xPx, c.yPx, dotRadiusPx, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}
