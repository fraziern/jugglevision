import {
  resampleByDistance,
  ribbonEdges,
  smoothPath,
  trailPath,
  type Pt,
  type TrailStyle,
} from '../game/trailShape';
import type { Track } from '../track/trackManager';
import type { OverlayView } from './videoCanvas';

/** How far back each look reaches, seconds: short, so a trail is a tail and not a drawing. */
const windowSec = 0.28;
const wildWindowSec = 0.45;

/** The ball's LED color as hue/saturation/lightness, vivid for glow; white before it is known. */
function ballHsl(t: Track): { h: number; s: number; l: number } {
  return t.color === null ? { h: 0, s: 0, l: 100 } : { h: t.color.hueDeg, s: 100, l: 58 };
}
const hsl = (c: { h: number; s: number; l: number }, alpha = 1): string =>
  `hsl(${c.h.toFixed(0)} ${String(c.s)}% ${String(c.l)}% / ${alpha.toFixed(3)})`;

function fillRibbon(
  ctx: CanvasRenderingContext2D,
  points: readonly Pt[],
  tailWidthPx: number,
  headWidthPx: number,
  fill: string | CanvasGradient,
): void {
  const { left, right } = ribbonEdges(points, tailWidthPx, headWidthPx);
  const first = left[0];
  if (first === undefined) return;
  ctx.beginPath();
  ctx.moveTo(first.xPx, first.yPx);
  for (const p of left) ctx.lineTo(p.xPx, p.yPx);
  for (let i = right.length - 1; i >= 0; i--) {
    const p = right[i];
    if (p !== undefined) ctx.lineTo(p.xPx, p.yPx);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** A gradient along the path: transparent at the tail, `headAlpha` at the head. */
function fade(
  ctx: CanvasRenderingContext2D,
  from: Pt,
  to: Pt,
  color: { h: number; s: number; l: number },
  headAlpha: number,
): CanvasGradient {
  const g = ctx.createLinearGradient(from.xPx, from.yPx, to.xPx, to.yPx);
  g.addColorStop(0, hsl(color, 0));
  g.addColorStop(1, hsl(color, headAlpha));
  return g;
}

/**
 * Draws the feedback trails (SPEC 5.5) for the tracks in flight, in unmirrored video pixels like
 * every overlay. Looks 1-4 end a ball-width behind the ball so they never cover it; 5 is the
 * wild one and does. 0 draws nothing. These are for the player; the tracker's own debug trails
 * are `drawTracks`.
 */
export function drawFeedbackTrails(
  ctx: CanvasRenderingContext2D,
  view: OverlayView,
  tracks: readonly Track[],
  style: TrailStyle,
): void {
  if (style === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const t of tracks) {
    // Only a ball in flight: held and unconfirmed tracks have no path to show.
    if (t.status !== 'active' || t.coastSec > 0.15) continue;
    const size = t.sizePx > 0 ? t.sizePx : view.heightPx / 25;
    const color = ballHsl(t);
    if (style === 5) {
      drawPsychedelic(ctx, t, size);
      continue;
    }
    // The trail stops just behind the ball's edge.
    const raw = trailPath(t.trail, windowSec, size * 0.62);
    if (raw.length < 2) continue;
    const path = smoothPath(raw, 4);
    const tail = path[0];
    const head = path[path.length - 1];
    if (tail === undefined || head === undefined) continue;
    if (style === 1) {
      // Comet: a soft white tail tapering to nothing.
      fillRibbon(ctx, path, 0, size * 0.42, fade(ctx, tail, head, { h: 0, s: 0, l: 100 }, 0.75));
    } else if (style === 2) {
      // Ball color: the LED's own color, with a glow.
      ctx.shadowColor = hsl(color, 0.9);
      ctx.shadowBlur = size * 0.5;
      fillRibbon(ctx, path, 0, size * 0.5, fade(ctx, tail, head, color, 0.9));
      ctx.shadowBlur = 0;
    } else if (style === 3) {
      // Beads: round dots in the ball's color, spaced evenly, shrinking and fading.
      const dots = resampleByDistance(path, size * 0.34);
      dots.forEach((p, i) => {
        const u = dots.length > 1 ? i / (dots.length - 1) : 1; // 0 at the tail
        ctx.fillStyle = hsl(color, 0.15 + 0.8 * u);
        ctx.beginPath();
        ctx.arc(p.xPx, p.yPx, size * (0.04 + 0.16 * u), 0, 2 * Math.PI);
        ctx.fill();
      });
    } else {
      // Neon: a wide faint halo around a thin bright core, added to the picture.
      ctx.globalCompositeOperation = 'lighter';
      fillRibbon(ctx, path, 0, size * 0.62, fade(ctx, tail, head, color, 0.3));
      fillRibbon(ctx, path, 0, size * 0.16, fade(ctx, tail, head, { ...color, l: 88 }, 1));
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  ctx.restore();
}

/**
 * Look 5: three wobbling ribbons that cycle through every hue along their length, added together
 * so overlaps burn white, with sparks. It reaches the ball and is allowed to cover it.
 */
function drawPsychedelic(ctx: CanvasRenderingContext2D, t: Track, size: number): void {
  const raw = trailPath(t.trail, wildWindowSec, 0);
  if (raw.length < 2) return;
  const base = smoothPath(raw, 2); // half the points of the other looks: three layers of quads per ball per frame
  const n = base.length;
  const newest = raw[raw.length - 1]?.tSec ?? 0;
  ctx.globalCompositeOperation = 'lighter';
  for (let layer = 0; layer < 3; layer++) {
    // Each ribbon is the path pushed sideways by a wave that runs along it.
    const wavy = base.map((p, i) => {
      const a = base[Math.max(0, i - 1)] ?? p;
      const b = base[Math.min(n - 1, i + 1)] ?? p;
      const len = Math.hypot(b.xPx - a.xPx, b.yPx - a.yPx) || 1;
      const u = i / (n - 1);
      const amp = size * 0.55 * u * Math.sin(newest * 9 + i * 1.1 + layer * 2.1);
      return {
        xPx: p.xPx - ((b.yPx - a.yPx) / len) * amp,
        yPx: p.yPx + ((b.xPx - a.xPx) / len) * amp,
      };
    });
    const { left, right } = ribbonEdges(wavy, 0, size * (0.95 - layer * 0.2));
    for (let i = 0; i < n - 1; i++) {
      const l0 = left[i];
      const l1 = left[i + 1];
      const r0 = right[i];
      const r1 = right[i + 1];
      if (l0 === undefined || l1 === undefined || r0 === undefined || r1 === undefined) continue;
      const u = i / (n - 1);
      const hue = (newest * 220 + i * 18 + layer * 120) % 360;
      ctx.fillStyle = `hsl(${hue.toFixed(0)} 100% 55% / ${(0.3 * u + 0.03).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(l0.xPx, l0.yPx);
      ctx.lineTo(l1.xPx, l1.yPx);
      ctx.lineTo(r1.xPx, r1.yPx);
      ctx.lineTo(r0.xPx, r0.yPx);
      ctx.closePath();
      ctx.fill();
    }
  }
  // Sparks flung off the path, one every few points.
  for (let i = 0; i < n; i += 2) {
    const p = base[i];
    if (p === undefined) continue;
    const u = i / (n - 1);
    const ang = i * 2.4 + newest * 5;
    const r = size * (0.3 + 0.5 * u);
    ctx.fillStyle = `hsl(${((newest * 220 + i * 17) % 360).toFixed(0)} 100% 70% / ${(0.8 * u).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(
      p.xPx + Math.cos(ang) * r,
      p.yPx + Math.sin(ang) * r,
      size * 0.07 * (0.4 + u),
      0,
      2 * Math.PI,
    );
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}
