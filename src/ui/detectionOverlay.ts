import { cocoClass, type Detection } from '../detect/types';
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
  for (const { box, classId } of detections) {
    // Balls green; any other class (only with the "all classes" debug option) amber.
    ctx.strokeStyle = classId === cocoClass.sportsBall ? '#39ff14' : '#ffb020';
    ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
  }
}
