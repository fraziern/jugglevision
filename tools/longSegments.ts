/**
 * Does the tracker ever draw a huge step? Replays dumped detections like replayTracks.ts and
 * lists the trail segments (two consecutive points of one track, no break between) longer than a
 * fraction of the frame height: the long straight lines in the overlay.
 *
 *   npx vite-node tools/longSegments.ts -- <dets.json> [every=2] [latency=1] [minFractionOfH=0.25]
 */
import { readFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, everyArg, latencyArg, fracArg] = args;
if (file === undefined)
  throw new Error('usage: longSegments.ts <dets.json> [every] [latency] [frac]');
const every = Number(everyArg ?? 2);
const latency = Number(latencyArg ?? 1);
const frac = Number(fracArg ?? 0.25);
const dump = JSON.parse(readFileSync(file, 'utf8')) as {
  fps: number;
  heightPx: number;
  frames: number[][][];
};
const toDet = (b: number[]): Detection => ({
  box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
  score: b[4] ?? 0,
  classId: b[5] ?? 0,
  ...(b.length >= 10
    ? { color: { hueDeg: b[6] ?? 0, saturation: b[7] ?? 0, value: b[8] ?? 0, pixels: b[9] ?? 0 } }
    : {}),
});
const mgr = new TrackManager({
  ...trackerOptionsForFrame(dump.heightPx),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
});
const reported = new Set<string>();
let count = 0;
dump.frames.forEach((_, i) => {
  mgr.advance(i / dump.fps);
  const j = i - latency;
  if (j >= 0 && j % every === 0) mgr.ingest(j / dump.fps, (dump.frames[j] ?? []).map(toDet));
  for (const t of mgr.tracks) {
    for (let k = 1; k < t.trail.length; k++) {
      const a = t.trail[k - 1];
      const b = t.trail[k];
      if (a === undefined || b === undefined || b.gap === true) continue;
      const d = Math.hypot(b.xPx - a.xPx, b.yPx - a.yPx);
      const key = `${String(t.id)}@${b.tSec.toFixed(4)}`;
      if (d > frac * dump.heightPx && !reported.has(key)) {
        reported.add(key);
        count++;
        if (count <= 25) {
          console.log(
            `t=${b.tSec.toFixed(3)} track ${String(t.id)} ${t.status} step ${d.toFixed(0)} px (${(b.tSec - a.tSec).toFixed(3)} s): (${a.xPx.toFixed(0)},${a.yPx.toFixed(0)}) -> (${b.xPx.toFixed(0)},${b.yPx.toFixed(0)}) seen at frame ${String(i)}`,
          );
        }
      }
    }
  }
});
console.log(`${String(count)} long steps (> ${String(frac)} H)`);
