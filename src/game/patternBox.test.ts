import { describe, expect, it } from 'vitest';
import {
  PatternBoxEditor,
  centerXPx,
  dragBox,
  hitTest,
  isUsableBox,
  normalizeBox,
  scaleBox,
  type PatternBox,
} from './patternBox';

const box: PatternBox = { x1: 100, y1: 50, x2: 300, y2: 250 };
const W = 640;
const H = 360;

describe('pattern box geometry', () => {
  it('orders and clamps corners', () => {
    expect(normalizeBox({ x1: 700, y1: -5, x2: 20, y2: 400 }, W, H)).toEqual({
      x1: 20,
      y1: 0,
      x2: W,
      y2: H,
    });
  });

  it('rejects a box under the minimum side', () => {
    expect(isUsableBox({ x1: 0, y1: 0, x2: 7, y2: 100 })).toBe(false);
    expect(isUsableBox({ x1: 0, y1: 0, x2: 8, y2: 8 })).toBe(true);
  });

  it('has its center line halfway between the sides', () => {
    expect(centerXPx(box)).toBe(200);
  });

  it('hit-tests corners, edges, inside and outside', () => {
    expect(hitTest(box, 100, 50, 6)).toBe('nw');
    expect(hitTest(box, 300, 250, 6)).toBe('se');
    expect(hitTest(box, 300, 50, 6)).toBe('ne');
    expect(hitTest(box, 100, 250, 6)).toBe('sw');
    expect(hitTest(box, 200, 52, 6)).toBe('n');
    expect(hitTest(box, 298, 150, 6)).toBe('e');
    expect(hitTest(box, 200, 150, 6)).toBe('move');
    expect(hitTest(box, 50, 150, 6)).toBeNull();
    expect(hitTest(box, 104, 150, 6)).toBe('w'); // an edge beats the inside
  });

  it('moves without resizing and stops at the frame edge', () => {
    expect(dragBox(box, 'move', 10, -20, W, H)).toEqual({ x1: 110, y1: 30, x2: 310, y2: 230 });
    expect(dragBox(box, 'move', 9999, 9999, W, H)).toEqual({
      x1: W - 200,
      y1: H - 200,
      x2: W,
      y2: H,
    });
  });

  it('resizes by an edge or corner', () => {
    expect(dragBox(box, 'e', 40, 999, W, H)).toEqual({ ...box, x2: 340 });
    expect(dragBox(box, 'nw', -30, -20, W, H)).toEqual({ x1: 70, y1: 30, x2: 300, y2: 250 });
  });

  it('lets an edge cross the opposite one, and refuses a collapsed box', () => {
    expect(dragBox(box, 'e', -300, 0, W, H)).toEqual({ x1: 0, y1: 50, x2: 100, y2: 250 });
    expect(dragBox(box, 'e', -195, 0, W, H)).toEqual(box); // 5 px wide: refused
  });

  it('clamps a resize to the frame', () => {
    expect(dragBox(box, 'se', 9999, 9999, W, H)).toEqual({ ...box, x2: W, y2: H });
    expect(dragBox(box, 'nw', -9999, -9999, W, H)).toEqual({ ...box, x1: 0, y1: 0 });
  });

  it('on a tiny box takes the nearer edge', () => {
    const tiny = { x1: 100, y1: 100, x2: 110, y2: 110 };
    expect(hitTest(tiny, 102, 108, 8)).toBe('sw'); // both y edges in reach: the bottom is nearer
    expect(hitTest(tiny, 108, 102, 8)).toBe('ne');
  });

  it('scales with the frame', () => {
    expect(
      scaleBox(box, { widthPx: 640, heightPx: 360 }, { widthPx: 1280, heightPx: 720 }),
    ).toEqual({ x1: 200, y1: 100, x2: 600, y2: 500 });
  });
});

describe('PatternBoxEditor', () => {
  const editor = (): PatternBoxEditor => {
    const e = new PatternBoxEditor();
    e.setFrame(W, H);
    return e;
  };

  it('draws a box by dragging in empty space, showing a draft meanwhile', () => {
    const e = editor();
    e.pointerDown(300, 200, 6);
    e.pointerMove(100, 50);
    expect(e.box).toBeNull();
    expect(e.displayBox).toEqual({ x1: 100, y1: 50, x2: 300, y2: 200 });
    expect(e.pointerUp()).toBe(true);
    expect(e.box).toEqual({ x1: 100, y1: 50, x2: 300, y2: 200 });
    expect(e.dragging).toBe(false);
  });

  it('makes no box from a click', () => {
    const e = editor();
    e.pointerDown(300, 200, 6);
    e.pointerMove(302, 203);
    expect(e.pointerUp()).toBe(false);
    expect(e.box).toBeNull();
  });

  it('a saved box is set in its own frame and scaled to the next one', () => {
    const e = new PatternBoxEditor();
    expect(e.frameSize).toEqual({ widthPx: 0, heightPx: 0 });
    e.setFrame(400, 300);
    e.setBox({ x1: 40, y1: 30, x2: 200, y2: 150 });
    expect(e.frameSize).toEqual({ widthPx: 400, heightPx: 300 });
    e.setFrame(800, 600);
    expect(e.box).toEqual({ x1: 80, y1: 60, x2: 400, y2: 300 });
  });

  it('drags an existing box instead of drawing a new one, and reports a change', () => {
    const e = editor();
    e.setBox(box);
    e.pointerDown(200, 150, 6);
    e.pointerMove(210, 140);
    expect(e.pointerUp()).toBe(true);
    expect(e.box).toEqual({ x1: 110, y1: 40, x2: 310, y2: 240 });
  });

  it('reports no change for a grab that did not move', () => {
    const e = editor();
    e.setBox(box);
    e.pointerDown(200, 150, 6);
    e.pointerMove(200, 150);
    expect(e.pointerUp()).toBe(false);
  });

  it('drawing over the old box replaces it only when the new one is big enough', () => {
    const e = editor();
    e.setBox(box);
    e.pointerDown(400, 300, 6);
    e.pointerMove(402, 301);
    e.pointerUp();
    expect(e.box).toEqual(box);
    e.pointerDown(400, 300, 6);
    e.pointerMove(500, 340);
    e.pointerUp();
    expect(e.box).toEqual({ x1: 400, y1: 300, x2: 500, y2: 340 });
  });

  it('cancel restores an edit and drops a draft', () => {
    const e = editor();
    e.setBox(box);
    e.pointerDown(200, 150, 6);
    e.pointerMove(260, 190);
    e.cancel();
    expect(e.box).toEqual(box);
    expect(e.dragging).toBe(false);
    e.pointerDown(500, 300, 6);
    e.pointerMove(600, 350);
    e.cancel();
    expect(e.displayBox).toEqual(box);
  });

  it('keeps its place in the frame when the frame size changes, and ends a drag', () => {
    const e = editor();
    e.setBox(box);
    e.pointerDown(200, 150, 6);
    e.setFrame(1280, 720);
    expect(e.dragging).toBe(false);
    expect(e.box).toEqual({ x1: 200, y1: 100, x2: 600, y2: 500 });
    e.setFrame(1280, 720); // same size: no change
    expect(e.box).toEqual({ x1: 200, y1: 100, x2: 600, y2: 500 });
  });

  it('a frame change drops a draft being drawn', () => {
    const e = editor();
    e.pointerDown(300, 200, 6);
    e.pointerMove(100, 50);
    expect(e.displayBox).not.toBeNull();
    e.setFrame(1280, 720);
    expect(e.displayBox).toBeNull();
  });

  it('ignores input before it knows the frame', () => {
    const e = new PatternBoxEditor();
    e.pointerDown(10, 10, 6);
    expect(e.dragging).toBe(false);
  });

  it('clear removes the box; setBox clamps and drops an unusable one', () => {
    const e = editor();
    e.setBox({ x1: -50, y1: 10, x2: 9999, y2: 100 });
    expect(e.box).toEqual({ x1: 0, y1: 10, x2: W, y2: 100 });
    e.setBox({ x1: 5, y1: 5, x2: 6, y2: 6 });
    expect(e.box).toBeNull();
    e.setBox(box);
    e.clear();
    expect(e.box).toBeNull();
  });
});
