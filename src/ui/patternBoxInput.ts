import type { Handle, PatternBoxEditor } from '../game/patternBox';
import { mirrorX } from './mirror';

/** Reach of an edge or corner, in CSS px on screen. */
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
): { xPx: number; yPx: number } {
  const displayX = ((clientX - rect.left) * videoWidthPx) / rect.width;
  return {
    xPx: mirrorX(displayX, videoWidthPx, mirrored),
    yPx: ((clientY - rect.top) * videoHeightPx) / rect.height,
  };
}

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

/**
 * Pointer input for the pattern box on the video canvas. Does nothing until `enabled`. Drags are
 * captured, so they continue outside the canvas; Escape abandons a drag.
 */
export class PatternBoxInput {
  enabled = false;
  /** Called after the box or a draft changed, so a paused frame can be redrawn. */
  onChange: () => void = () => undefined;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly editor: PatternBoxEditor,
    private readonly isMirrored: () => boolean,
  ) {
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancel);
    window.addEventListener('keydown', this.key);
  }

  /** Turns editing on or off; off also gives the cursor back. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.editor.cancel();
      this.canvas.style.cursor = '';
      this.canvas.style.touchAction = '';
    } else {
      this.canvas.style.cursor = 'crosshair';
      this.canvas.style.touchAction = 'none';
    }
    this.onChange();
  }

  private point(e: PointerEvent): { xPx: number; yPx: number; tolPx: number } {
    const rect = this.canvas.getBoundingClientRect();
    const p = clientToVideo(
      e.clientX,
      e.clientY,
      rect,
      this.canvas.width,
      this.canvas.height,
      this.isMirrored(),
    );
    return { ...p, tolPx: (grabPx * this.canvas.width) / rect.width };
  }

  private readonly down = (e: PointerEvent): void => {
    if (!this.enabled || e.button !== 0) return;
    const p = this.point(e);
    this.canvas.setPointerCapture(e.pointerId);
    this.editor.pointerDown(p.xPx, p.yPx, p.tolPx);
    this.onChange();
  };

  private readonly move = (e: PointerEvent): void => {
    if (!this.enabled) return;
    const p = this.point(e);
    if (this.editor.dragging) {
      this.editor.pointerMove(p.xPx, p.yPx);
      this.onChange();
    } else {
      this.canvas.style.cursor = cursorFor(
        this.editor.hover(p.xPx, p.yPx, p.tolPx),
        this.isMirrored(),
      );
    }
  };

  private readonly up = (e: PointerEvent): void => {
    if (!this.enabled || !this.editor.dragging) return;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.editor.pointerUp();
    this.onChange();
  };

  private readonly cancel = (): void => {
    if (!this.editor.dragging) return;
    this.editor.cancel();
    this.onChange();
  };

  private readonly key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.editor.dragging) this.cancel();
  };
}
