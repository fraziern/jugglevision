import type { TargetEditor } from '../game/targets';
import { CanvasDragInput, type DragEditor } from './canvasDragInput';

function targetDragEditor(editor: TargetEditor): DragEditor {
  return {
    setFrame: (w, h) => {
      editor.setFrame(w, h);
    },
    get dragging() {
      return editor.dragging;
    },
    cursorAt: (x, y, tolPx) =>
      editor.hover(x, y, tolPx) === null
        ? 'default'
        : editor.onEdge(x, y, tolPx)
          ? 'ew-resize'
          : 'grab',
    idleCursor: 'default',
    pointerDown: (x, y, tolPx, shift) => {
      editor.pointerDown(x, y, tolPx, shift);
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

/** Pointer input for the targets on the video canvas: drag either circle to move both, or its edge to resize them; Shift-drag anywhere shifts both together. */
export class TargetInput extends CanvasDragInput {
  constructor(canvas: HTMLCanvasElement, editor: TargetEditor, isMirrored: () => boolean) {
    super(canvas, targetDragEditor(editor), isMirrored);
  }
}
