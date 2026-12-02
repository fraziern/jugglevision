/**
 * One frame of ROI color refinement (SPEC 2.5): ask the tracker where its tracks want to look,
 * read those pieces of the frame, find each ball by its color, and tell the tracker. Pure but for
 * the `RoiSource`, which hides where the pixels come from (a video element, or a test image).
 */
import { findBlob, type BlobOptions, type RoiImage } from './roiBlob';
import type { TrackManager } from './trackManager';

export interface RoiSource {
  /** The pieces of the current frame, one per region (centered on it, clipped to the frame; empty, 0 × 0, if the region is outside it). */
  read(regions: readonly { xPx: number; yPx: number; halfPx: number }[]): RoiImage[];
}

export interface RefineStats {
  /** Tracks that asked for a look. */
  requested: number;
  /** Tracks whose ball was found. */
  found: number;
}

export function refineWithRoi(
  tracker: TrackManager,
  source: RoiSource,
  opts: BlobOptions = {},
): RefineStats {
  const requests = tracker.roiRequests();
  if (requests.length === 0) return { requested: 0, found: 0 };
  const images = source.read(requests);
  let found = 0;
  requests.forEach((r, i) => {
    const img = images[i];
    if (img === undefined) return;
    const blob = findBlob(img, { hueDeg: r.hueDeg }, r.xPx, r.yPx, {
      ...opts,
      windowRadiusPx: r.windowRadiusPx,
    });
    if (blob === null) return;
    tracker.applyBlob(r.id, blob.xPx, blob.yPx);
    found++;
  });
  return { requested: requests.length, found };
}
