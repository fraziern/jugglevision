/**
 * The two symmetrical targets (SPEC 3.3). Pure: no DOM, no clock; unmirrored video pixels.
 *
 * One `Target` is stored, relative to the pattern box so it follows the box when that is moved,
 * resized or rescaled to another frame size; the second circle is always derived by mirroring about
 * the box's vertical center line (CLAUDE.md: targets are always symmetrical). The stored target is
 * the right-hand one: `xFrac` is its distance from the center line in half box widths, `yFrac` its
 * height below the box top in box heights (negative is above the box), `radiusFrac` its radius in
 * box widths (SPEC 5.2's difficulty presets are fractions of the box width).
 */
import { centerXPx, type PatternBox } from './patternBox';

export interface Target {
  xFrac: number;
  yFrac: number;
  radiusFrac: number;
}

export interface Circle {
  xPx: number;
  yPx: number;
  radiusPx: number;
}

export interface TargetPair {
  left: Circle;
  right: Circle;
}

/** Radius range of the slider, in box widths. */
export const minRadiusFrac = 0.02;
export const maxRadiusFrac = 0.25;
export const defaultRadiusFrac = 0.1;

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** The default: both circles in the top corners of the box, touching its top and side edges. */
export function defaultTarget(box: PatternBox, radiusFrac = defaultRadiusFrac): Target {
  const widthPx = box.x2 - box.x1;
  const heightPx = box.y2 - box.y1;
  const radiusPx = radiusFrac * widthPx;
  return {
    xFrac: Math.max(0, 1 - radiusPx / (widthPx / 2)),
    yFrac: radiusPx / heightPx,
    radiusFrac,
  };
}

/** The target's circle on the right of the center line, and its mirror image on the left. */
export function targetCircles(box: PatternBox, target: Target): TargetPair {
  const widthPx = box.x2 - box.x1;
  const heightPx = box.y2 - box.y1;
  const cx = centerXPx(box);
  const dxPx = target.xFrac * (widthPx / 2);
  const yPx = box.y1 + target.yFrac * heightPx;
  const radiusPx = target.radiusFrac * widthPx;
  return {
    left: { xPx: cx - dxPx, yPx, radiusPx },
    right: { xPx: cx + dxPx, yPx, radiusPx },
  };
}

/** Whether (x, y) is inside the circle, or within `tolPx` of its edge. */
export function insideCircle(c: Circle, x: number, y: number, tolPx = 0): boolean {
  return Math.hypot(x - c.xPx, y - c.yPx) <= c.radiusPx + tolPx;
}

/**
 * A drag moves the circles, or (grabbed at the edge) resizes them about the grabbed center, or
 * (with Shift, anywhere) shifts both together by moving the box they hang on.
 */
type Drag =
  | { mode: 'shift'; fromX: number; fromY: number; startBox: PatternBox; start: Target }
  | { mode: 'move'; grabDx: number; grabDy: number; start: Target }
  | { mode: 'resize'; centerXPx: number; centerYPx: number; start: Target };

/**
 * Holds the target and edits it with the pointer: drag either circle and both move, symmetrically
 * about the center line (dragging one across the line just swaps which side is which). The circle
 * centers stay inside the frame.
 */
export class TargetEditor {
  private targetValue: Target | null = null;
  /** The radius, kept apart from the target so it can be set before there is a box or mid-drag. */
  private radiusFracValue = defaultRadiusFrac;
  private drag: Drag | null = null;
  private frameWidthPx = 0;
  private frameHeightPx = 0;

  /**
   * `getBox` is the pattern box now, or null while there is none. `moveBox` puts the box
   * somewhere else (a shift-drag moves both targets by moving it); without it Shift does nothing.
   */
  constructor(
    private readonly getBox: () => PatternBox | null,
    private readonly moveBox: ((box: PatternBox) => void) | null = null,
  ) {}

  /** The target, made on first use from the default (needs a box); null while there is no box. */
  get target(): Target | null {
    if (this.targetValue === null) {
      const box = this.getBox();
      if (box === null) return null;
      this.targetValue = defaultTarget(box, this.radiusFracValue);
    }
    return this.targetValue;
  }

  /** Both circles now, or null while there is no box. */
  get circles(): TargetPair | null {
    const box = this.getBox();
    const target = this.target;
    return box === null || target === null ? null : targetCircles(box, target);
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  setFrame(widthPx: number, heightPx: number): void {
    if (!(widthPx > 0) || !(heightPx > 0)) return;
    if (widthPx === this.frameWidthPx && heightPx === this.frameHeightPx) return;
    this.drag = null; // the coordinates the drag was in are gone (the box scales on its own)
    this.frameWidthPx = widthPx;
    this.frameHeightPx = heightPx;
  }

  /** Which circle (if any) a pointer at (x, y) is over; the right one when both are in reach. */
  hover(x: number, y: number, tolPx: number): 'left' | 'right' | null {
    const pair = this.circles;
    if (pair === null) return null;
    const dRight = Math.hypot(x - pair.right.xPx, y - pair.right.yPx);
    const dLeft = Math.hypot(x - pair.left.xPx, y - pair.left.yPx);
    const reach = pair.right.radiusPx + tolPx;
    if (dRight > reach && dLeft > reach) return null;
    return dRight <= dLeft ? 'right' : 'left';
  }

  /** Whether (x, y) is on a circle's edge (its outer band, where a drag resizes) rather than in its body. */
  onEdge(x: number, y: number, tolPx: number): boolean {
    const side = this.hover(x, y, tolPx);
    const pair = this.circles;
    if (side === null || pair === null) return false;
    const c = pair[side];
    const d = Math.hypot(x - c.xPx, y - c.yPx);
    // A small circle keeps a body to grab: the edge band is at most the outer half.
    return d >= c.radiusPx - Math.min(tolPx, c.radiusPx / 2);
  }

  /**
   * Grabs the circle under the pointer. In its body, keeps the offset from the center so it does not
   * jump; at its edge, resizes. With `shift`, grabs both circles wherever the pointer is.
   */
  pointerDown(x: number, y: number, tolPx: number, shift = false): void {
    if (shift) {
      const startBox = this.getBox();
      const start = this.target;
      if (this.moveBox !== null && startBox !== null && start !== null) {
        this.drag = { mode: 'shift', fromX: x, fromY: y, startBox, start };
      }
      return;
    }
    const side = this.hover(x, y, tolPx);
    const pair = this.circles;
    const start = this.target;
    if (side === null || pair === null || start === null) return;
    const c = pair[side];
    this.drag = this.onEdge(x, y, tolPx)
      ? { mode: 'resize', centerXPx: c.xPx, centerYPx: c.yPx, start }
      : { mode: 'move', grabDx: x - c.xPx, grabDy: y - c.yPx, start };
  }

  pointerMove(x: number, y: number): void {
    const drag = this.drag;
    const box = this.getBox();
    if (drag === null || box === null) return;
    if (drag.mode === 'shift') {
      this.shiftBy(drag, x - drag.fromX, y - drag.fromY);
      return;
    }
    const widthPx = box.x2 - box.x1;
    const heightPx = box.y2 - box.y1;
    if (drag.mode === 'resize') {
      const radiusFrac = Math.hypot(x - drag.centerXPx, y - drag.centerYPx) / widthPx;
      this.setRadiusFrac(radiusFrac);
      return;
    }
    const cx = centerXPx(box);
    // Where the grabbed circle's center is now, as its distance from the center line (the other
    // circle is its mirror, so crossing the line just swaps the sides) and its height. The
    // circles may not leave the frame.
    const dxPx = Math.min(Math.abs(x - drag.grabDx - cx), cx, Math.max(0, this.frameWidthPx - cx));
    const yPx = clamp(y - drag.grabDy, 0, this.frameHeightPx);
    this.targetValue = {
      xFrac: dxPx / (widthPx / 2),
      yFrac: (yPx - box.y1) / heightPx,
      radiusFrac: this.radiusFracValue,
    };
  }

  /** Moves the box the drag started with by (dx, dy), keeping it and both circle centers in the frame. */
  private shiftBy(drag: Extract<Drag, { mode: 'shift' }>, dxPx: number, dyPx: number): void {
    const { left, right } = targetCircles(drag.startBox, drag.start);
    const b = drag.startBox;
    const w = this.frameWidthPx;
    const h = this.frameHeightPx;
    const dx =
      w > 0 ? clamp(dxPx, Math.max(-left.xPx, -b.x1), Math.min(w - right.xPx, w - b.x2)) : dxPx;
    const dy =
      h > 0 ? clamp(dyPx, Math.max(-left.yPx, -b.y1), Math.min(h - left.yPx, h - b.y2)) : dyPx;
    this.moveBox?.({ x1: b.x1 + dx, y1: b.y1 + dy, x2: b.x2 + dx, y2: b.y2 + dy });
  }

  /** Ends the drag. Returns true if the target moved. */
  pointerUp(): boolean {
    const drag = this.drag;
    this.drag = null;
    if (drag === null) return false;
    if (drag.mode === 'shift') {
      const box = this.getBox();
      return box === null || box.x1 !== drag.startBox.x1 || box.y1 !== drag.startBox.y1;
    }
    const t = this.targetValue;
    return (
      t === null ||
      t.xFrac !== drag.start.xFrac ||
      t.yFrac !== drag.start.yFrac ||
      t.radiusFrac !== drag.start.radiusFrac
    );
  }

  /** Abandons the drag: the target goes back to where it started. */
  cancel(): void {
    if (this.drag?.mode === 'shift') this.moveBox?.(this.drag.startBox);
    else if (this.drag !== null) {
      // A move keeps a radius set meanwhile (the slider); a resize puts its own change back.
      if (this.drag.mode === 'resize') this.radiusFracValue = this.drag.start.radiusFrac;
      this.targetValue = { ...this.drag.start, radiusFrac: this.radiusFracValue };
    }
    this.drag = null;
  }

  /** Where the target is, or null if it was never made or moved (reading it does not make the default). */
  get place(): { xFrac: number; yFrac: number } | null {
    const t = this.targetValue;
    return t === null ? null : { xFrac: t.xFrac, yFrac: t.yFrac };
  }

  /** Sets the target's place directly (for a saved setup); the radius stays the slider's. */
  setTarget(place: { xFrac: number; yFrac: number }): void {
    if (!Number.isFinite(place.xFrac) || !Number.isFinite(place.yFrac)) return;
    this.targetValue = { xFrac: place.xFrac, yFrac: place.yFrac, radiusFrac: this.radiusFracValue };
    this.drag = null;
  }

  /** The radius in box widths. */
  get radiusFrac(): number {
    return this.radiusFracValue;
  }

  /** Sets the radius (box widths), kept in the slider's range; fine before there is a box. */
  setRadiusFrac(radiusFrac: number): void {
    if (!Number.isFinite(radiusFrac)) return;
    this.radiusFracValue = clamp(radiusFrac, minRadiusFrac, maxRadiusFrac);
    if (this.targetValue !== null) {
      this.targetValue = { ...this.targetValue, radiusFrac: this.radiusFracValue };
    }
  }

  /** Puts the target back in the top corners of the box, keeping the radius. */
  reset(): void {
    const box = this.getBox();
    if (box === null) return;
    this.targetValue = defaultTarget(box, this.radiusFracValue);
    this.drag = null;
  }
}
