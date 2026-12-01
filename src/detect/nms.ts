import type { Box, Detection } from './types';

export function area(box: Box): number {
  return Math.max(0, box.x2 - box.x1) * Math.max(0, box.y2 - box.y1);
}

/** Intersection over union; 0 for disjoint or empty boxes. */
export function iou(a: Box, b: Box): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Greedy non-maximum suppression: keeps the best-scoring box and drops others overlapping a
 * kept box by more than iouThreshold, per class or (acrossClasses) whatever their class.
 * Sorted by score.
 */
export function nms(
  detections: readonly Detection[],
  iouThreshold: number,
  maxOut = Number.POSITIVE_INFINITY,
  acrossClasses = false,
): Detection[] {
  const sorted = [...detections].sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const det of sorted) {
    if (kept.length >= maxOut) break;
    const suppressed = kept.some(
      (k) => (acrossClasses || k.classId === det.classId) && iou(k.box, det.box) > iouThreshold,
    );
    if (!suppressed) kept.push(det);
  }
  return kept;
}
