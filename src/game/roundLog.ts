/**
 * What the round dashboard (SPEC 5.8) keeps of a round: one entry per scored throw, on a round
 * timeline. Pure: no DOM, no clock; times come from frame `mediaTime`.
 */
import type { HitResult, Side } from './hits';

export interface RoundThrow {
  /** The apex, in seconds of footage since the round began. */
  tSec: number;
  /** Throws in different segments have a seek or loop between them: no interval spans one. */
  segment: number;
  /** Video-space side (see `Side`); the UI maps it to the side on screen. */
  side: Side;
  hit: boolean;
  score: number;
  /** The apex, unmirrored video pixels. */
  xPx: number;
  yPx: number;
  /** Offset from the target center in target radii: above it is positive. */
  upRadii: number;
  /** Offset from the target center in target radii: away from the pattern's center line is positive. */
  outRadii: number;
}

/**
 * Seconds of footage since `reset`, from frame media times. Media time itself will not do: a clip
 * loops or is sought back. A discontinuity adds no time and starts a new segment.
 */
export class RoundTimeline {
  private lastSec: number | null = null;
  private elapsed = 0;
  private segmentIndex = 0;

  get elapsedSec(): number {
    return this.elapsed;
  }

  get segment(): number {
    return this.segmentIndex;
  }

  reset(): void {
    this.lastSec = null;
    this.elapsed = 0;
    this.segmentIndex = 0;
  }

  advance(mediaTimeSec: number, discontinuity: boolean): void {
    if (this.lastSec !== null) {
      if (discontinuity) this.segmentIndex++;
      else this.elapsed += Math.max(0, mediaTimeSec - this.lastSec);
    }
    this.lastSec = mediaTimeSec;
  }

  /** The round time of a media time at or shortly before the last frame's (a peak's apex). */
  timeOf(mediaTimeSec: number): number {
    if (this.lastSec === null) return this.elapsed;
    return Math.max(0, this.elapsed - (this.lastSec - mediaTimeSec));
  }
}

export function roundThrow(result: HitResult, timeline: RoundTimeline): RoundThrow {
  const { peak, side, dxPx, dyPx, radiusPx } = result;
  return {
    tSec: timeline.timeOf(peak.tSec),
    segment: timeline.segment,
    side,
    hit: result.hit,
    score: result.score,
    xPx: peak.xPx,
    yPx: peak.yPx,
    upRadii: -dyPx / radiusPx,
    outRadii: (side === 'left' ? -dxPx : dxPx) / radiusPx,
  };
}
