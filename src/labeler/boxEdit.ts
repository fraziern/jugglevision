import type { BallId, FrameLabel, LabelBox } from './labels';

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

/** The identity for a new box: the first of red/green/blue not yet in the frame. */
export function nextBallId(boxes: readonly LabelBox[]): BallId {
  for (const id of ['red', 'green', 'blue'] as const) {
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
