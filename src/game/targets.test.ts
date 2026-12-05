import { describe, expect, it } from 'vitest';
import type { PatternBox } from './patternBox';
import {
  TargetEditor,
  defaultTarget,
  insideCircle,
  maxRadiusFrac,
  minRadiusFrac,
  targetCircles,
} from './targets';

const box: PatternBox = { x1: 100, y1: 50, x2: 500, y2: 450 }; // 400×400, center line at x = 300
const W = 640;
const H = 480;

describe('target geometry', () => {
  it('puts the default circles in the top corners, touching the top and side edges', () => {
    const { left, right } = targetCircles(box, defaultTarget(box));
    expect(right.radiusPx).toBeCloseTo(40);
    expect(right.xPx).toBeCloseTo(460); // 500 - radius
    expect(right.yPx).toBeCloseTo(90); // 50 + radius
    expect(left.xPx).toBeCloseTo(140);
    expect(left.yPx).toBeCloseTo(90);
  });

  it('always makes the second circle the mirror image about the center line', () => {
    for (const target of [
      { xFrac: 0.3, yFrac: -0.2, radiusFrac: 0.05 },
      { xFrac: 0.9, yFrac: 0.5, radiusFrac: 0.2 },
      { xFrac: 0, yFrac: 0.1, radiusFrac: 0.1 },
    ]) {
      const { left, right } = targetCircles(box, target);
      expect(left.xPx + right.xPx).toBeCloseTo(600); // twice the center line
      expect(left.yPx).toBe(right.yPx);
      expect(left.radiusPx).toBe(right.radiusPx);
    }
  });

  it('follows the box: moved, resized or rescaled', () => {
    const t = defaultTarget(box);
    const moved = targetCircles({ x1: 200, y1: 150, x2: 600, y2: 550 }, t);
    expect(moved.right.xPx).toBeCloseTo(560);
    expect(moved.right.yPx).toBeCloseTo(190);
    const doubled = targetCircles({ x1: 200, y1: 100, x2: 1000, y2: 900 }, t);
    expect(doubled.right.radiusPx).toBeCloseTo(80);
    expect(doubled.right.xPx).toBeCloseTo(920);
  });

  it('keeps the circles inside a box too narrow for the radius', () => {
    const narrow = { x1: 0, y1: 0, x2: 100, y2: 400 };
    const t = defaultTarget(narrow, 0.5); // a radius of half the width
    expect(t.xFrac).toBe(0); // both circles meet on the center line, not past it
    expect(defaultTarget(narrow, 0.25).xFrac).toBeCloseTo(0.5);
  });

  it('tests a point against a circle, with reach', () => {
    const c = { xPx: 10, yPx: 10, radiusPx: 5 };
    expect(insideCircle(c, 13, 14)).toBe(true); // exactly 5 away
    expect(insideCircle(c, 14, 14)).toBe(false);
    expect(insideCircle(c, 14, 14, 1)).toBe(true);
  });
});

describe('TargetEditor', () => {
  const make = (
    b: PatternBox | null = box,
  ): { editor: TargetEditor; setBox: (v: PatternBox | null) => void } => {
    let current = b;
    const editor = new TargetEditor(() => current);
    editor.setFrame(W, H);
    return {
      editor,
      setBox: (v) => {
        current = v;
      },
    };
  };

  it('has no target until there is a box, then defaults to the top corners', () => {
    const { editor, setBox } = make(null);
    expect(editor.circles).toBeNull();
    expect(editor.target).toBeNull();
    setBox(box);
    expect(editor.circles?.right.xPx).toBeCloseTo(460);
  });

  it('dragging the right circle moves both symmetrically, without a jump on grab', () => {
    const { editor } = make();
    editor.pointerDown(465, 95, 4); // 5 px right of and below the right circle's center
    editor.pointerMove(425, 195);
    expect(editor.pointerUp()).toBe(true);
    const c = editor.circles;
    expect(c?.right.xPx).toBeCloseTo(420);
    expect(c?.right.yPx).toBeCloseTo(190);
    expect(c?.left.xPx).toBeCloseTo(180); // mirror
    expect(c?.left.yPx).toBeCloseTo(190);
  });

  it('dragging the left circle moves both too', () => {
    const { editor } = make();
    editor.pointerDown(140, 90, 4);
    editor.pointerMove(200, 150);
    editor.pointerUp();
    const c = editor.circles;
    expect(c?.left.xPx).toBeCloseTo(200);
    expect(c?.right.xPx).toBeCloseTo(400);
    expect(c?.left.yPx).toBeCloseTo(150);
  });

  it('dragging one circle across the center line swaps the sides, still symmetrical', () => {
    const { editor } = make();
    editor.pointerDown(460, 90, 4);
    editor.pointerMove(150, 90); // over to the left half
    editor.pointerUp();
    const c = editor.circles;
    expect(c?.left.xPx).toBeCloseTo(150);
    expect(c?.right.xPx).toBeCloseTo(450);
  });

  it('keeps the circles inside the frame', () => {
    const { editor, setBox } = make({ x1: 400, y1: 100, x2: 600, y2: 300 }); // center line 500
    editor.pointerDown(
      ...(() => {
        const c = editor.circles;
        return [c?.right.xPx ?? 0, c?.right.yPx ?? 0, 4] as [number, number, number];
      })(),
    );
    editor.pointerMove(9999, 9999);
    editor.pointerUp();
    const c = editor.circles;
    expect(c?.right.xPx).toBeCloseTo(W); // frame edge 640 (the left one would be at 360)
    expect(c?.right.yPx).toBeCloseTo(H);
    setBox(null);
    expect(editor.circles).toBeNull();
  });

  it('grabs nothing on empty space', () => {
    const { editor } = make();
    editor.pointerDown(300, 300, 4);
    expect(editor.dragging).toBe(false);
    expect(editor.hover(300, 300, 4)).toBeNull();
    expect(editor.hover(460, 90, 4)).toBe('right');
    expect(editor.hover(140, 90, 4)).toBe('left');
  });

  it('cancel puts the target back; a grab that did not move is no change', () => {
    const { editor } = make();
    const before = editor.circles;
    editor.pointerDown(460, 90, 4);
    editor.pointerMove(400, 200);
    editor.cancel();
    expect(editor.circles).toEqual(before);
    editor.pointerDown(460, 90, 4);
    editor.pointerMove(460, 90);
    expect(editor.pointerUp()).toBe(false);
  });

  it('a frame change ends a drag', () => {
    const { editor } = make();
    editor.pointerDown(460, 90, 4);
    editor.setFrame(1280, 960);
    expect(editor.dragging).toBe(false);
  });

  it('the radius slider sets the radius for both circles, within its range', () => {
    const { editor } = make();
    editor.setRadiusFrac(0.2);
    expect(editor.circles?.left.radiusPx).toBeCloseTo(80);
    expect(editor.circles?.right.radiusPx).toBeCloseTo(80);
    editor.setRadiusFrac(5);
    expect(editor.target?.radiusFrac).toBe(maxRadiusFrac);
    editor.setRadiusFrac(0);
    expect(editor.target?.radiusFrac).toBe(minRadiusFrac);
    editor.setRadiusFrac(Number.NaN);
    expect(editor.target?.radiusFrac).toBe(minRadiusFrac);
  });

  it('dragging keeps the radius; reset goes back to the corners and keeps the radius', () => {
    const { editor } = make();
    editor.setRadiusFrac(0.15);
    editor.pointerDown(
      ...(() => {
        const c = editor.circles;
        return [c?.right.xPx ?? 0, c?.right.yPx ?? 0, 4] as [number, number, number];
      })(),
    );
    editor.pointerMove(350, 300);
    editor.pointerUp();
    expect(editor.circles?.right.radiusPx).toBeCloseTo(60);
    editor.reset();
    expect(editor.circles?.right.radiusPx).toBeCloseTo(60);
    expect(editor.circles?.right.xPx).toBeCloseTo(440); // 500 - 60
    expect(editor.circles?.right.yPx).toBeCloseTo(110); // 50 + 60
  });

  it('keeps a radius set before there is a box, and mid-drag', () => {
    const { editor, setBox } = make(null);
    editor.setRadiusFrac(0.2);
    expect(editor.radiusFrac).toBe(0.2);
    setBox(box);
    expect(editor.circles?.right.radiusPx).toBeCloseTo(80);
    editor.pointerDown(
      ...(() => {
        const c = editor.circles;
        return [c?.right.xPx ?? 0, c?.right.yPx ?? 0, 4] as [number, number, number];
      })(),
    );
    editor.pointerMove(400, 150);
    editor.setRadiusFrac(0.05); // the slider, by keyboard, during the drag
    editor.pointerMove(390, 160);
    expect(editor.circles?.right.radiusPx).toBeCloseTo(20);
    editor.cancel();
    expect(editor.circles?.right.radiusPx).toBeCloseTo(20); // cancel keeps the new radius
  });

  it('dragging the edge of a circle resizes both about the grabbed center, and does not move them', () => {
    const { editor } = make();
    const before = editor.circles;
    const c = before?.right;
    if (c === undefined) throw new Error('no circles');
    expect(editor.onEdge(c.xPx + c.radiusPx - 2, c.yPx, 4)).toBe(true);
    expect(editor.onEdge(c.xPx, c.yPx, 4)).toBe(false); // the body moves
    editor.pointerDown(c.xPx + c.radiusPx - 2, c.yPx, 4);
    editor.pointerMove(c.xPx + 60, c.yPx + 80); // 100 px from the center: a quarter of the box
    expect(editor.radiusFrac).toBeCloseTo(0.25);
    expect(editor.circles?.right.xPx).toBeCloseTo(c.xPx);
    expect(editor.circles?.right.yPx).toBeCloseTo(c.yPx);
    expect(editor.circles?.left.radiusPx).toBeCloseTo(100);
    expect(editor.pointerUp()).toBe(true);
  });

  it('a resize is kept in the slider range and Escape puts the old radius back', () => {
    const { editor } = make();
    const c = editor.circles?.right;
    if (c === undefined) throw new Error('no circles');
    const old = editor.radiusFrac;
    editor.pointerDown(c.xPx + c.radiusPx, c.yPx, 4);
    editor.pointerMove(c.xPx + 5000, c.yPx);
    expect(editor.radiusFrac).toBe(0.25);
    editor.pointerMove(c.xPx, c.yPx);
    expect(editor.radiusFrac).toBe(0.02);
    editor.cancel();
    expect(editor.radiusFrac).toBe(old);
  });

  it('a tiny circle still has a body to grab', () => {
    const { editor } = make();
    editor.setRadiusFrac(0.02); // 8 px
    const c = editor.circles?.right;
    if (c === undefined) throw new Error('no circles');
    expect(editor.onEdge(c.xPx, c.yPx, 10)).toBe(false);
  });

  it('place is null until the target is made or moved, and survives losing the box', () => {
    const { editor, setBox } = make();
    expect(editor.place).toBeNull();
    editor.setTarget({ xFrac: 0.4, yFrac: 0.3 });
    setBox(null);
    expect(editor.place).toEqual({ xFrac: 0.4, yFrac: 0.3 });
  });

  it('setTarget places the target and keeps the slider radius', () => {
    const { editor } = make();
    editor.setRadiusFrac(0.15);
    editor.setTarget({ xFrac: 0.5, yFrac: 0.2 });
    expect(editor.target).toEqual({ xFrac: 0.5, yFrac: 0.2, radiusFrac: 0.15 });
    editor.setTarget({ xFrac: Number.NaN, yFrac: 0 });
    expect(editor.target?.xFrac).toBe(0.5); // a bad place is ignored
  });
});

describe('TargetEditor shift-drag', () => {
  const make = (): { editor: TargetEditor; box: () => PatternBox } => {
    let current: PatternBox = box;
    const editor = new TargetEditor(
      () => current,
      (b) => {
        current = b;
      },
    );
    editor.setFrame(W, H);
    return { editor, box: () => current };
  };

  it('moves both circles together by moving the box, from anywhere', () => {
    const { editor, box: boxNow } = make();
    const before = editor.circles;
    editor.pointerDown(10, 10, 4, true); // empty space, nowhere near a circle
    editor.pointerMove(40, 30);
    expect(editor.pointerUp()).toBe(true);
    const after = editor.circles;
    expect(boxNow()).toEqual({ x1: 130, y1: 70, x2: 530, y2: 470 });
    expect(after?.left.xPx).toBeCloseTo((before?.left.xPx ?? 0) + 30);
    expect(after?.right.xPx).toBeCloseTo((before?.right.xPx ?? 0) + 30);
    expect(after?.left.yPx).toBeCloseTo((before?.left.yPx ?? 0) + 20);
    // The spacing and the radius do not change.
    expect((after?.right.xPx ?? 0) - (after?.left.xPx ?? 0)).toBeCloseTo(
      (before?.right.xPx ?? 0) - (before?.left.xPx ?? 0),
    );
    expect(after?.left.radiusPx).toBeCloseTo(before?.left.radiusPx ?? 0);
  });

  it('keeps the box, and so the circles, inside the frame', () => {
    const { editor, box: boxNow } = make();
    editor.pointerDown(300, 200, 4, true);
    editor.pointerMove(300 + 5000, 200 - 5000);
    expect(boxNow()).toEqual({ x1: W - 400, y1: 0, x2: W, y2: 400 });
    editor.pointerMove(300 - 5000, 200 + 5000);
    expect(boxNow()).toEqual({ x1: 0, y1: H - 400, x2: 400, y2: H });
  });

  it('puts the box back on cancel, and does nothing without a way to move it', () => {
    const { editor, box: boxNow } = make();
    editor.pointerDown(300, 200, 4, true);
    editor.pointerMove(350, 220);
    editor.cancel();
    expect(boxNow()).toEqual(box);
    expect(editor.dragging).toBe(false);

    const plain = new TargetEditor(() => box);
    plain.setFrame(W, H);
    plain.pointerDown(300, 200, 4, true);
    expect(plain.dragging).toBe(false);
  });

  it('a shift press without movement reports no change', () => {
    const { editor } = make();
    editor.pointerDown(300, 200, 4, true);
    expect(editor.pointerUp()).toBe(false);
  });
});
