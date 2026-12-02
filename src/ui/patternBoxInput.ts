import type { Handle, PatternBoxEditor } from '../game/patternBox';
import { CanvasDragInput, type DragEditor } from './canvasDragInput';

export { clientToVideo } from './canvasDragInput';

const cursors: Record<Handle, string> = {
  move: 'move',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

/**
 * The CSS cursor over a handle. A handle is named in video space; mirrored, a video-space `ne`
 * corner shows at the display's top left, so the diagonal cursors swap.
 */
export function cursorFor(handle: Handle | null, mirrored: boolean): string {
  if (handle === null) return 'crosshair';
  if (!mirrored || handle === 'move') return cursors[handle];
  const swapped: Record<Handle, Handle> = {
    move: 'move',
    n: 'n',
    s: 's',
    e: 'w',
    w: 'e',
    ne: 'nw',
    nw: 'ne',
    se: 'sw',
    sw: 'se',
  };
  return cursors[swapped[handle]];
}

/** The pattern box as a drag editor: edges and corners resize, the inside moves, empty space draws. */
function patternBoxDragEditor(editor: PatternBoxEditor): DragEditor {
  return {
    setFrame: (w, h) => {
      editor.setFrame(w, h);
    },
    get dragging() {
      return editor.dragging;
    },
    cursorAt: (x, y, tolPx, mirrored) => cursorFor(editor.hover(x, y, tolPx), mirrored),
    idleCursor: 'crosshair',
    pointerDown: (x, y, tolPx) => {
      editor.pointerDown(x, y, tolPx);
    },
    pointerMove: (x, y) => {
      editor.pointerMove(x, y);
    },
    pointerUp: () => {
      editor.pointerUp();
    },
    cancel: () => {
      editor.cancel();
    },
  };
}

/** Pointer input for the pattern box on the video canvas. */
export class PatternBoxInput extends CanvasDragInput {
  constructor(canvas: HTMLCanvasElement, editor: PatternBoxEditor, isMirrored: () => boolean) {
    super(canvas, patternBoxDragEditor(editor), isMirrored);
  }
}
