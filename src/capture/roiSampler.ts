/**
 * Reads small pieces of the current video frame as RGBA pixels, for the ROI color refinement
 * (SPEC 2.5). Main thread, DOM: the one place the per-frame pixels are touched. Everything that
 * decides what to do with them is pure and lives in `track/`.
 *
 * One reusable canvas the size of the largest region, set to read back often (kept in CPU
 * memory), so `getImageData` after each small `drawImage` of the video does not stall on the GPU.
 */
import type { RoiImage } from '../track/roiBlob';
import type { RoiSource } from '../track/roiRefiner';

export class RoiSampler implements RoiSource {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private video: HTMLVideoElement | null = null;

  constructor() {
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
  }

  /** The video whose current frame `read` looks at. */
  attach(video: HTMLVideoElement | null): void {
    this.video = video;
  }

  read(regions: readonly { xPx: number; yPx: number; halfPx: number }[]): RoiImage[] {
    const video = this.video;
    return regions.map((r): RoiImage => {
      const frameW = video?.videoWidth ?? 0;
      const frameH = video?.videoHeight ?? 0;
      const x1 = Math.max(0, Math.round(r.xPx - r.halfPx));
      const y1 = Math.max(0, Math.round(r.yPx - r.halfPx));
      const widthPx = Math.max(0, Math.min(frameW, Math.round(r.xPx + r.halfPx)) - x1);
      const heightPx = Math.max(0, Math.min(frameH, Math.round(r.yPx + r.halfPx)) - y1);
      if (video === null || widthPx === 0 || heightPx === 0) {
        return {
          rgba: new Uint8ClampedArray(0),
          widthPx: 0,
          heightPx: 0,
          originXPx: x1,
          originYPx: y1,
        };
      }
      if (this.canvas.width < widthPx) this.canvas.width = widthPx;
      if (this.canvas.height < heightPx) this.canvas.height = heightPx;
      // A source rectangle in video pixels, drawn 1:1 into the corner.
      this.ctx.drawImage(video, x1, y1, widthPx, heightPx, 0, 0, widthPx, heightPx);
      const rgba = this.ctx.getImageData(0, 0, widthPx, heightPx).data;
      return { rgba, widthPx, heightPx, originXPx: x1, originYPx: y1 };
    });
  }
}
