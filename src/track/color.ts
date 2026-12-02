/**
 * LED color signature of a ball (SPEC 2.4). Pure: pixels in, numbers out.
 *
 * A lit LED ball is a bright, saturated glow around a white-hot core. `sampleBoxColor` keeps the
 * bright, saturated pixels of a detection box (the glow, not the background or a hand) and
 * summarizes them as an HSV signature; `ColorLearner` averages the samples of one track over time.
 * Hue is an angle, so it is averaged as a vector.
 */
import type { Box, ColorSample } from '../detect/types';

export type { ColorSample };

export interface SampleOptions {
  /** Pixels below this saturation are core/white/gray and ignored. Default 0.35. */
  minSaturation?: number;
  /** Pixels below this value are background and ignored. Default 0.45. */
  minValue?: number;
  /** Fewest qualifying pixels for a sample. Default 6. */
  minPixels?: number;
}

/** RGB 0–255 → [hueDeg 0–360, saturation 0–1, value 0–1]. */
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
}

/** Smallest angle between two hues, 0–180. */
export function hueDistanceDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * The color of the bright, saturated pixels inside `box` (pixel coordinates of the image, which
 * is RGBA with `widthPx` × `heightPx`). Null when too few pixels qualify (a dim or white ball).
 */
export function sampleBoxColor(
  rgba: Uint8ClampedArray,
  widthPx: number,
  heightPx: number,
  box: Box,
  opts: SampleOptions = {},
): ColorSample | null {
  const minS = opts.minSaturation ?? 0.35;
  const minV = opts.minValue ?? 0.45;
  const minPixels = opts.minPixels ?? 6;
  const x1 = Math.max(0, Math.floor(box.x1));
  const y1 = Math.max(0, Math.floor(box.y1));
  const x2 = Math.min(widthPx, Math.ceil(box.x2));
  const y2 = Math.min(heightPx, Math.ceil(box.y2));
  let cos = 0;
  let sin = 0;
  let weight = 0;
  let sSum = 0;
  let vSum = 0;
  let n = 0;
  for (let y = y1; y < y2; y++) {
    for (let x = x1; x < x2; x++) {
      const i = (y * widthPx + x) * 4;
      const [h, s, v] = rgbToHsv(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0);
      if (s < minS || v < minV) continue;
      const w = s * v;
      const rad = (h * Math.PI) / 180;
      cos += w * Math.cos(rad);
      sin += w * Math.sin(rad);
      weight += w;
      sSum += s;
      vSum += v;
      n++;
    }
  }
  if (n < minPixels || weight === 0) return null;
  let hueDeg = (Math.atan2(sin, cos) * 180) / Math.PI;
  if (hueDeg < 0) hueDeg += 360;
  return { hueDeg, saturation: sSum / n, value: vSum / n, pixels: n };
}

/** A track's learned color: a running average of its samples. */
export class ColorLearner {
  private cos = 0;
  private sin = 0;
  private sat = 0;
  private val = 0;
  private count = 0;
  private pixelTotal = 0;
  private rejectedInARow = 0;

  /**
   * `rate` is the weight of a new sample once the average has settled (default 0.1). A sample
   * whose hue is more than `maxHueJumpDeg` (default 60) from the average, once there are 5, is an
   * outlier (a neighbor ball in the box, a false box) and is skipped; if `restartAfter` (15)
   * samples in a row are outliers the average was wrong, and it starts over.
   */
  constructor(
    private readonly rate = 0.1,
    private readonly maxHueJumpDeg = 60,
    private readonly restartAfter = 15,
  ) {}

  /** How many samples were accepted. */
  get samples(): number {
    return this.count;
  }

  /** Adds a sample; false if it was skipped as an outlier. */
  add(sample: ColorSample): boolean {
    const current = this.signature;
    if (
      current !== null &&
      this.count >= 5 &&
      hueDistanceDeg(sample.hueDeg, current.hueDeg) > this.maxHueJumpDeg
    ) {
      if (++this.rejectedInARow < this.restartAfter) return false;
      this.cos = this.sin = this.sat = this.val = 0;
      this.count = this.pixelTotal = 0;
    }
    this.rejectedInARow = 0;
    const w = Math.max(1 / (this.count + 1), this.rate);
    const rad = (sample.hueDeg * Math.PI) / 180;
    this.cos += w * (Math.cos(rad) - this.cos);
    this.sin += w * (Math.sin(rad) - this.sin);
    this.sat += w * (sample.saturation - this.sat);
    this.val += w * (sample.value - this.val);
    this.count++;
    this.pixelTotal += sample.pixels;
    return true;
  }

  /** The learned color (`pixels` is the total over the accepted samples), or null before any. */
  get signature(): ColorSample | null {
    if (this.count === 0) return null;
    let hueDeg = (Math.atan2(this.sin, this.cos) * 180) / Math.PI;
    if (hueDeg < 0) hueDeg += 360;
    return { hueDeg, saturation: this.sat, value: this.val, pixels: this.pixelTotal };
  }
}

/** A CSS color for an HSV signature, for a swatch. */
export function hsvToCss(c: Pick<ColorSample, 'hueDeg' | 'saturation' | 'value'>): string {
  const l = c.value * (1 - c.saturation / 2);
  const sl = l === 0 || l === 1 ? 0 : (c.value - l) / Math.min(l, 1 - l);
  return `hsl(${c.hueDeg.toFixed(0)} ${(sl * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`;
}
