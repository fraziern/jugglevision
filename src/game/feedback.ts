/**
 * What the player sees and hears for each scored peak (SPEC 3.5). Pure: no DOM, no clock, no
 * audio; times are media seconds (frame presentation time), positions unmirrored video pixels.
 *
 * `FeedbackLog` remembers recent results so the overlay can draw them fading out: a flash on the
 * target and a score popup for a hit, a marker at the real peak for a miss. A result is shown from
 * the frame it was detected on, so the feedback appears with that frame, and drawing is a pure
 * function of the log and the current media time (a paused clip keeps its feedback on screen).
 */
import type { HitResult, Side } from './hits';

/** How long the target flash, the score popup and the miss marker last. */
export const flashSec = 0.5;
export const popupSec = 1.2;
/** How long a hit pops the target's center dot (during a round, when the circles are faded out). */
export const pulseSec = 0.35;
export const missMarkerSec = 2;
/** The longest any feedback lasts; older entries are dropped. */
const maxLifeSec = Math.max(flashSec, popupSec, missMarkerSec);
/** The most entries kept (a juggler throws a few peaks a second). */
const maxEntries = 64;

export interface FeedbackEntry {
  hit: boolean;
  side: Side;
  score: number;
  /** The frame time the result was detected on: when the feedback starts. */
  atSec: number;
  /** Where the ball peaked. */
  peakXPx: number;
  peakYPx: number;
  /** The target it was scored against, as it was then (so moving the targets later does not move this). */
  targetXPx: number;
  targetYPx: number;
  radiusPx: number;
}

export interface ActiveFeedback {
  entry: FeedbackEntry;
  /** Seconds since the feedback started, 0 up to the longest life. */
  ageSec: number;
}

/** 1 at the start, falling linearly to 0 at `lifeSec`, and 0 outside [0, lifeSec]. */
/** Extra size of the center dot's pop (0 = none) at an age: swells to `peak` at the middle, then settles. */
export function pulseBump(ageSec: number, peak = 1.5): number {
  if (!(ageSec >= 0) || ageSec >= pulseSec) return 0;
  return peak * Math.sin((Math.PI * ageSec) / pulseSec);
}

export function fadeAlpha(ageSec: number, lifeSec: number): number {
  if (!(lifeSec > 0) || !(ageSec >= 0) || ageSec >= lifeSec) return 0;
  return 1 - ageSec / lifeSec;
}

/**
 * The tone for a hit, in Hz: one octave from 440 Hz (an edge hit) to 880 Hz (dead center), rising
 * smoothly with the score, so a better throw sounds higher.
 */
export function toneFrequencyHz(score: number): number {
  const clamped = Math.min(Math.max(Number.isFinite(score) ? score : 0, 0), 100);
  return 440 * 2 ** (clamped / 100);
}

export class FeedbackLog {
  private entries: FeedbackEntry[] = [];

  /** Records a result, shown from the frame it was detected on. */
  add(result: HitResult): FeedbackEntry {
    const entry: FeedbackEntry = {
      hit: result.hit,
      side: result.side,
      score: result.score,
      atSec: result.peak.detectedSec,
      peakXPx: result.peak.xPx,
      peakYPx: result.peak.yPx,
      targetXPx: result.peak.xPx - result.dxPx,
      targetYPx: result.peak.yPx - result.dyPx,
      radiusPx: result.radiusPx,
    };
    this.entries.push(entry);
    if (this.entries.length > maxEntries) this.entries.splice(0, this.entries.length - maxEntries);
    return entry;
  }

  /**
   * The feedback to draw at media time `nowSec`, oldest first. Entries older than the longest life
   * are forgotten, and so are entries from the future (time went backwards: a seek or a loop).
   */
  active(nowSec: number): ActiveFeedback[] {
    this.entries = this.entries.filter(
      (e) => nowSec - e.atSec >= 0 && nowSec - e.atSec < maxLifeSec,
    );
    return this.entries.map((entry) => ({ entry, ageSec: nowSec - entry.atSec }));
  }

  clear(): void {
    this.entries = [];
  }
}
