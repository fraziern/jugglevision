/**
 * How far the rings you see are from the balls (SPEC 2.5, 2.8). Pure.
 *
 * The ring of a track is drawn at the position the filter had at that frame, before any later
 * measurement could correct it. A few frames later the detector reports where the balls were in
 * that frame. The distance between the two is the error of what was on screen: it includes the
 * lag between detector rounds and the delay of the color search, which the corrected trail hides.
 */

export interface RingPosition {
  xPx: number;
  yPx: number;
}

export interface LiveErrorOptions {
  /** How long a frame's rings are kept, in seconds. Default 1. */
  keepSec?: number;
  /** A detection farther than this from every ring is not counted (no track for it). Default: 150 px. */
  maxPairPx?: number;
  /** Weight of a new error in the running averages. Default 0.05. */
  rate?: number;
}

export class LiveErrorMeter {
  private readonly keepSec: number;
  private readonly maxPairPx: number;
  private readonly rate: number;
  private readonly frames: { tSec: number; rings: RingPosition[] }[] = [];
  private mean = Number.NaN;
  private farShare = Number.NaN;

  constructor(
    private readonly farPx: number,
    opts: LiveErrorOptions = {},
  ) {
    this.keepSec = opts.keepSec ?? 1;
    this.maxPairPx = opts.maxPairPx ?? 150;
    this.rate = opts.rate ?? 0.05;
  }

  /** The rings drawn for the frame at `tSec`. */
  record(tSec: number, rings: readonly RingPosition[]): void {
    this.frames.push({ tSec, rings: rings.map((r) => ({ xPx: r.xPx, yPx: r.yPx })) });
    while (this.frames.length > 1 && tSec - (this.frames[0]?.tSec ?? tSec) > this.keepSec) {
      this.frames.shift();
    }
  }

  /** The detector's ball centers in the frame at `tSec`: compare each with its nearest ring. */
  compare(tSec: number, centers: readonly RingPosition[]): void {
    const frame = this.frames.find((f) => Math.abs(f.tSec - tSec) < 1e-6);
    if (frame === undefined || frame.rings.length === 0) return;
    for (const c of centers) {
      let nearest = Number.POSITIVE_INFINITY;
      for (const r of frame.rings)
        nearest = Math.min(nearest, Math.hypot(c.xPx - r.xPx, c.yPx - r.yPx));
      if (nearest > this.maxPairPx) continue;
      const far = nearest > this.farPx ? 1 : 0;
      this.mean = Number.isNaN(this.mean) ? nearest : this.mean + this.rate * (nearest - this.mean);
      this.farShare = Number.isNaN(this.farShare)
        ? far
        : this.farShare + this.rate * (far - this.farShare);
    }
  }

  /** Running mean of the ring error in px, or NaN before any comparison. */
  get meanPx(): number {
    return this.mean;
  }

  /** Running share of comparisons farther than `farPx`, or NaN. */
  get farFraction(): number {
    return this.farShare;
  }

  reset(): void {
    this.frames.length = 0;
    this.mean = Number.NaN;
    this.farShare = Number.NaN;
  }
}
