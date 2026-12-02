/**
 * The ROI color search of one frame (SPEC 2.5): for each region a track asked for, read that
 * piece of the frame and find the ball by its color. Pure but for the `RoiSource`, which hides
 * where the pixels come from (the worker's canvas, or a test image). The worker runs this, so
 * none of it touches the main thread; the answers go back to `TrackManager.applyBlob`.
 */
import { findBlob, type BlobOptions, type RoiImage } from './roiBlob';

/** What the search needs to know about one region (see `TrackManager.roiRequests`). */
export interface RoiRegion {
  id: number;
  /** The center of the region: the filter's position at that frame. */
  xPx: number;
  yPx: number;
  /** Half the side of the region to read. */
  halfPx: number;
  /** Radius of the ball-sized window for `findBlob`. */
  windowRadiusPx: number;
  /** The track's learned hue. */
  hueDeg: number;
}

export interface RoiSource {
  /** The piece of the frame around a region (clipped to the frame; 0 × 0 if it is outside). */
  read(region: RoiRegion): RoiImage;
}

export interface RoiResult {
  /** The track's id, as in the region. */
  id: number;
  /** Where the ball was found, or null. */
  blob: { xPx: number; yPx: number; pixels: number } | null;
}

export function searchRegions(
  source: RoiSource,
  regions: readonly RoiRegion[],
  opts: BlobOptions = {},
): RoiResult[] {
  return regions.map((r) => ({
    id: r.id,
    blob: findBlob(source.read(r), { hueDeg: r.hueDeg }, r.xPx, r.yPx, {
      ...opts,
      windowRadiusPx: r.windowRadiusPx,
    }),
  }));
}
