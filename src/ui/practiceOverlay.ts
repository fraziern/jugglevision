import type { FadingMark } from '../game/practice';
import type { OverlayView } from './videoCanvas';

/**
 * Practice-mode drawing (SPEC 5.2): a dot where each practice peak was, fading out, and the
 * countdown number. Unmirrored video pixels like every overlay; the number undoes the mirror so it
 * stays readable.
 */
export function drawApexMarks(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  marks: readonly FadingMark[],
): void {
  const radiusPx = Math.max(5, view.heightPx / 90);
  ctx.save();
  for (const m of marks) {
    ctx.globalAlpha = 0.15 + 0.75 * m.alpha;
    ctx.fillStyle = '#ffd24a';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = Math.max(1, radiusPx / 4);
    ctx.beginPath();
    ctx.arc(m.xPx, m.yPx, radiusPx, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawCountdown(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  secondsLeft: number,
): void {
  const fontPx = view.heightPx / 3;
  ctx.save();
  // The canvas is drawn mirrored when the display is: flip back around the middle for the text.
  if (view.mirrored) {
    ctx.translate(view.widthPx, 0);
    ctx.scale(-1, 1);
  }
  ctx.globalAlpha = 0.8;
  ctx.font = `bold ${String(fontPx)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = fontPx / 20;
  ctx.strokeStyle = '#000';
  ctx.fillStyle = '#fff';
  ctx.strokeText(String(secondsLeft), view.widthPx / 2, view.heightPx / 2);
  ctx.fillText(String(secondsLeft), view.widthPx / 2, view.heightPx / 2);
  ctx.restore();
}
