/**
 * ROI color search worker (SPEC 2.5). Receives a frame as a transferred ImageBitmap plus the
 * regions the tracks want searched, reads those pieces of the frame and finds each ball by its
 * color (`searchRegions`). Reading pixels back from a video frame costs ~10 ms on the baseline
 * PC, so it must not happen on the main thread; the answer goes back a few frames late and the
 * tracker applies it as of the frame it was asked about.
 */
import type { RoiImage } from '../track/roiBlob';
import { searchRegions, type RoiRegion, type RoiSource } from '../track/roiSearch';
import type { FromRoiWorker, ToRoiWorker } from './roiClient';

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;

function post(msg: FromRoiWorker): void {
  postMessage(msg);
}

onmessage = (e: MessageEvent<ToRoiWorker>) => {
  const { id, bitmap, mediaTimeSec, regions } = e.data;
  try {
    const startMs = performance.now();
    if (
      canvas === null ||
      ctx === null ||
      canvas.width !== bitmap.width ||
      canvas.height !== bitmap.height
    ) {
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx === null) throw new Error('OffscreenCanvas 2D context unavailable');
    }
    const c = ctx;
    c.drawImage(bitmap, 0, 0);
    const source: RoiSource = {
      read(r: RoiRegion): RoiImage {
        const x1 = Math.max(0, Math.round(r.xPx - r.halfPx));
        const y1 = Math.max(0, Math.round(r.yPx - r.halfPx));
        const widthPx = Math.max(0, Math.min(bitmap.width, Math.round(r.xPx + r.halfPx)) - x1);
        const heightPx = Math.max(0, Math.min(bitmap.height, Math.round(r.yPx + r.halfPx)) - y1);
        if (widthPx === 0 || heightPx === 0) {
          return {
            rgba: new Uint8ClampedArray(0),
            widthPx: 0,
            heightPx: 0,
            originXPx: x1,
            originYPx: y1,
          };
        }
        const rgba = c.getImageData(x1, y1, widthPx, heightPx).data;
        return { rgba, widthPx, heightPx, originXPx: x1, originYPx: y1 };
      },
    };
    const results = searchRegions(source, regions);
    post({ type: 'result', id, mediaTimeSec, results, ms: performance.now() - startMs });
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  } finally {
    bitmap.close();
  }
};
