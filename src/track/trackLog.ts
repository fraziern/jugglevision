/**
 * The track log: what the tracker saw and decided, to replay or study a bad moment after the
 * fact (SPEC 2.8, first version). Pure: no DOM, no clock; every time is a media time in seconds,
 * every position is in unmirrored video pixels.
 *
 * Records, in the order they happened:
 *  - `f` a frame: `t`, and each track `[id, x, y, vx, vy, status, coastSec]` after advancing;
 *  - `d` a detector result: `now` (the frame being shown when it arrived), `t` (the frame it is
 *    of), boxes `[x1, y1, x2, y2, score]` plus `hueDeg, saturation` when the box has a color, and
 *    `cls`: the model's class id of each box (for the ball model, its color: 0 red, 1 green, 2 blue);
 *  - `b` a color-search answer: `now`, `t`, `id`, and `x`, `y`, `px` (colored pixels), or null;
 *  - `e` a tracker decision (a restart, an ignored blob, a birth, a death): see `TrackEvent`;
 *  - `n` a note: a seek or jump, or the moment the log was saved.
 * It keeps the most recent `maxRecords`, dropping the oldest in blocks.
 */
import type { Peak } from './peakDetector';
import type { Track, TrackEvent, TrackStatus } from './trackManager';

export type LogRecord =
  | { k: 'f'; t: number; tracks: LogTrack[] }
  | { k: 'd'; now: number; t: number; boxes: number[][]; cls?: number[] }
  | {
      k: 'b';
      now: number;
      t: number;
      id: number;
      x: number | null;
      y: number | null;
      px: number | null;
    }
  | ({ k: 'e' } & Record<string, number | string | boolean>)
  | { k: 'n'; t: number; what: string }
  | {
      /** A peak (SPEC 3.1): apex time, when it was detected, where, and what scoring did with it. */
      k: 'p';
      t: number;
      det: number;
      id: number;
      cls: number;
      x: number;
      y: number;
      rms: number;
      res: PeakOutcome;
      /** The target it was scored against (hit, miss), and the distance to its center. */
      tx?: number;
      ty?: number;
      r?: number;
      d?: number;
    };

/** What scoring did with a peak: hit, miss, ignored as a low pass, or not scored (targets off). */
export type PeakOutcome = 'hit' | 'miss' | 'low' | 'off';

/** `[id, x, y, vx, vy, status, coastSec]`, positions in px, velocities in px/s, rounded. */
export type LogTrack = [number, number, number, number, number, string, number];

export interface TrackLogMeta {
  clip: string;
  widthPx: number;
  heightPx: number;
  /** Tracker options in force, so the run can be reproduced. */
  options: Record<string, unknown>;
}

const statusLetter: Record<TrackStatus, string> = { tentative: 't', active: 'a', dormant: 'h' };

const round = (v: number, places = 0): number => {
  const m = 10 ** places;
  return Math.round(v * m) / m;
};

export class TrackLog {
  private records: LogRecord[] = [];

  constructor(private readonly maxRecords = 120_000) {}

  get length(): number {
    return this.records.length;
  }

  clear(): void {
    this.records = [];
  }

  /** The tracks after advancing to the frame at `tSec`. */
  frame(tSec: number, tracks: readonly Track[]): void {
    this.add({
      k: 'f',
      t: round(tSec, 3),
      tracks: tracks.map((t) => [
        t.id,
        round(t.xPx),
        round(t.yPx),
        round(t.vxPxPerS),
        round(t.vyPxPerS),
        statusLetter[t.status],
        round(t.coastSec, 3),
      ]),
    });
  }

  /** A detector result for the frame at `tSec`, arriving while `nowSec` was on screen. */
  detections(
    nowSec: number,
    tSec: number,
    boxes: readonly {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      score: number;
      hueDeg?: number;
      saturation?: number;
      classId?: number;
    }[],
  ): void {
    this.add({
      k: 'd',
      now: round(nowSec, 3),
      t: round(tSec, 3),
      boxes: boxes.map((b) => {
        const box = [round(b.x1), round(b.y1), round(b.x2), round(b.y2), round(b.score, 2)];
        // The box's LED color, when it has one: hue in degrees, saturation 0-1.
        return b.hueDeg === undefined || b.saturation === undefined
          ? box
          : [...box, round(b.hueDeg), round(b.saturation, 2)];
      }),
      ...(boxes.length > 0 && boxes.every((b) => b.classId !== undefined)
        ? { cls: boxes.map((b) => b.classId ?? 0) }
        : {}),
    });
  }

  /** A color-search answer: the blob found for track `id`, or null when it found none. */
  blob(
    nowSec: number,
    tSec: number,
    id: number,
    blob: { xPx: number; yPx: number; pixels: number } | null,
  ): void {
    this.add({
      k: 'b',
      now: round(nowSec, 3),
      t: round(tSec, 3),
      id,
      x: blob === null ? null : round(blob.xPx),
      y: blob === null ? null : round(blob.yPx),
      px: blob === null ? null : blob.pixels,
    });
  }

  event(e: TrackEvent): void {
    const rounded: Record<string, number | string | boolean> = { k: 'e' };
    for (const [key, value] of Object.entries(
      e as unknown as Record<string, number | string | boolean>,
    )) {
      rounded[key] = typeof value === 'number' ? round(value, key.endsWith('Sec') ? 3 : 0) : value;
    }
    this.add(rounded as LogRecord);
  }

  /** A peak and its outcome; `target` is the circle it was scored against, if it was. */
  peak(
    peak: Peak,
    outcome: PeakOutcome,
    target?: { xPx: number; yPx: number; radiusPx: number; distPx: number },
  ): void {
    this.add({
      k: 'p',
      t: round(peak.tSec, 3),
      det: round(peak.detectedSec, 3),
      id: peak.trackId,
      cls: peak.classId,
      x: round(peak.xPx, 1),
      y: round(peak.yPx, 1),
      rms: round(peak.rmsPx, 1),
      res: outcome,
      ...(target === undefined
        ? {}
        : {
            tx: round(target.xPx, 1),
            ty: round(target.yPx, 1),
            r: round(target.radiusPx, 1),
            d: round(target.distPx, 1),
          }),
    });
  }

  note(tSec: number, what: string): void {
    this.add({ k: 'n', t: round(tSec, 3), what });
  }

  /** Everything as a plain object, ready for `JSON.stringify`. */
  toJSON(meta: TrackLogMeta): {
    format: string;
    version: number;
    meta: TrackLogMeta;
    records: LogRecord[];
  } {
    return { format: 'juggle-targets-track-log', version: 1, meta, records: this.records };
  }

  private add(record: LogRecord): void {
    this.records.push(record);
    if (this.records.length > this.maxRecords) {
      this.records.splice(0, Math.ceil(this.maxRecords / 10));
    }
  }
}
