/**
 * Maps video pixels to canvas pixels for the labeler's zoom and pan:
 * canvas = video * scale + offset.
 */
export interface View {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** Fits the whole frame inside the canvas, centered. */
export function fitView(videoW: number, videoH: number, canvasW: number, canvasH: number): View {
  const scale = Math.min(canvasW / videoW, canvasH / videoH);
  return {
    scale,
    offsetX: (canvasW - videoW * scale) / 2,
    offsetY: (canvasH - videoH * scale) / 2,
  };
}

export function toVideo(view: View, canvasX: number, canvasY: number): { x: number; y: number } {
  return { x: (canvasX - view.offsetX) / view.scale, y: (canvasY - view.offsetY) / view.scale };
}

/** Zooms by `factor` keeping the video point under (canvasX, canvasY) fixed. */
export function zoomAt(
  view: View,
  factor: number,
  canvasX: number,
  canvasY: number,
  minScale: number,
  maxScale: number,
): View {
  const scale = Math.min(Math.max(view.scale * factor, minScale), maxScale);
  const { x, y } = toVideo(view, canvasX, canvasY);
  return { scale, offsetX: canvasX - x * scale, offsetY: canvasY - y * scale };
}

export function pan(view: View, dxPx: number, dyPx: number): View {
  return { ...view, offsetX: view.offsetX + dxPx, offsetY: view.offsetY + dyPx };
}
