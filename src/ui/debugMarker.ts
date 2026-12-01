import type { Overlay } from './videoCanvas';

/**
 * Fixed spot in *unmirrored* video coordinates, as a fraction of the frame. Deliberately
 * off-center (left, upper) so toggling mirroring visibly moves it across the screen while it
 * stays on the same physical spot in the image.
 */
export const debugMarkerFraction = { x: 0.25, y: 0.3 } as const;

/** Crosshair ring drawn at debugMarkerFraction, to check that mirroring is display-only. */
export const drawDebugMarker: Overlay = (ctx, view) => {
  const xPx = view.widthPx * debugMarkerFraction.x;
  const yPx = view.heightPx * debugMarkerFraction.y;
  const radiusPx = Math.max(8, view.heightPx * 0.03);
  ctx.lineWidth = Math.max(2, radiusPx / 6);
  ctx.strokeStyle = '#ff2bd6';
  ctx.beginPath();
  ctx.arc(xPx, yPx, radiusPx, 0, Math.PI * 2);
  ctx.moveTo(xPx - radiusPx * 1.6, yPx);
  ctx.lineTo(xPx + radiusPx * 1.6, yPx);
  ctx.moveTo(xPx, yPx - radiusPx * 1.6);
  ctx.lineTo(xPx, yPx + radiusPx * 1.6);
  ctx.stroke();
};
