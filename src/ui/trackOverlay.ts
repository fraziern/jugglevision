import type { Track, TrackStatus } from '../track/trackManager';
import type { OverlayView } from './videoCanvas';

/** One color per ID, so a track keeps its color across frames and the trails are told apart. */
export function trackColor(id: number): string {
  return `hsl(${String((id * 137.508) % 360)} 90% 60%)`;
}

const statusAlpha: Record<TrackStatus, number> = { active: 1, dormant: 0.45, tentative: 0.35 };

/**
 * Draws track trails, a ring at each track's position and its ID. Called as a VideoCanvas overlay
 * in unmirrored video pixels; the label undoes the mirror so it stays readable.
 */
export function drawTracks(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  tracks: readonly Track[],
): void {
  const lineWidth = Math.max(2, view.heightPx / 360);
  const fontPx = Math.max(14, view.heightPx / 45);
  ctx.lineWidth = lineWidth;
  ctx.font = `${String(fontPx)}px system-ui, sans-serif`;
  ctx.textBaseline = 'bottom';
  for (const t of tracks) {
    const color = t.status === 'tentative' ? '#aaa' : trackColor(t.id);
    const coasting = t.status === 'active' && t.coastSec > 0.12;
    ctx.globalAlpha = coasting ? 0.5 : statusAlpha[t.status];
    ctx.setLineDash(coasting ? [6, 6] : []);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    t.trail.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.xPx, p.yPx);
      else ctx.lineTo(p.xPx, p.yPx);
    });
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(t.xPx, t.yPx, fontPx * 0.6, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.save();
    ctx.translate(t.xPx, t.yPx - fontPx * 0.8);
    if (view.mirrored) ctx.scale(-1, 1);
    ctx.textAlign = 'center';
    if (t.status !== 'tentative') {
      ctx.fillText(`#${String(t.id)}${t.status === 'dormant' ? ' (held)' : ''}`, 0, 0);
    }
    ctx.restore();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}
