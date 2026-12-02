/** Rough CPU cost of `findBlob` per call at a given region size (node, no canvas readback). */
import { findBlob } from '../src/track/roiBlob';

const sizes = [120, 180, 240];
for (const side of sizes) {
  const rgba = new Uint8ClampedArray(side * side * 4);
  const ball = (side / 2) * 0.5;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const d = Math.hypot(x - side / 2 - 8, y - side / 2 + 5);
      const px = d <= ball * 0.6 ? [255, 255, 255] : d <= ball ? [0, 230, 40] : [30, 30, 40];
      rgba.set([...px, 255], (y * side + x) * 4);
    }
  }
  const img = { rgba, widthPx: side, heightPx: side, originXPx: 0, originYPx: 0 };
  for (let i = 0; i < 200; i++)
    findBlob(img, { hueDeg: 130 }, side / 2, side / 2, { windowRadiusPx: ball * 1.2 });
  const n = 2000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++)
    findBlob(img, { hueDeg: 130 }, side / 2, side / 2, { windowRadiusPx: ball * 1.2 });
  console.log(
    `${String(side)}×${String(side)}: ${((performance.now() - t0) / n).toFixed(3)} ms per search`,
  );
}
