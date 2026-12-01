import type { Box } from './types';

/**
 * How a source frame is fitted into the model's square input: scaled to fit (aspect kept),
 * centered, the rest padded with gray. Same arithmetic as training/smoke_test.py.
 */
export interface Letterbox {
  sizePx: number;
  /** Fit scale before rounding (informational): map boxes with scaleX/scaleY, not this. */
  scale: number;
  /**
   * Actual per-axis scales after rounding (scaledWidthPx / srcWidthPx etc.): the image is
   * stretched to the rounded size, so mapping back uses these, not `scale`.
   */
  scaleX: number;
  scaleY: number;
  /** Size of the scaled frame inside the input. */
  scaledWidthPx: number;
  scaledHeightPx: number;
  /** Left/top padding in input pixels. */
  padXPx: number;
  padYPx: number;
}

/** Ultralytics' padding gray, 0–255. */
export const letterboxPadValue = 114;

export function computeLetterbox(
  srcWidthPx: number,
  srcHeightPx: number,
  sizePx: number,
): Letterbox {
  if (!(srcWidthPx > 0 && srcHeightPx > 0 && sizePx > 0)) {
    throw new RangeError(
      `bad letterbox sizes ${String(srcWidthPx)}x${String(srcHeightPx)} -> ${String(sizePx)}`,
    );
  }
  const scale = Math.min(sizePx / srcWidthPx, sizePx / srcHeightPx);
  const scaledWidthPx = roundHalfEven(srcWidthPx * scale);
  const scaledHeightPx = roundHalfEven(srcHeightPx * scale);
  return {
    sizePx,
    scale,
    scaleX: scaledWidthPx / srcWidthPx,
    scaleY: scaledHeightPx / srcHeightPx,
    scaledWidthPx,
    scaledHeightPx,
    padXPx: Math.floor((sizePx - scaledWidthPx) / 2),
    padYPx: Math.floor((sizePx - scaledHeightPx) / 2),
  };
}

/** Python's round(): halves go to the even neighbor, so sizes match Ultralytics exactly. */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Model-input box → source (video) pixel box. */
export function inputToSource(box: Box, lb: Letterbox): Box {
  return {
    x1: (box.x1 - lb.padXPx) / lb.scaleX,
    y1: (box.y1 - lb.padYPx) / lb.scaleY,
    x2: (box.x2 - lb.padXPx) / lb.scaleX,
    y2: (box.y2 - lb.padYPx) / lb.scaleY,
  };
}

/** Source (video) pixel box → model-input box; the inverse of inputToSource. */
export function sourceToInput(box: Box, lb: Letterbox): Box {
  return {
    x1: box.x1 * lb.scaleX + lb.padXPx,
    y1: box.y1 * lb.scaleY + lb.padYPx,
    x2: box.x2 * lb.scaleX + lb.padXPx,
    y2: box.y2 * lb.scaleY + lb.padYPx,
  };
}

/**
 * RGBA pixels of the letterboxed size×size image (e.g. OffscreenCanvas getImageData)
 * → the model input [1, 3, size, size]: planar RGB, scaled to 0–1. Pass `out` to reuse
 * a buffer across frames.
 */
export function rgbaToChw(
  rgba: Uint8ClampedArray,
  sizePx: number,
  out?: Float32Array,
): Float32Array {
  const plane = sizePx * sizePx;
  if (rgba.length !== plane * 4) {
    throw new RangeError(`expected ${String(plane * 4)} RGBA bytes, got ${String(rgba.length)}`);
  }
  const chw = out ?? new Float32Array(plane * 3);
  if (chw.length !== plane * 3) throw new RangeError('output buffer has the wrong size');
  for (let i = 0; i < plane; i++) {
    const p = i * 4;
    chw[i] = (rgba[p] ?? 0) / 255;
    chw[plane + i] = (rgba[p + 1] ?? 0) / 255;
    chw[2 * plane + i] = (rgba[p + 2] ?? 0) / 255;
  }
  return chw;
}
