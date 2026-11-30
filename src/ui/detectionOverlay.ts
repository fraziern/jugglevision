import type { Detection } from '../detect/types';
import type { OverlayView } from './videoCanvas';

/**
 * Draws detection boxes. Called as a VideoCanvas overlay, so boxes are given in unmirrored
 * video pixels and the context's transform does any mirroring.
 */
export function drawDetections(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  detections: readonly Detection[],
): void {
  ctx.lineWidth = Math.max(2, view.heightPx / 360);
  ctx.strokeStyle = '#39ff14';
  for (const { box } of detections) {
    ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
  }
}
