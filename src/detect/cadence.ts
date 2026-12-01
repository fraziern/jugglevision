import { Ema } from '../util/ema';

/** The cadence never spaces detections wider than this many frames (a slow device still tracks). */
export const maxEveryFrames = 8;

/** Frame gaps longer than this are pauses or seeks, not the frame rate. */
const maxFrameGapSec = 0.5;

/**
 * Detector cadence (SPEC 1.5): detect on every Nth presented frame, with N the number of
 * frame intervals one detection takes (round trip / frame interval, rounded up, at least 1).
 * That spaces detections evenly instead of running back to back whenever one finishes, and
 * adapts as the model, backend or camera frame rate changes. The caller still allows only one
 * detection in flight; a due frame that finds one running stays due for the next frame.
 *
 * Pure: times come from the caller (frame presentation times and measured round trips).
 */
export class Cadence {
  private readonly frameMs = new Ema(0.1);
  private readonly roundTripMs = new Ema(0.1);
  private lastFrameSec = Number.NaN;
  /** Frames presented since the last detection started; Infinity before the first. */
  private framesSince = Number.POSITIVE_INFINITY;
  private requested = false;

  /** A frame was presented; true when a detection is due on it. */
  onFrame(mediaTimeSec: number, discontinuity: boolean): boolean {
    const gapSec = mediaTimeSec - this.lastFrameSec;
    if (!discontinuity && gapSec > 0 && gapSec < maxFrameGapSec) this.frameMs.add(gapSec * 1000);
    this.lastFrameSec = mediaTimeSec;
    this.framesSince++;
    return this.isDue;
  }

  get isDue(): boolean {
    return this.requested || this.framesSince >= this.everyFrames;
  }

  /** The detection for the due frame started. */
  started(): void {
    this.framesSince = 0;
    this.requested = false;
  }

  /** The next presented frame is detected whatever the cadence (e.g. a track was lost). */
  request(): void {
    this.requested = true;
  }

  /** A detection finished: wall-clock ms from taking its frame to getting its boxes. */
  recordRoundTrip(ms: number): void {
    this.roundTripMs.add(ms);
  }

  /** Detect every N frames. 1 until both the frame interval and a round trip are known. */
  get everyFrames(): number {
    const frame = this.frameMs.value;
    const trip = this.roundTripMs.value;
    if (Number.isNaN(frame) || Number.isNaN(trip) || frame <= 0) return 1;
    return Math.min(maxEveryFrames, Math.max(1, Math.ceil(trip / frame)));
  }

  /** Detections per second at this cadence, NaN until the frame interval is known. */
  get perSecond(): number {
    return 1000 / (this.everyFrames * this.frameMs.value);
  }

  /** Forgets the measurements (a new model or backend): detect the next frame. */
  reset(): void {
    this.frameMs.reset();
    this.roundTripMs.reset();
    this.lastFrameSec = Number.NaN;
    this.framesSince = Number.POSITIVE_INFINITY;
    this.requested = false;
  }
}
