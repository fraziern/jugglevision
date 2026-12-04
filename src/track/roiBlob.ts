/**
 * Finds a ball by its learned LED color inside a small region of a frame (SPEC 2.5). Pure:
 * pixels in, a position out.
 *
 * The detector runs every few frames; between its rounds each track looks for its own color
 * near where the filter expects it. A lit LED ball's colored glow is round and symmetric around
 * its white-hot core (on a close or bright ball the core fills most of it, and the color is only a
 * fringe, perhaps on one side). The center of the colored and white-hot pixels together is the
 * ball's center; the color alone would lean toward the fringe, and white alone would find lamps.
 * The search is a mean shift that starts at the prediction: it looks in a ball-sized circle
 * there, widening it until something matches, then settles on that blob's center with a
 * ball-sized window, so a different thing of a similar color farther away (another ball, a
 * reflection) does not drag the result off the ball nearest the prediction.
 */
import type { ColorSample } from '../detect/types';

/** A piece of a video frame: RGBA pixels and where its top-left corner sits in the frame. */
export interface RoiImage {
  rgba: Uint8ClampedArray;
  widthPx: number;
  heightPx: number;
  /** Frame pixel coordinates of the image's top-left pixel. */
  originXPx: number;
  originYPx: number;
}

export interface BlobOptions {
  /** How far a pixel's hue may be from the track's, in degrees. Default 20. */
  hueToleranceDeg?: number;
  /** Pixels below this saturation (core, white, gray) don't count. Default 0.35. */
  minSaturation?: number;
  /** Pixels below this value (background) don't count. Default 0.45. */
  minValue?: number;
  /**
   * Minimum value for a track whose hue is in one of `brightHueRangesDeg` (default 8–45° and
   * 190–260°). Orange-red is skin’s hue (value 0.45–0.65 against an LED core above 0.9); blue is the
   * ball’s own glow cast on a shirt or wall, dimmer than the ball. Pure red and green are left alone
   * (their balls are dimmer). Default 0.8; 0 turns it off. It combines with `minValue` by taking the
   * larger, so a lower `minValue` cannot relax it. Ranges are inclusive and do not wrap past 360°
   * (give two ranges for one that straddles 0°).
   */
  brightMinValue?: number;
  brightHueRangesDeg?: readonly (readonly [number, number])[];
  /** Pixels at least this bright and not saturated are the white-hot core. Default 0.9. */
  whiteMinValue?: number;
  /** Fewest pixels of the track's color for a result (the white core alone is not a ball). Default 6. */
  minPixels?: number;
  /** Radius of the narrowed window around the ball, in frame pixels. Default 14. */
  windowRadiusPx?: number;
}

export interface Blob {
  /** Centroid in frame pixels (unmirrored, like everything). */
  xPx: number;
  yPx: number;
  /** Pixels of the track's color in the final window. */
  pixels: number;
}

/**
 * The blob of `color` nearest `(startXPx, startYPx)` in `img`, or null if too few pixels match.
 * The start is in frame coordinates; the search may reach the whole image.
 */
export function findBlob(
  img: RoiImage,
  color: Pick<ColorSample, 'hueDeg'>,
  startXPx: number,
  startYPx: number,
  opts: BlobOptions = {},
): Blob | null {
  const tolDeg = opts.hueToleranceDeg ?? 20;
  const minS = opts.minSaturation ?? 0.35;
  const hueMod = ((color.hueDeg % 360) + 360) % 360;
  const ranges = opts.brightHueRangesDeg ?? [
    [8, 45],
    [190, 260],
  ];
  const minV = ranges.some(([lo, hi]) => hueMod >= lo && hueMod <= hi)
    ? Math.max(opts.minValue ?? 0.45, opts.brightMinValue ?? 0.8)
    : (opts.minValue ?? 0.45);
  const minPixels = opts.minPixels ?? 6;
  const whiteMin = (opts.whiteMinValue ?? 0.9) * 255;
  const windowPx = opts.windowRadiusPx ?? 14;
  const { rgba, widthPx, heightPx, originXPx, originYPx } = img;

  /** Centroid of the matching pixels within `radiusPx` of `(cx, cy)` (image coordinates). */
  const pass = (cx: number, cy: number, radiusPx: number): Blob | null => {
    const r2 = radiusPx * radiusPx;
    const x1 = Math.max(0, Math.floor(cx - radiusPx));
    const x2 = Math.min(widthPx - 1, Math.ceil(cx + radiusPx));
    const y1 = Math.max(0, Math.floor(cy - radiusPx));
    const y2 = Math.min(heightPx - 1, Math.ceil(cy + radiusPx));
    let sx = 0;
    let sy = 0;
    let n = 0; // pixels of the ball: color and white core
    let nColor = 0;
    for (let y = y1; y <= y2; y++) {
      const dy = y - cy;
      for (let x = x1; x <= x2; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy > r2) continue;
        const i = (y * widthPx + x) * 4;
        const r = rgba[i] ?? 0;
        const g = rgba[i + 1] ?? 0;
        const b = rgba[i + 2] ?? 0;
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        if (max < minV * 255) continue; // dark
        if (d < minS * max) {
          // Not saturated: part of the ball only if it is the white-hot core.
          if (max >= whiteMin) {
            sx += x;
            sy += y;
            n++;
          }
          continue;
        }
        let h: number;
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h *= 60;
        let dh = Math.abs(h - color.hueDeg) % 360;
        if (dh > 180) dh = 360 - dh;
        if (dh > tolDeg) continue;
        sx += x;
        sy += y;
        n++;
        nColor++;
      }
    }
    if (nColor < minPixels) return null;
    return { xPx: sx / n, yPx: sy / n, pixels: nColor };
  };

  // Widen the search from the prediction until something matches: the nearest ball wins.
  let cx = startXPx - originXPx;
  let cy = startYPx - originYPx;
  const wholePx = Math.hypot(widthPx, heightPx);
  let blob: Blob | null = null;
  for (let r = windowPx; blob === null && r < wholePx * 2; r *= 2) blob = pass(cx, cy, r);
  // Then settle on its center with a ball-sized window.
  for (let i = 0; i < 3 && blob !== null; i++) {
    cx = blob.xPx;
    cy = blob.yPx;
    blob = pass(cx, cy, windowPx);
    if (blob !== null && Math.hypot(blob.xPx - cx, blob.yPx - cy) < 0.25) break;
  }
  if (blob === null) return null;
  return { xPx: blob.xPx + originXPx, yPx: blob.yPx + originYPx, pixels: blob.pixels };
}
