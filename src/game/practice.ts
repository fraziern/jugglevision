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

/** The left and right clusters of throws must be at least this many box widths apart to re-center the box. */
const minClusterGapFrac = 0.1;

/**
 * Splits x values into a left and a right group: two-means in one dimension, started at the
 * midrange, so uneven numbers of throws on the two sides (or a few strays) do not shift the split
 * the way a median split would.
 */
function splitInTwo(xs: readonly number[]): { left: number[]; right: number[] } {
  let split = (Math.min(...xs) + Math.max(...xs)) / 2;
  let left: number[] = [];
  let right: number[] = [];
  for (let i = 0; i < 20; i++) {
    left = xs.filter((x) => x <= split);
    right = xs.filter((x) => x > split);
    if (left.length === 0 || right.length === 0) break;
    const next = (mean(left) + mean(right)) / 2;
    if (next === split) break;
    split = next;
  }
  return { left, right };
}

const mean = (values: readonly number[]): number =>
  values.reduce((a, b) => a + b, 0) / values.length;

/** A box around the throws is this many times as wide as the throws' own spread. */
const autoBoxWidthPerSpread = 1.5;
/** ... and this many times as tall as it is wide. */
const autoBoxHeightPerWidth = 0.9;
/** The median throw height sits this many box heights below the top edge. */
const autoBoxMedianDown = 0.1;

const quantile = (sorted: readonly number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))] ?? 0;

/**
 * A pattern box implied by the practice throws, for when none was drawn (the setup flow no longer
 * starts with drawing one): centered on the middle of the throws, 1.5 times their spread wide
 * (10th to 90th percentile, so a stray apex does not stretch it), the median apex a tenth of its
 * height below the top. The box is only the targets' reference frame, so it stays hidden; radius
 * presets are fractions of its width. Null with too few throws or no spread.
 */
export function autoBox(
  marks: readonly { xPx: number; yPx: number }[],
  frame: { widthPx: number; heightPx: number },
): PatternBox | null {
  if (marks.length < minMarksForSuggestion || !(frame.widthPx > 0) || !(frame.heightPx > 0)) {
    return null;
  }
  const xs = marks.map((m) => m.xPx).sort((a, b) => a - b);
  const lowPx = quantile(xs, 0.1);
  const highPx = quantile(xs, 0.9);
  const cx = (lowPx + highPx) / 2;
  // A box lies inside the frame (the editor clamps it); shrink about the center so that it stays
  // the middle of the throws, and slide it vertically.
  const halfWidthPx = Math.min(
    ((highPx - lowPx) * autoBoxWidthPerSpread) / 2,
    cx,
    frame.widthPx - cx,
  );
  if (!(halfWidthPx > 0)) return null;
  const heightPx = Math.min(2 * halfWidthPx * autoBoxHeightPerWidth, frame.heightPx);
  const topWanted = median(marks.map((m) => m.yPx)) - autoBoxMedianDown * heightPx;
  const top = Math.min(Math.max(topWanted, 0), frame.heightPx - heightPx);
  return { x1: cx - halfWidthPx, x2: cx + halfWidthPx, y1: top, y2: top + heightPx };
}

export interface SuggestedSetup {
  /** The box, moved sideways so its center line is the middle of the throws (or unchanged). */
  box: PatternBox;
  /** The target for that box (see `Target`). */
  target: { xFrac: number; yFrac: number };
  /** True when the box was moved. */
  boxMoved: boolean;
}

/**
 * Where the box and target should be for these practice apexes. The targets are mirror images
 * about the box’s center line, so that line has to be the middle of the pattern: if the box is
 * drawn off to one side, one target would land between the left and right throws and its mirror
 * far outside them. The marks are split into a left and a right group (`splitInTwo`); the
 * middle of the pattern is halfway between the two groups’ medians, and the box moves sideways to
 * put its center line there (a pattern with one column of throws keeps the box where it is). The
 * target is then at the median distance from that line, at the median height. Null with too few
 * marks or a box with no size.
 */
export function suggestSetup(
  box: PatternBox,
  marks: readonly { xPx: number; yPx: number }[],
): SuggestedSetup | null {
  const widthPx = box.x2 - box.x1;
  const heightPx = box.y2 - box.y1;
  if (marks.length < minMarksForSuggestion || !(widthPx > 0) || !(heightPx > 0)) return null;
  const { left, right } = splitInTwo(marks.map((m) => m.xPx));
  let placed = box;
  let boxMoved = false;
  if (left.length > 0 && right.length > 0) {
    const leftXPx = median(left);
    const rightXPx = median(right);
    if (rightXPx - leftXPx >= minClusterGapFrac * widthPx) {
      const shiftPx = (leftXPx + rightXPx) / 2 - centerXPx(box);
      if (shiftPx !== 0) {
        placed = { x1: box.x1 + shiftPx, y1: box.y1, x2: box.x2 + shiftPx, y2: box.y2 };
        boxMoved = true;
      }
    }
  }
  const cx = centerXPx(placed);
  const dxPx = median(marks.map((m) => Math.abs(m.xPx - cx)));
  const yPx = median(marks.map((m) => m.yPx));
  return {
    box: placed,
    target: { xFrac: dxPx / (widthPx / 2), yFrac: (yPx - placed.y1) / heightPx },
    boxMoved,
  };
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

  /** Pushes the end back by `ms` (the clock stands still while a clip is paused). */
  extend(ms: number): void {
    if (this.endMs !== null && ms > 0) this.endMs += ms;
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
