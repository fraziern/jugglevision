/**
 * Label data for the ball labeler (SPEC 4.1). Boxes are in unmirrored source-video pixels.
 * One JSON file per clip, in fixtures-private/labels/ (never committed, SPEC D12).
 */

/**
 * Ball identity. build_dataset.py trains these as the model's classes, in this order (SPEC
 * 4.3); they're also tracker ground truth.
 */
export const ballIds = ['red', 'green', 'blue', 'unknown'] as const;
export type BallId = (typeof ballIds)[number];

export interface LabelBox {
  ball: BallId;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface FrameLabel {
  /** The frame's presentation time (rVFC mediaTime), seconds. */
  tSec: number;
  /** Zero boxes is a valid label: a frame with no visible ball (a negative example). */
  boxes: LabelBox[];
}

export interface ClipLabels {
  version: 1;
  clip: string;
  videoWidthPx: number;
  videoHeightPx: number;
  /** Accepted frames, sorted by tSec, unique by frameKey. */
  frames: FrameLabel[];
}

/** Stable id for a frame: its presentation time in whole microseconds, zero-padded. */
export function frameKey(tSec: number): string {
  return String(Math.round(tSec * 1e6)).padStart(10, '0');
}

export function emptyLabels(clip: string, videoWidthPx: number, videoHeightPx: number): ClipLabels {
  return { version: 1, clip, videoWidthPx, videoHeightPx, frames: [] };
}

export function findFrame(labels: ClipLabels, tSec: number): FrameLabel | undefined {
  const key = frameKey(tSec);
  return labels.frames.find((f) => frameKey(f.tSec) === key);
}

/** Adds or replaces the label for this frame, keeping frames sorted. */
export function upsertFrame(labels: ClipLabels, frame: FrameLabel): ClipLabels {
  const key = frameKey(frame.tSec);
  const frames = labels.frames.filter((f) => frameKey(f.tSec) !== key);
  frames.push({ tSec: frame.tSec, boxes: frame.boxes.map((b) => ({ ...b })) });
  frames.sort((a, b) => a.tSec - b.tSec);
  return { ...labels, frames };
}

export function removeFrame(labels: ClipLabels, tSec: number): ClipLabels {
  const key = frameKey(tSec);
  return { ...labels, frames: labels.frames.filter((f) => frameKey(f.tSec) !== key) };
}

/** The two closest accepted frames before tSec, nearest first. */
export function previousFrames(labels: ClipLabels, tSec: number): FrameLabel[] {
  const key = Number(frameKey(tSec));
  return labels.frames
    .filter((f) => Number(frameKey(f.tSec)) < key)
    .slice(-2)
    .reverse();
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Validates parsed JSON from disk; throws with a readable message if it isn't ClipLabels. */
export function parseLabels(json: unknown): ClipLabels {
  const bad = (what: string): never => {
    throw new Error(`Invalid labels file: ${what}`);
  };
  if (typeof json !== 'object' || json === null) return bad('not an object');
  const o = json as Record<string, unknown>;
  if (o.version !== 1) return bad('unsupported version');
  if (typeof o.clip !== 'string') return bad('clip');
  if (!isFiniteNumber(o.videoWidthPx) || !isFiniteNumber(o.videoHeightPx)) return bad('size');
  if (!Array.isArray(o.frames)) return bad('frames');
  const frames = o.frames.map((f: unknown): FrameLabel => {
    if (typeof f !== 'object' || f === null) return bad('frame');
    const fr = f as Record<string, unknown>;
    if (!isFiniteNumber(fr.tSec) || !Array.isArray(fr.boxes)) return bad('frame fields');
    const boxes = fr.boxes.map((b: unknown): LabelBox => {
      if (typeof b !== 'object' || b === null) return bad('box');
      const bx = b as Record<string, unknown>;
      const ball = ballIds.find((id) => id === bx.ball);
      if (ball === undefined) return bad('box ball');
      const { x1, y1, x2, y2 } = bx;
      if (!isFiniteNumber(x1) || !isFiniteNumber(y1) || !isFiniteNumber(x2) || !isFiniteNumber(y2))
        return bad('box coordinates');
      return { ball, x1, y1, x2, y2 };
    });
    return { tSec: fr.tSec, boxes };
  });
  frames.sort((a, b) => a.tSec - b.tSec);
  return {
    version: 1,
    clip: o.clip,
    videoWidthPx: o.videoWidthPx,
    videoHeightPx: o.videoHeightPx,
    frames,
  };
}

/** Accepted frames per clip; null when the clip has labels that couldn't be read. */
export type FrameCounts = ReadonlyMap<string, number | null>;

/** Clip menu text: the clip's frame count when it has any, "?" when it's unknown. */
export function clipOptionText(clip: string, counts: FrameCounts): string {
  const n = counts.get(clip);
  if (n === null) return `${clip} (?)`;
  return n === undefined || n === 0 ? clip : `${clip} (${String(n)})`;
}

/** Progress line for all clips, e.g. "All clips: 42 / 300 frames (1 clip unreadable)". */
export function totalText(counts: FrameCounts, targetFrames: number): string {
  let total = 0;
  let unreadable = 0;
  for (const n of counts.values()) {
    if (n === null) unreadable++;
    else total += n;
  }
  const note =
    unreadable === 0
      ? ''
      : ` (${String(unreadable)} clip${unreadable === 1 ? '' : 's'} unreadable)`;
  return `All clips: ${String(total)} / ${String(targetFrames)} frames${note}`;
}

/**
 * The ball each class id of a trained model stands for, from the class-names file train.py
 * writes next to the model ({"names": [...]}). A name that isn't a ball color (such as a
 * single-class model's "ball") is 'unknown'. Null if the file isn't valid.
 */
export function modelBallIds(json: unknown): BallId[] | null {
  if (typeof json !== 'object' || json === null || !('names' in json)) return null;
  const { names } = json;
  if (!Array.isArray(names) || names.length === 0) return null;
  if (!names.every((n): n is string => typeof n === 'string')) return null;
  return names.map((n) => ballIds.find((id) => id === n) ?? 'unknown');
}
