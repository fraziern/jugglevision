import type { Box } from '../detect/types';
import { ballIds, type BallId, type FrameLabel, type LabelBox } from './labels';

/** The lit ball colors, in the labeler's order (every ball id but 'unknown'). */
const ballColors = ballIds.filter((id): id is Exclude<BallId, 'unknown'> => id !== 'unknown');

/** Which part of a box a drag grabs. */
export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface Hit {
  index: number;
  handle: Handle;
}

/** Smallest box side kept, in video px (a click without a drag makes no box). */
export const minBoxSidePx = 3;

/** Orders corners so x1 < x2 and y1 < y2, and clamps the box to the frame. */
export function normalizeBox(box: LabelBox, widthPx: number, heightPx: number): LabelBox {
  const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);
  return {
    ball: box.ball,
    x1: clamp(Math.min(box.x1, box.x2), widthPx),
    y1: clamp(Math.min(box.y1, box.y2), heightPx),
    x2: clamp(Math.max(box.x1, box.x2), widthPx),
    y2: clamp(Math.max(box.y1, box.y2), heightPx),
  };
}

export function isUsableBox(box: LabelBox): boolean {
  return box.x2 - box.x1 >= minBoxSidePx && box.y2 - box.y1 >= minBoxSidePx;
}

/**
 * Finds what a pointer at (x, y) grabs. Edges and corners within tolPx (video px) win over
 * the interior; the selected box is checked first, then the smallest box containing the
 * point, so a small ball box inside a larger one stays reachable.
 */
export function hitTest(
  boxes: readonly LabelBox[],
  x: number,
  y: number,
  tolPx: number,
  selected: number | null,
): Hit | null {
  const order = boxes.map((_, i) => i);
  order.sort((a, b) => {
    if (a === selected) return -1;
    if (b === selected) return 1;
    return area(boxes[a]) - area(boxes[b]);
  });
  for (const index of order) {
    const handle = handleAt(boxes[index], x, y, tolPx);
    if (handle !== null) return { index, handle };
  }
  return null;
}

function area(box: LabelBox | undefined): number {
  return box === undefined ? 0 : (box.x2 - box.x1) * (box.y2 - box.y1);
}

function handleAt(box: LabelBox | undefined, x: number, y: number, tolPx: number): Handle | null {
  if (box === undefined) return null;
  if (x < box.x1 - tolPx || x > box.x2 + tolPx || y < box.y1 - tolPx || y > box.y2 + tolPx) {
    return null;
  }
  const n = Math.abs(y - box.y1) <= tolPx;
  const s = Math.abs(y - box.y2) <= tolPx;
  const w = Math.abs(x - box.x1) <= tolPx;
  const e = Math.abs(x - box.x2) <= tolPx;
  // On a tiny box both edges are within reach; take the nearer one.
  const ns =
    n && s ? (Math.abs(y - box.y1) <= Math.abs(y - box.y2) ? 'n' : 's') : n ? 'n' : s ? 's' : '';
  const we =
    w && e ? (Math.abs(x - box.x1) <= Math.abs(x - box.x2) ? 'w' : 'e') : w ? 'w' : e ? 'e' : '';
  const name = ns + we;
  if (name === '') {
    const inside = x >= box.x1 && x <= box.x2 && y >= box.y1 && y <= box.y2;
    return inside ? 'move' : null;
  }
  return name as Handle;
}

/** The box after dragging `handle` by (dx, dy) video px from `start`. Corners may cross. */
export function dragBox(
  start: LabelBox,
  handle: Handle,
  dx: number,
  dy: number,
  widthPx: number,
  heightPx: number,
): LabelBox {
  if (handle === 'move') {
    // Keep the size; stop at the frame edges.
    const ddx = Math.min(Math.max(dx, -start.x1), widthPx - start.x2);
    const ddy = Math.min(Math.max(dy, -start.y1), heightPx - start.y2);
    return {
      ...start,
      x1: start.x1 + ddx,
      x2: start.x2 + ddx,
      y1: start.y1 + ddy,
      y2: start.y2 + ddy,
    };
  }
  const box = { ...start };
  if (handle.includes('n')) box.y1 += dy;
  if (handle.includes('s')) box.y2 += dy;
  if (handle.includes('w')) box.x1 += dx;
  if (handle.includes('e')) box.x2 += dx;
  return normalizeBox(box, widthPx, heightPx);
}

/**
 * After a box is deleted from an unaccepted frame: if exactly one box is 'unknown' and the
 * others hold two different colors, it must be the missing color (each color is one ball),
 * so it gets that color. Any other mix is returned unchanged.
 */
export function fillMissingColor(boxes: readonly LabelBox[]): LabelBox[] {
  const unknown = boxes.filter((b) => b.ball === 'unknown');
  const colors = new Set(boxes.filter((b) => b.ball !== 'unknown').map((b) => b.ball));
  const missing = ballColors.filter((id) => !colors.has(id));
  const only = missing[0];
  if (unknown.length !== 1 || boxes.length !== 3 || colors.size !== 2 || only === undefined) {
    return [...boxes];
  }
  return boxes.map((b) => (b.ball === 'unknown' ? { ...b, ball: only } : b));
}

/**
 * The boxes after deleting box i. Frames not yet accepted also get fillMissingColor;
 * accepted frames are edited exactly as asked.
 */
export function removeBox(boxes: readonly LabelBox[], i: number, accepted: boolean): LabelBox[] {
  const rest = boxes.filter((_, j) => j !== i);
  return accepted ? rest : fillMissingColor(rest);
}

/** The identity for a new box: the first of red/green/blue not yet in the frame. */
export function nextBallId(boxes: readonly LabelBox[]): BallId {
  for (const id of ballColors) {
    if (!boxes.some((b) => b.ball === id)) return id;
  }
  return 'unknown';
}

/**
 * Suggested boxes for a new frame from the nearest accepted frames before it. With two
 * frames, each ball keeps its velocity (matched by identity; 'unknown' boxes are copied);
 * with one, boxes are copied. Gaps over maxGapSec suggest nothing: the balls have moved on.
 */
export function carryOver(
  prev: readonly FrameLabel[],
  tSec: number,
  widthPx: number,
  heightPx: number,
  maxGapSec = 0.25,
): LabelBox[] {
  const [a, b] = prev;
  if (a === undefined || tSec - a.tSec > maxGapSec || tSec <= a.tSec) return [];
  return a.boxes
    .map((box) => {
      const earlier =
        b === undefined || box.ball === 'unknown'
          ? undefined
          : b.boxes.find((o) => o.ball === box.ball);
      if (b === undefined || earlier === undefined || a.tSec <= b.tSec) return { ...box };
      const k = (tSec - a.tSec) / (a.tSec - b.tSec);
      const dx = (box.x1 + box.x2 - earlier.x1 - earlier.x2) / 2;
      const dy = (box.y1 + box.y2 - earlier.y1 - earlier.y2) / 2;
      return dragBox(box, 'move', dx * k, dy * k, widthPx, heightPx);
    })
    .filter(isUsableBox);
}

/**
 * A model detection with the ball the model named: its color class, or 'unknown' (an unlit
 * ball, or a single-class model).
 */
export type ModelBox = Box & { ball: BallId };

/** Both identities are known and differ, so they can't be the same ball. */
function conflicting(a: BallId, b: BallId): boolean {
  return a !== 'unknown' && b !== 'unknown' && a !== b;
}

/**
 * Combines model detections with the boxes already on a frame (carried over, or the user's).
 * A matched box moves to its detection's position. Matching is greedy, nearest first (between
 * centers), in three passes, each over the boxes and detections still unmatched:
 * 1. A box and a detection of the same known color, within maxJumpPx. The model's color
 *    outranks distance, so a box can move onto a neighbor's spot if that ball is its color,
 *    or onto a same-colored false positive within the cap (every suggestion is checked).
 * 2. Within the box's reach (twice its larger side, at least minReachPx).
 * 3. Within maxJumpPx: a fast ball can outrun a carried-over guess, and a stale box plus a
 *    duplicate model box is worse. In passes 1 and 3, the cap keeps a false positive
 *    farther away from taking a missed ball's identity.
 * A box and a detection with different known colors never match. Boxes left unmatched stay
 * as they are (the model may have missed a ball); detections left over are appended as new
 * boxes. Colors: a known box keeps its own. A matched 'unknown' box (in box order), then each
 * new box (in detection order, which is by score), takes the model's color unless a box on
 * the frame already has it, else 'unknown': each color is one ball. Existing boxes keep
 * their indices.
 */
export function mergeDetections(
  current: readonly LabelBox[],
  detected: readonly ModelBox[],
  maxJumpPx: number,
  minReachPx = 60,
): LabelBox[] {
  const center = (b: Box): [number, number] => [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
  const matchOf = new Map<number, number>(); // current index -> detection index
  const claimed = new Set<number>();
  /** Matches unmatched pairs within maxPx(box), nearest first, among those `allowed`. */
  const pass = (
    maxPx: (box: LabelBox) => number,
    allowed: (box: LabelBox, det: ModelBox) => boolean,
  ): void => {
    const pairs: { i: number; j: number; d: number }[] = [];
    current.forEach((box, i) => {
      if (matchOf.has(i)) return;
      const [cx, cy] = center(box);
      detected.forEach((det, j) => {
        if (claimed.has(j) || conflicting(box.ball, det.ball) || !allowed(box, det)) return;
        const [dx, dy] = center(det);
        const d = Math.hypot(dx - cx, dy - cy);
        if (d <= maxPx(box)) pairs.push({ i, j, d });
      });
    });
    pairs.sort((p, q) => p.d - q.d);
    for (const { i, j } of pairs) {
      if (matchOf.has(i) || claimed.has(j)) continue;
      matchOf.set(i, j);
      claimed.add(j);
    }
  };
  const anyPair = (): boolean => true;
  pass(
    () => maxJumpPx,
    (box, det) => box.ball !== 'unknown' && box.ball === det.ball,
  );
  pass((box) => Math.max(minReachPx, 2 * Math.max(box.x2 - box.x1, box.y2 - box.y1)), anyPair);
  pass(() => maxJumpPx, anyPair);
  const used = new Set<BallId>(current.map((box) => box.ball));
  const colorFor = (ball: BallId): BallId => {
    if (ball === 'unknown' || used.has(ball)) return 'unknown';
    used.add(ball);
    return ball;
  };
  const merged = current.map((box, i) => {
    const det = detected[matchOf.get(i) ?? -1];
    return det === undefined
      ? { ...box }
      : {
          ball: box.ball === 'unknown' ? colorFor(det.ball) : box.ball,
          x1: det.x1,
          y1: det.y1,
          x2: det.x2,
          y2: det.y2,
        };
  });
  detected.forEach((det, j) => {
    if (!claimed.has(j))
      merged.push({ ball: colorFor(det.ball), x1: det.x1, y1: det.y1, x2: det.x2, y2: det.y2 });
  });
  return merged;
}
