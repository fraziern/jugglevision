/** The frame behind the dashboard's scatter (SPEC 5.8). It stays in memory, on this device. */
export interface Still {
  canvas: HTMLCanvasElement;
  widthPx: number;
  heightPx: number;
}

/** The video's current frame, unmirrored and without overlays; null when there is none to take. */
export function captureStill(video: HTMLVideoElement): Still | null {
  const widthPx = video.videoWidth;
  const heightPx = video.videoHeight;
  if (!(widthPx > 0) || !(heightPx > 0)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  ctx.drawImage(video, 0, 0, widthPx, heightPx);
  return { canvas, widthPx, heightPx };
}
