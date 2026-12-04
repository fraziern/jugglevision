/**
 * The pattern box (SPEC 3.2): the rectangle the juggler marks around the pattern, which the
 * targets (3.3) are placed against. Pure: no DOM, no clock. Everything is in *unmirrored* video
 * pixels (CLAUDE.md); mirroring is a display transform in `ui/`.
 *
 * `PatternBoxEditor` holds the box and turns pointer events (already converted to video pixels)
 * into edits: drag in empty space to draw a box, drag an edge or corner to resize it, drag the
 * inside to move it. It also keeps the box across a source switch, scaling it when the new
 * source's frame has another size.
 */

export interface PatternBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Which part of the box a drag grabs. */
export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Smallest box side kept, in video px: a click without a drag makes no box. */
export const minBoxSidePx = 8;

const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);

/** Orders the corners so x1 < x2 and y1 < y2, and clamps the box to the frame. */
export function normalizeBox(box: PatternBox, widthPx: number, heightPx: number): PatternBox {
  return {
    x1: clamp(Math.min(box.x1, box.x2), widthPx),
    y1: clamp(Math.min(box.y1, box.y2), heightPx),
    x2: clamp(Math.max(box.x1, box.x2), widthPx),
    y2: clamp(Math.max(box.y1, box.y2), heightPx),
  };
}

export function isUsableBox(box: PatternBox): boolean {
  return box.x2 - box.x1 >= minBoxSidePx && box.y2 - box.y1 >= minBoxSidePx;
}

/** The x of the box's vertical center line: the targets are symmetrical about it (SPEC 3.3). */
export function centerXPx(box: PatternBox): number {
  return (box.x1 + box.x2) / 2;
}

/**
 * What a pointer at (x, y) grabs: an edge or corner within `tolPx` (video px) wins over the
 * inside, which moves the box. Null when the pointer is outside the box and its reach.
 */
export function hitTest(box: PatternBox, x: number, y: number, tolPx: number): Handle | null {
  if (x < box.x1 - tolPx || x > box.x2 + tolPx || y < box.y1 - tolPx || y > box.y2 + tolPx) {
    return null;
  }
  const n = Math.abs(y - box.y1) <= tolPx;
  const s = Math.abs(y - box.y2) <= tolPx;
  const w = Math.abs(x - box.x1) <= tolPx;
  const e = Math.abs(x - box.x2) <= tolPx;
  // On a tiny box both edges are within reach: take the nearer one.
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

/**
 * The box after dragging `handle` by (dx, dy) video px from `start`. A move keeps the size and
 * stops at the frame edges; a resize may drag an edge past its opposite (the corners swap) and
 * stops at the frame edges. A result smaller than `minBoxSidePx` is refused (the start box).
 */
export function dragBox(
  start: PatternBox,
  handle: Handle,
  dx: number,
  dy: number,
  widthPx: number,
  heightPx: number,
): PatternBox {
  if (handle === 'move') {
    const ddx = Math.min(Math.max(dx, -start.x1), widthPx - start.x2);
    const ddy = Math.min(Math.max(dy, -start.y1), heightPx - start.y2);
    return { x1: start.x1 + ddx, x2: start.x2 + ddx, y1: start.y1 + ddy, y2: start.y2 + ddy };
  }
  const box = { ...start };
  if (handle.includes('n')) box.y1 += dy;
  if (handle.includes('s')) box.y2 += dy;
  if (handle.includes('w')) box.x1 += dx;
  if (handle.includes('e')) box.x2 += dx;
  const result = normalizeBox(box, widthPx, heightPx);
  return isUsableBox(result) ? result : start;
}

/** The box moved to another frame size, keeping its place relative to the frame. */
export function scaleBox(
  box: PatternBox,
  from: { widthPx: number; heightPx: number },
  to: { widthPx: number; heightPx: number },
): PatternBox {
  const sx = to.widthPx / from.widthPx;
  const sy = to.heightPx / from.heightPx;
  return { x1: box.x1 * sx, x2: box.x2 * sx, y1: box.y1 * sy, y2: box.y2 * sy };
}

function sameBox(a: PatternBox | null, b: PatternBox): boolean {
  return a !== null && a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2;
}

type Drag =
  | { kind: 'edit'; handle: Handle; start: PatternBox; fromX: number; fromY: number }
  | { kind: 'draw'; fromX: number; fromY: number };

export class PatternBoxEditor {
  private boxValue: PatternBox | null = null;
  private draft: PatternBox | null = null;
  private drag: Drag | null = null;
  private frameWidthPx = 0;
  private frameHeightPx = 0;

  /** The committed box, or null. */
  get box(): PatternBox | null {
    return this.boxValue;
  }

  /** What to draw: the box being drawn if there is one, else the committed box. */
  get displayBox(): PatternBox | null {
    return this.draft ?? this.boxValue;
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  /** The frame the box is in; zero until `setFrame` has been called. */
  get frameSize(): { widthPx: number; heightPx: number } {
    return { widthPx: this.frameWidthPx, heightPx: this.frameHeightPx };
  }

  /**
   * The frame the pointer coordinates are in. When it changes (another source, or a camera that
   * changed resolution) the box keeps its place relative to the frame; a drag in progress ends.
   */
  setFrame(widthPx: number, heightPx: number): void {
    if (!(widthPx > 0) || !(heightPx > 0)) return;
    if (widthPx === this.frameWidthPx && heightPx === this.frameHeightPx) return;
    if (this.boxValue !== null && this.frameWidthPx > 0 && this.frameHeightPx > 0) {
      this.boxValue = scaleBox(
        this.boxValue,
        { widthPx: this.frameWidthPx, heightPx: this.frameHeightPx },
        { widthPx, heightPx },
      );
    }
    this.drag = null;
    this.draft = null;
    this.frameWidthPx = widthPx;
    this.frameHeightPx = heightPx;
  }

  /** What a pointer at (x, y) would grab, for the cursor. Null over empty space. */
  hover(x: number, y: number, tolPx: number): Handle | null {
    return this.boxValue === null ? null : hitTest(this.boxValue, x, y, tolPx);
  }

  /** Starts a drag at (x, y): on the box it resizes or moves it, elsewhere it draws a new one. */
  pointerDown(x: number, y: number, tolPx: number): void {
    if (this.frameWidthPx === 0) return;
    const handle = this.hover(x, y, tolPx);
    this.drag =
      handle !== null && this.boxValue !== null
        ? { kind: 'edit', handle, start: this.boxValue, fromX: x, fromY: y }
        : { kind: 'draw', fromX: x, fromY: y };
  }

  pointerMove(x: number, y: number): void {
    const drag = this.drag;
    if (drag === null) return;
    if (drag.kind === 'edit') {
      this.boxValue = dragBox(
        drag.start,
        drag.handle,
        x - drag.fromX,
        y - drag.fromY,
        this.frameWidthPx,
        this.frameHeightPx,
      );
      return;
    }
    const draft = normalizeBox(
      { x1: drag.fromX, y1: drag.fromY, x2: x, y2: y },
      this.frameWidthPx,
      this.frameHeightPx,
    );
    this.draft = isUsableBox(draft) ? draft : null;
  }

  /** Ends the drag. A drawn box replaces the old one only if it is big enough. Returns true if the box changed. */
  pointerUp(): boolean {
    const drag = this.drag;
    this.drag = null;
    if (drag === null) return false;
    if (drag.kind === 'edit') return !sameBox(this.boxValue, drag.start);
    const draft = this.draft;
    this.draft = null;
    if (draft === null) return false;
    this.boxValue = draft;
    return true;
  }

  /** Abandons the drag (Escape): an edit goes back to where it started, a drawn box is dropped. */
  cancel(): void {
    const drag = this.drag;
    if (drag?.kind === 'edit') this.boxValue = drag.start;
    this.drag = null;
    this.draft = null;
  }

  /** Removes the box. */
  clear(): void {
    this.boxValue = null;
    this.draft = null;
    this.drag = null;
  }

  /** Sets the box directly (for a saved setup), clamped to the frame. */
  setBox(box: PatternBox): void {
    const normalized =
      this.frameWidthPx > 0 ? normalizeBox(box, this.frameWidthPx, this.frameHeightPx) : box;
    this.boxValue = isUsableBox(normalized) ? normalized : null;
  }
}
