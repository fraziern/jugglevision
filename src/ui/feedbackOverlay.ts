import {
  fadeAlpha,
  flashSec,
  missMarkerSec,
  popupSec,
  pulseBump,
  type ActiveFeedback,
} from '../game/feedback';
import type { OverlayView } from './videoCanvas';

/** The hit flash's fill opacity while the target circles are faded out. */
const roundFillAlpha = 0.14;

/**
 * Draws the feedback for scored peaks: a hit flashes its target and floats the score up from it; a
 * miss leaves a fading marker where the peak really was. A VideoCanvas overlay in unmirrored video
 * pixels; the score undoes the mirror so it stays readable. `ringAlpha` is how visible the target
 * circles are: the flash's outline and strength scale with it, and as they fade out (a timed round) a
 * hit leaves only a faint green fill plus a pop of the target's center dot.
 */
export function drawFeedback(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  active: readonly ActiveFeedback[],
  ringAlpha = 1,
): void {
  const lineWidth = Math.max(2, view.heightPx / 240);
  const fontPx = Math.max(18, view.heightPx / 28);
  ctx.lineWidth = lineWidth;
  ctx.font = `bold ${String(fontPx)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { entry, ageSec } of active) {
    if (entry.hit) {
      const flash = fadeAlpha(ageSec, flashSec);
      if (flash > 0) {
        // With the circles shown the flash is a strong fill and a white outline; with them faded
        // out (a round) it is only an almost transparent green fill.
        ctx.globalAlpha = flash * (0.55 * ringAlpha + roundFillAlpha * (1 - ringAlpha));
        ctx.fillStyle = '#6f6';
        ctx.beginPath();
        ctx.arc(entry.targetXPx, entry.targetYPx, entry.radiusPx, 0, 2 * Math.PI);
        ctx.fill();
        if (ringAlpha > 0) {
          ctx.globalAlpha = flash * ringAlpha;
          ctx.strokeStyle = '#fff';
          ctx.stroke();
        }
      }
      const bump = pulseBump(ageSec) * (1 - ringAlpha);
      if (bump > 0) {
        // The center dot swells and settles (its resting size is the one drawTargets draws).
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#6f6';
        ctx.beginPath();
        ctx.arc(entry.targetXPx, entry.targetYPx, lineWidth * 3 * (1 + bump), 0, 2 * Math.PI);
        ctx.fill();
      }
      // Where the peak really was, to compare with the ball: the ball's center, not its body, is scored.
      const dot = fadeAlpha(ageSec, missMarkerSec);
      if (dot > 0) {
        ctx.globalAlpha = dot;
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#000';
        ctx.lineWidth = Math.max(1, lineWidth / 2);
        ctx.beginPath();
        ctx.arc(entry.peakXPx, entry.peakYPx, Math.max(3, view.heightPx / 200), 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = lineWidth;
      }
      const popup = fadeAlpha(ageSec, popupSec);
      if (popup > 0) {
        // Rises by a target radius over its life.
        const yPx = entry.targetYPx - entry.radiusPx * (ageSec / popupSec);
        ctx.save();
        ctx.translate(entry.targetXPx, yPx);
        if (view.mirrored) ctx.scale(-1, 1);
        ctx.globalAlpha = popup;
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = 'rgb(0 0 0 / 70%)';
        ctx.lineWidth = lineWidth * 1.5;
        ctx.strokeText(String(entry.score), 0, 0);
        ctx.fillText(String(entry.score), 0, 0);
        ctx.restore();
      }
    } else {
      const marker = fadeAlpha(ageSec, missMarkerSec);
      if (marker > 0) {
        // A cross at the real peak: subtle, so a miss does not distract.
        const r = Math.max(6, view.heightPx / 90);
        ctx.globalAlpha = marker * 0.8;
        ctx.strokeStyle = '#f77';
        ctx.beginPath();
        ctx.moveTo(entry.peakXPx - r, entry.peakYPx - r);
        ctx.lineTo(entry.peakXPx + r, entry.peakYPx + r);
        ctx.moveTo(entry.peakXPx + r, entry.peakYPx - r);
        ctx.lineTo(entry.peakXPx - r, entry.peakYPx + r);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
}
