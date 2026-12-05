import { mirrorX } from './mirror';

/** Reach of an edge, corner or circle, in CSS px on screen. */
const grabPx = 10;

/**
 * A pointer position in CSS px → unmirrored video pixels. The canvas is drawn at the video's
 * resolution and scaled by CSS, so this undoes the scale, then the display mirror (the one place
 * pointer input is mirrored, as the draw path is the one place output is).
 */
export function clientToVideo(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  videoWidthPx: number,
  videoHeightPx: number,
  mirrored: boolean,
): { xPx: number; yPx: number } | null {
  if (!(rect.width > 0) || !(rect.height > 0)) return null; // hidden canvas
  const displayX = ((clientX - rect.left) * videoWidthPx) / rect.width;
  return {
    xPx: mirrorX(displayX, videoWidthPx, mirrored),
    yPx: ((clientY - rect.top) * videoHeightPx) / rect.height,
  };
}

/** What a CanvasDragInput drives: an editor that takes pointer events in unmirrored video pixels. */
export interface DragEditor {
  /** The frame the coordinates are in (the canvas size now). */
  setFrame(widthPx: number, heightPx: number): void;
  readonly dragging: boolean;
  /** The CSS cursor over (x, y) when no drag is going; `mirrored` is for direction-dependent cursors. */
  cursorAt(xPx: number, yPx: number, tolPx: number, mirrored: boolean): string;
  /** The cursor while enabled and not over anything. */
  readonly idleCursor: string;
  /** `shift`: Shift was held when the button went down. */
  pointerDown(xPx: number, yPx: number, tolPx: number, shift: boolean): void;
  pointerMove(xPx: number, yPx: number): void;
  pointerUp(): void;
  /** Abandons a drag in progress. */
  cancel(): void;
}

/**
 * Pointer input on the video canvas for one editor. Does nothing until enabled. One pointer owns a
 * drag (a second finger is ignored); the drag is captured, so it continues outside the canvas;
 * Escape, a pointer cancel or a lost capture abandon it.
 */
export class CanvasDragInput {
  enabled = false;
  /** The pointer whose drag is in progress. */
  private activePointerId: number | null = null;
  /** Called after the editor changed, so a paused frame can be redrawn. */
  onChange: () => void = () => undefined;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly editor: DragEditor,
    private readonly isMirrored: () => boolean,
  ) {
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancel);
    canvas.addEventListener('lostpointercapture', this.cancel);
    window.addEventListener('keydown', this.key);
  }

  /** Removes every listener it added. */
  dispose(): void {
    this.setEnabled(false);
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointermove', this.move);
    this.canvas.removeEventListener('pointerup', this.up);
    this.canvas.removeEventListener('pointercancel', this.cancel);
    this.canvas.removeEventListener('lostpointercapture', this.cancel);
    window.removeEventListener('keydown', this.key);
  }

  /** Turns editing on or off; off also gives the cursor back. */
  setEnabled(enabled: boolean): void {
    // Only the one that is on touches the cursor, so turning this off cannot undo another input's.
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.editor.cancel();
      this.canvas.style.cursor = '';
      this.canvas.style.touchAction = '';
    } else {
      this.canvas.style.cursor = this.editor.idleCursor;
      this.canvas.style.touchAction = 'none';
    }
    this.onChange();
  }

  private point(e: PointerEvent): { xPx: number; yPx: number; tolPx: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const p = clientToVideo(
      e.clientX,
      e.clientY,
      rect,
      this.canvas.width,
      this.canvas.height,
      this.isMirrored(),
    );
    if (p === null) return null;
    // The editor's frame is whatever the canvas is now, not what the last draw saw.
    this.editor.setFrame(this.canvas.width, this.canvas.height);
    return { ...p, tolPx: (grabPx * this.canvas.width) / rect.width };
  }

  private readonly down = (e: PointerEvent): void => {
    if (!this.enabled || e.button !== 0 || this.activePointerId !== null) return;
    const p = this.point(e);
    if (p === null) return;
    this.activePointerId = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    this.editor.pointerDown(p.xPx, p.yPx, p.tolPx, e.shiftKey);
    this.onChange();
  };

  private readonly move = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    const p = this.point(e);
    if (p === null) return;
    if (this.editor.dragging) {
      this.editor.pointerMove(p.xPx, p.yPx);
      this.onChange();
    } else {
      this.canvas.style.cursor = this.editor.cursorAt(p.xPx, p.yPx, p.tolPx, this.isMirrored());
    }
  };

  private readonly up = (e: PointerEvent): void => {
    if (!this.enabled || e.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.editor.pointerUp();
    this.onChange();
  };

  private readonly cancel = (): void => {
    const id = this.activePointerId;
    this.activePointerId = null;
    if (id !== null && this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    if (!this.editor.dragging) return;
    this.editor.cancel();
    this.onChange();
  };

  private readonly key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') this.cancel();
  };
}
