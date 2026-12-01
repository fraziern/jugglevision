import { Ema } from '../util/ema';

/** The cadence never spaces detections wider than this many frames (a slow device still tracks). */
export const maxEveryFrames = 8;

/** Frame gaps longer than this are pauses or seeks, not the frame rate. */
const maxFrameGapMs = 500;

/**
 * Detector cadence (SPEC 1.5): detect on every Nth presented frame, with N the number of
 * frame intervals one detection takes (round trip / frame interval, rounded up, at least 1).
 * That spaces detections evenly instead of running back to back whenever one finishes, and
 * adapts as the model, backend or camera frame rate changes. The caller still allows only one
 * detection in flight; a due frame that finds one running stays due for the next frame.
 *
 * Pure: times come from the caller, all wall-clock ms (when each frame was presented and how
 * long each detection took). Wall clock on purpose: it is what a detection costs against the
 * frames arriving, whatever the clip's playback speed or the camera's media times. It only
 * schedules work; nothing physical uses it.
 */
export class Cadence {
  private readonly frameMs = new Ema(0.1);
  private readonly roundTripMs = new Ema(0.1);
  private lastFrameMs = Number.NaN;
  /** Frames presented since the last detection started; Infinity before the first. */
  private framesSince = Number.POSITIVE_INFINITY;
  private requested = false;

  /**
   * A frame was presented at wall-clock `nowMs`; true when a detection is due on it. A
   * discontinuity (seek, loop) drops the boxes, so the frame after it is always detected.
   */
  onFrame(nowMs: number, discontinuity: boolean): boolean {
    const gapMs = nowMs - this.lastFrameMs;
    if (!discontinuity && gapMs > 0 && gapMs < maxFrameGapMs) this.frameMs.add(gapMs);
    this.lastFrameMs = nowMs;
    this.framesSince++;
    if (discontinuity) this.requested = true;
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
    this.lastFrameMs = Number.NaN;
    this.framesSince = Number.POSITIVE_INFINITY;
    this.requested = false;
  }
}
