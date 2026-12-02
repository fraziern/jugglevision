/**
 * Does the ROI blob finder (src/track/roiBlob.ts) find the ball on real pixels? For each crop
 * from training/dump_roi_crops.py it starts the search at the box center plus an offset, looks
 * for the class's median hue, and compares with the box center.
 *
 *   npx vite-node tools/checkBlob.ts -- <crops.json> [offsetPx=0,12,24] [hueTol=20]
 *
 * The box center is the detector's estimate, itself a few pixels off, so a median difference
 * of 2–3 px is as good as this check can show.
 */
import { readFileSync } from 'node:fs';
import { findBlob } from '../src/track/roiBlob';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, offsetsArg, tolArg] = args;
if (file === undefined) throw new Error('usage: checkBlob.ts <crops.json> [offsets] [hueTol]');
const offsets = (offsetsArg ?? '0,12,24').split(',').map(Number);
const hueToleranceDeg = Number(tolArg ?? 20);
interface Crop {
  frame: number;
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  size: number;
  classId: number;
  hueDeg: number;
  boxW: number;
}
const crops = JSON.parse(readFileSync(file, 'utf8')) as Crop[];
const bytes = readFileSync(file.replace(/\.json$/, '.bin'));

// Median hue per class (circular, around the first sample).
const byClass = new Map<number, number[]>();
for (const c of crops) byClass.set(c.classId, [...(byClass.get(c.classId) ?? []), c.hueDeg]);
const classHue = new Map<number, number>();
for (const [id, hues] of byClass) {
  const ref = hues[0] ?? 0;
  const rel = hues.map((h) => ((h - ref + 540) % 360) - 180).sort((a, b) => a - b);
  classHue.set(id, (ref + (rel[Math.floor(rel.length / 2)] ?? 0) + 360) % 360);
}
console.log(
  `${String(crops.length)} crops; class hues: ${[...classHue].map(([k, v]) => `${String(k)}=${v.toFixed(0)}°`).join(' ')}; tol ±${String(hueToleranceDeg)}°`,
);

const starts = crops.map((_, k) => k * 96 * 96 * 4);
const angles = [0.3, 2.4, 4.5, 5.6];
for (const off of offsets) {
  const errs: number[] = [];
  let missed = 0;
  crops.forEach((c, k) => {
    const n = c.size * c.size * 4;
    const rgba = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset + (starts[k] ?? 0), n);
    const a = angles[k % angles.length] ?? 0;
    const blob = findBlob(
      { rgba, widthPx: c.size, heightPx: c.size, originXPx: c.x0, originYPx: c.y0 },
      { hueDeg: classHue.get(c.classId) ?? c.hueDeg },
      c.cx + off * Math.cos(a),
      c.cy + off * Math.sin(a),
      { hueToleranceDeg, windowRadiusPx: Math.max(10, 0.6 * c.boxW) },
    );
    if (blob === null) missed++;
    else errs.push(Math.hypot(blob.xPx - c.cx, blob.yPx - c.cy));
  });
  errs.sort((a, b) => a - b);
  const q = (p: number): string => (errs[Math.floor(p * (errs.length - 1))] ?? NaN).toFixed(1);
  console.log(
    `start ${String(off)} px off: found ${String(errs.length)}/${String(crops.length)} (${((100 * missed) / crops.length).toFixed(1)}% missed); error median ${q(0.5)} p90 ${q(0.9)} p99 ${q(0.99)} px`,
  );
}
