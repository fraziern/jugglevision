import { ballColorOf, isBallClass, type DetectorModel } from '../detect/models';
import type { Detection } from '../detect/types';
import type { OverlayView } from './videoCanvas';

/** Box colors for the ball colors a fine-tuned model names (as in the labeler). */
const ballColorCss = {
  red: '#ff4d4d',
  green: '#4dff6a',
  blue: '#4da3ff',
  unknown: '#ffffff',
} as const;
const genericBallCss = '#39ff14';
const otherClassCss = '#ffb020';

/** Stroke color: the named ball color, green for a COCO ball, amber for any other class. */
export function detectionColor(model: DetectorModel | null, classId: number): string {
  if (model === null) return otherClassCss;
  const color = ballColorOf(model, classId);
  if (color !== null) return ballColorCss[color];
  return isBallClass(model, classId) ? genericBallCss : otherClassCss;
}

/**
 * Draws detection boxes. Called as a VideoCanvas overlay, so boxes are given in unmirrored
 * video pixels and the context's transform does any mirroring.
 */
export function drawDetections(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  detections: readonly Detection[],
  model: DetectorModel | null,
): void {
  ctx.lineWidth = Math.max(2, view.heightPx / 360);
  for (const { box, classId } of detections) {
    ctx.strokeStyle = detectionColor(model, classId);
    ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
  }
}
