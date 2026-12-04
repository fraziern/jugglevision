/**
 * Does a higher minimum brightness for some hues (`brightMinValue`) stop the blob search from landing on skin (SPEC 3.9, A1's red
 * ball: orange-red hue, the same as the juggler's hand)? Per class, for each `minValue`: the share
 * of searches that end more than 0.6 box widths from the detector's box center (a wrong blob), the
 * share that find nothing, and the median error of the rest. Starts are 0, 20 and 40 px off.
 *
 *   npx vite-node tools/checkBlobValue.ts -- <crops.json> [minValues=0,0.6,0.7,0.8], RANGE=lo,hi sets the hue range tested (default 8,45)
 *
 * Crops: `python training/dump_roi_crops.py --clip _A1_ --every 3 --size 200`.
 */
import { readFileSync } from 'node:fs';
import { findBlob } from '../src/track/roiBlob';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, valuesArg] = args;
if (file === undefined) throw new Error('usage: checkBlobValue.ts <crops.json> [minValues]');
const minValues = (valuesArg ?? '0.45,0.6,0.7,0.8').split(',').map(Number);
const range = (process.env.RANGE ?? '8,45').split(',').map(Number) as [number, number];
interface Crop {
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
const classes = [...new Set(crops.map((c) => c.classId))].sort();
const medianHue = (id: number): number => {
  const hues = crops.filter((c) => c.classId === id).map((c) => c.hueDeg);
  const ref = hues[0] ?? 0;
  const rel = hues.map((h) => ((h - ref + 540) % 360) - 180).sort((a, b) => a - b);
  return (ref + (rel[Math.floor(rel.length / 2)] ?? 0) + 360) % 360;
};
const hue = new Map(classes.map((id) => [id, medianHue(id)]));
const angles = [0.3, 2.4, 4.5, 5.6];
console.log(
  `${file}\n  class hues: ${[...hue].map(([k, v]) => `${String(k)}=${v.toFixed(0)}°`).join(' ')}`,
);
for (const minValue of minValues) {
  const row: string[] = [];
  for (const id of classes) {
    let n = 0;
    let wrong = 0;
    let none = 0;
    const errs: number[] = [];
    crops.forEach((c, k) => {
      if (c.classId !== id) return;
      const rgba = new Uint8ClampedArray(
        bytes.buffer,
        bytes.byteOffset + k * c.size * c.size * 4,
        c.size * c.size * 4,
      );
      for (const off of [0, 20, 40]) {
        const a = angles[k % angles.length] ?? 0;
        n++;
        const blob = findBlob(
          { rgba, widthPx: c.size, heightPx: c.size, originXPx: c.x0, originYPx: c.y0 },
          { hueDeg: hue.get(id) ?? c.hueDeg },
          c.cx + off * Math.cos(a),
          c.cy + off * Math.sin(a),
          {
            brightMinValue: minValue,
            brightHueRangesDeg: [range],
            windowRadiusPx: Math.max(10, 0.6 * c.boxW),
          },
        );
        if (blob === null) none++;
        else {
          const e = Math.hypot(blob.xPx - c.cx, blob.yPx - c.cy);
          if (e > 0.6 * c.boxW) wrong++;
          else errs.push(e);
        }
      }
    });
    errs.sort((x, y) => x - y);
    row.push(
      `c${String(id)} wrong ${((100 * wrong) / n).toFixed(1)}% none ${((100 * none) / n).toFixed(1)}% med ${(errs[errs.length >> 1] ?? NaN).toFixed(1)}`,
    );
  }
  console.log(`  minValue ${minValue.toFixed(2)}: ${row.join(' | ')}`);
}
