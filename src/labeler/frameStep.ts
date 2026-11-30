/**
 * Frame stepping for the labeller. A seek to time t shows the frame whose display interval
 * contains t, and frame lengths vary (variable frame rate, held frames), so only the frame
 * time on screen is known exactly. These helpers plan seeks that never skip a frame on a
 * one-frame step while the duration estimate is under 1.6× the true length; it is a
 * minimum over recent samples, so it errs low.
 */

/** Plausible frame durations (10-250 fps). */
export const minFrameDurSec = 0.004;
export const maxFrameDurSec = 0.1;

/**
 * Shortest recent frame duration. Held or dropped frames only add longer samples, which
 * the minimum ignores; an underestimate costs at most an extra seek, never a skipped frame.
 */
export class FrameDurEstimator {
  private samples: number[] = [];

  constructor(
    private readonly defaultSec = 1 / 60,
    private readonly window = 60,
  ) {}

  get durSec(): number {
    return this.samples.length === 0 ? this.defaultSec : Math.min(...this.samples);
  }

  add(deltaSec: number): void {
    if (!(deltaSec > minFrameDurSec && deltaSec < maxFrameDurSec)) return;
    this.samples.push(deltaSec);
    if (this.samples.length > this.window) this.samples.shift();
  }

  reset(): void {
    this.samples = [];
  }
}

/** Below a frame's presentation time by this much shows the frame before it. */
export const justBeforeSec = 1e-4;

/**
 * Seek targets to try, in order, for a step of `frames` from the frame presented at fromSec;
 * the caller stops at the first that shows a different frame.
 * - One frame back: just before this frame's start is exactly the previous frame.
 * - Forward: 1.25 estimated frames ahead, then half-frame increments up to 100 ms on. With the estimate
 *   under 1.6× the true length the first try can't pass the next frame, and each increment
 *   is shorter than a frame, so a step lands on the next frame rather than past it.
 * - Larger backward strides are approximate (exactness only matters for one frame).
 */
export function stepTargets(
  fromSec: number,
  frames: number,
  durSec: number,
  clipDurationSec: number,
): number[] {
  if (frames === 0) return [];
  const end = Math.max(0, clipDurationSec - 0.001);
  if (frames < 0) {
    if (fromSec <= 0) return [];
    const target = fromSec - (-frames - 1) * durSec - justBeforeSec;
    return [Math.max(0, target)];
  }
  const targets: number[] = [];
  // Reach up to the longest plausible frame past the aim point, so even an underestimate
  // gets past a held frame (an underestimate only costs extra tries).
  const lastTarget = fromSec + frames * durSec + maxFrameDurSec;
  for (let i = 0; ; i++) {
    const target = fromSec + (frames + 0.25 + 0.5 * i) * durSec;
    targets.push(Math.min(target, end));
    if (target >= end || target >= lastTarget) break;
  }
  return targets;
}
