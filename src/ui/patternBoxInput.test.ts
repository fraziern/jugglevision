import { describe, expect, it } from 'vitest';
import { PatternBoxEditor } from '../game/patternBox';
import { PatternBoxInput, clientToVideo, cursorFor } from './patternBoxInput';

const rect = { left: 10, top: 20, width: 320, height: 180 }; // a 640×360 video at half size

describe('clientToVideo', () => {
  it('undoes the CSS scale', () => {
    expect(clientToVideo(10 + 160, 20 + 90, rect, 640, 360, false)).toEqual({
      xPx: 320,
      yPx: 180,
    });
    expect(clientToVideo(10, 20, rect, 640, 360, false)).toEqual({ xPx: 0, yPx: 0 });
  });

  it('undoes the display mirror in x only', () => {
    // 20 px from the display's left edge is 40 video px, which is 600 in unmirrored video space.
    expect(clientToVideo(10 + 20, 20 + 45, rect, 640, 360, true)).toEqual({ xPx: 600, yPx: 90 });
  });
});

describe('clientToVideo, more', () => {
  it('mirrors after the offset and scale are applied', () => {
    const r = { left: 100, top: 0, width: 640, height: 360 }; // shown at video size, 100 px in
    expect(clientToVideo(100 + 10, 5, r, 640, 360, true)).toEqual({ xPx: 630, yPx: 5 });
  });

  it('gives nothing for a hidden (zero-size) canvas', () => {
    expect(
      clientToVideo(5, 5, { left: 0, top: 0, width: 0, height: 0 }, 640, 360, false),
    ).toBeNull();
  });
});

/** A canvas and window that record listeners, so the input can be driven without a DOM. */
function fakes(): {
  canvas: HTMLCanvasElement;
  fire: (type: string, init?: Partial<PointerEvent & KeyboardEvent>) => void;
  captured: Set<number>;
  listeners: Map<string, Set<(e: never) => void>>;
} {
  const listeners = new Map<string, Set<(e: never) => void>>();
  const captured = new Set<number>();
  const add = (type: string, fn: (e: never) => void): void => {
    const set = listeners.get(type) ?? new Set();
    set.add(fn);
    listeners.set(type, set);
  };
  const remove = (type: string, fn: (e: never) => void): void => {
    listeners.get(type)?.delete(fn);
  };
  const canvas = {
    width: 640,
    height: 360,
    style: {},
    addEventListener: add,
    removeEventListener: remove,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    setPointerCapture: (id: number) => captured.add(id),
    releasePointerCapture: (id: number) => captured.delete(id),
    hasPointerCapture: (id: number) => captured.has(id),
  } as unknown as HTMLCanvasElement;
  (globalThis as { window?: unknown }).window = {
    addEventListener: add,
    removeEventListener: remove,
  };
  const fire = (type: string, init: Partial<PointerEvent & KeyboardEvent> = {}): void => {
    for (const fn of listeners.get(type) ?? []) fn({ button: 0, pointerId: 1, ...init } as never);
  };
  return { canvas, fire, captured, listeners };
}

describe('PatternBoxInput', () => {
  const setup = (): ReturnType<typeof fakes> & {
    editor: PatternBoxEditor;
    input: PatternBoxInput;
  } => {
    const f = fakes();
    const editor = new PatternBoxEditor();
    const input = new PatternBoxInput(f.canvas, editor, () => false);
    input.setEnabled(true);
    return { ...f, editor, input };
  };

  it('draws a box from pointer events, and the editor learns the frame from the canvas', () => {
    const { fire, editor } = setup();
    fire('pointerdown', { clientX: 100, clientY: 50 });
    fire('pointermove', { clientX: 300, clientY: 200 });
    fire('pointerup', { clientX: 300, clientY: 200 });
    expect(editor.box).toEqual({ x1: 100, y1: 50, x2: 300, y2: 200 });
  });

  it('does nothing while disabled', () => {
    const { fire, editor, input } = setup();
    input.setEnabled(false);
    fire('pointerdown', { clientX: 100, clientY: 50 });
    fire('pointermove', { clientX: 300, clientY: 200 });
    fire('pointerup', {});
    expect(editor.box).toBeNull();
  });

  it('ignores a second pointer during a drag', () => {
    const { fire, editor } = setup();
    fire('pointerdown', { clientX: 100, clientY: 50, pointerId: 1 });
    fire('pointerdown', { clientX: 500, clientY: 300, pointerId: 2 });
    fire('pointermove', { clientX: 400, clientY: 300, pointerId: 2 });
    expect(editor.displayBox).toBeNull(); // the second pointer did not move the drag
    fire('pointerup', { pointerId: 2 });
    expect(editor.dragging).toBe(true);
    fire('pointermove', { clientX: 300, clientY: 200, pointerId: 1 });
    fire('pointerup', { pointerId: 1 });
    expect(editor.box).toEqual({ x1: 100, y1: 50, x2: 300, y2: 200 });
  });

  it('Escape, a cancel and a lost capture all abandon the drag and release capture', () => {
    for (const abandon of ['key', 'pointercancel', 'lostpointercapture'] as const) {
      const { fire, editor, captured } = setup();
      fire('pointerdown', { clientX: 100, clientY: 50 });
      fire('pointermove', { clientX: 300, clientY: 200 });
      expect(captured.has(1)).toBe(true);
      if (abandon === 'key') fire('keydown', { key: 'Escape' });
      else fire(abandon);
      expect(editor.dragging).toBe(false);
      expect(editor.box).toBeNull();
      expect(captured.size).toBe(0);
    }
  });

  it('turning one input off does not undo the cursor another set on the same canvas', () => {
    const f = fakes();
    const boxInput = new PatternBoxInput(f.canvas, new PatternBoxEditor(), () => false);
    const other = new PatternBoxInput(f.canvas, new PatternBoxEditor(), () => false);
    boxInput.setEnabled(true);
    other.setEnabled(false); // it was never on: it must leave the cursor alone
    expect(f.canvas.style.cursor).toBe('crosshair');
    expect(f.canvas.style.touchAction).toBe('none');
  });

  it('dispose removes every listener', () => {
    const { input, listeners } = setup();
    input.dispose();
    expect([...listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
});

describe('cursorFor', () => {
  it('draws with a crosshair over empty space', () => {
    expect(cursorFor(null, false)).toBe('crosshair');
  });

  it('flips the diagonal cursors, and only the diagonals, when mirrored', () => {
    expect(cursorFor('ne', false)).toBe('nesw-resize');
    expect(cursorFor('ne', true)).toBe('nwse-resize');
    expect(cursorFor('sw', true)).toBe('nwse-resize');
    expect(cursorFor('nw', true)).toBe('nesw-resize');
    expect(cursorFor('se', true)).toBe('nesw-resize');
    expect(cursorFor('e', true)).toBe('ew-resize');
    expect(cursorFor('n', true)).toBe('ns-resize');
    expect(cursorFor('move', true)).toBe('move');
  });
});
