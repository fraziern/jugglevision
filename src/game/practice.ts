/**
 * Setting the targets from practice throws on a live camera (SPEC 5.2). Pure: no DOM, no clock;
 * the marks use media seconds (frame presentation time), the countdown the wall-clock
 * milliseconds the caller passes in (it is a person getting back in position, not physics).
 *
 * In practice mode each peak leaves a mark that fades out. The marks show where the apexes
 * cluster, and `suggestTarget` places the target there. A countdown then gives the player time to
 * get back into position before scoring starts.
 */
import { centerXPx, type PatternBox } from './patternBox';

export const defaultFadeSec = 30;
export const minFadeSec = 5;
export const maxFadeSec = 120;
/** The most marks kept (a juggler throws a few peaks a second; this is minutes of them). */
const maxMarks = 600;
/** Fewest marks `suggestTarget` will use. */
export const minMarksForSuggestion = 4;
export const defaultCountdownSec = 5;

export interface ApexMark {
  xPx: number;
  yPx: number;
  /** The frame time the peak was detected on. */
  tSec: number;
}

export interface FadingMark {
  xPx: number;
  yPx: number;
  /** 1 when new, falling to 0 at `fadeSec`. */
  alpha: number;
}

export function clampFadeSec(fadeSec: number): number {
  if (!Number.isFinite(fadeSec)) return defaultFadeSec;
  return Math.min(maxFadeSec, Math.max(minFadeSec, fadeSec));
}

export class ApexMarks {
  private marks: ApexMark[] = [];

  get count(): number {
    return this.marks.length;
  }

  /** Adds a mark and forgets those older than the longest fade (the slider can still be raised). */
  add(mark: ApexMark): void {
    this.marks = this.marks.filter((m) => mark.tSec - m.tSec < maxFadeSec);
    this.marks.push(mark);
    if (this.marks.length > maxMarks) this.marks.splice(0, this.marks.length - maxMarks);
  }

  clear(): void {
    this.marks = [];
  }

  /** The marks still visible at `nowSec`, with their opacity (a longer `fadeSec` brings older ones back). */
  active(nowSec: number, fadeSec: number): FadingMark[] {
    const fade = clampFadeSec(fadeSec);
    return this.marks
      .filter((m) => nowSec - m.tSec < fade)
      .map((m) => ({
        xPx: m.xPx,
        yPx: m.yPx,
        alpha: Math.max(0, 1 - Math.max(0, nowSec - m.tSec) / fade),
      }));
  }
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

/**
 * The target (see `Target`) at the middle of the practice apexes. The targets are mirror images
 * about the box's center line, so each mark counts by its distance from that line, whichever side
 * it is on; the height is the median. Null with too few marks or a box with no size.
 */
export function suggestTarget(
  box: PatternBox,
  marks: readonly { xPx: number; yPx: number }[],
): { xFrac: number; yFrac: number } | null {
  const widthPx = box.x2 - box.x1;
  const heightPx = box.y2 - box.y1;
  if (marks.length < minMarksForSuggestion || !(widthPx > 0) || !(heightPx > 0)) return null;
  const cx = centerXPx(box);
  const dxPx = median(marks.map((m) => Math.abs(m.xPx - cx)));
  const yPx = median(marks.map((m) => m.yPx));
  return { xFrac: dxPx / (widthPx / 2), yFrac: (yPx - box.y1) / heightPx };
}

/** A countdown on wall-clock milliseconds. */
export class Countdown {
  private endMs: number | null = null;
  private lastShown: number | null = null;

  get running(): boolean {
    return this.endMs !== null;
  }

  start(nowMs: number, seconds = defaultCountdownSec): void {
    this.endMs = nowMs + seconds * 1000;
    this.lastShown = null;
  }

  cancel(): void {
    this.endMs = null;
    this.lastShown = null;
  }

  /**
   * The whole seconds left, rounded up (5, 4, ... 1), and whether this is a new number since the
   * last call (for a tick). `finished` is true once, when the time is up; the countdown then stops.
   */
  tick(nowMs: number): { secondsLeft: number; changed: boolean; finished: boolean } | null {
    if (this.endMs === null) return null;
    const leftMs = this.endMs - nowMs;
    if (leftMs <= 0) {
      this.cancel();
      return { secondsLeft: 0, changed: true, finished: true };
    }
    const secondsLeft = Math.ceil(leftMs / 1000);
    const changed = secondsLeft !== this.lastShown;
    this.lastShown = secondsLeft;
    return { secondsLeft, changed, finished: false };
  }
}
