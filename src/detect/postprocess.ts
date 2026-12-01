import { decodeEnd2End, decodeRaw, detectLayout, type DecodeOptions } from './decode';
import { inputToSource, type Letterbox } from './letterbox';
import { nms } from './nms';
import type { Box, Detection } from './types';

export interface PostprocessOptions extends DecodeOptions {
  /** Per-class NMS overlap threshold (raw layout; end-to-end has NMS built in). */
  iouThreshold: number;
  maxDetections: number;
  /**
   * Also merge overlapping boxes of different classes, keeping the best. For ball-color
   * models: one ball named two colors is still one ball (end-to-end NMS is per class).
   */
  mergeAcrossClasses?: boolean;
  /**
   * Overlap threshold for mergeAcrossClasses. Looser than iouThreshold: two color boxes on
   * a ~20 px ball a few px apart overlap less than 0.7. (training/evaluate.py merges at 0.7,
   * so the app merges a little more than was scored: two different balls whose boxes
   * overlap by 0.5–0.7, e.g. one in front of the other, become one box.)
   */
  mergeIouThreshold: number;
}

/** Ultralytics' predict defaults, plus our cross-class merge; set classIds per use. */
export const defaultPostprocess: PostprocessOptions = {
  minScore: 0.25,
  iouThreshold: 0.7,
  maxDetections: 300,
  mergeIouThreshold: 0.5,
};

function clampBox(box: Box, widthPx: number, heightPx: number): Box {
  const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);
  return {
    x1: clamp(box.x1, widthPx),
    y1: clamp(box.y1, heightPx),
    x2: clamp(box.x2, widthPx),
    y2: clamp(box.y2, heightPx),
  };
}

/**
 * Model output → detections in source (unmirrored video) pixels: decode either layout,
 * NMS if raw, undo the letterbox, clamp to the frame, and drop boxes with no area left.
 *
 * Unlike Ultralytics, NMS runs on the clamped video-pixel boxes. That only differs at frame
 * edges: two boxes overhanging the same edge overlap more once clamped, so one may be
 * suppressed (for balls that's almost always a duplicate), and a box lying only in the
 * padding can no longer suppress an in-frame one.
 */
export function postprocess(
  data: Float32Array,
  dims: readonly number[],
  lb: Letterbox,
  sourceWidthPx: number,
  sourceHeightPx: number,
  opts: PostprocessOptions = defaultPostprocess,
): Detection[] {
  const raw = detectLayout(dims) === 'raw';
  const decoded = raw ? decodeRaw(data, dims, opts) : decodeEnd2End(data, dims, opts);
  // Map to the frame first and drop boxes that lie only in the padding, so they neither
  // cost NMS time nor use up the maxDetections budget.
  const inFrame: Detection[] = [];
  for (const det of decoded) {
    const box = clampBox(inputToSource(det.box, lb), sourceWidthPx, sourceHeightPx);
    if (box.x2 > box.x1 && box.y2 > box.y1) inFrame.push({ ...det, box });
  }
  let kept = raw ? nms(inFrame, opts.iouThreshold) : inFrame;
  if (opts.mergeAcrossClasses === true) kept = nms(kept, opts.mergeIouThreshold, Infinity, true);
  return kept.sort((a, b) => b.score - a.score).slice(0, opts.maxDetections);
}
