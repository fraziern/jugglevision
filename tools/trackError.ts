/**
 * How far are the tracks from the balls? Replays dumped detections like replayTracks.ts, then on
 * every frame compares each solid (active, recently matched) track with the nearest detection
 * of that same frame (the detector run on every frame stands in for ground truth).
 *
 *   npx vite-node tools/trackError.ts -- <dets.json> [everyFrames=2] [latencyFrames=1]
 *
 * Prints the share of track-frames farther than 0.05 and 0.1 frame heights from every ball.
 */
import { readFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, everyArg, latencyArg] = args;
if (file === undefined) throw new Error('usage: trackError.ts <dets.json> [every] [latency]');
const every = Number(everyArg ?? 2);
const latency = Number(latencyArg ?? 1);
interface Dump {
  fps: number;
  heightPx: number;
  frames: number[][][];
}
const dump = JSON.parse(readFileSync(file, 'utf8')) as Dump;
const toDet = (b: number[]): Detection => ({
  box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
  score: b[4] ?? 0,
  classId: b[5] ?? 0,
});
const mgr = new TrackManager({
  ...trackerOptionsForFrame(dump.heightPx),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
});
let total = 0;
let far1 = 0;
let far2 = 0;
const cats = new Map<string, number>();
dump.frames.forEach((frame, i) => {
  mgr.advance(i / dump.fps);
  const j = i - latency;
  if (j >= 0 && j % every === 0) {
    mgr.ingest(j / dump.fps, (dump.frames[j] ?? []).map(toDet));
  }
  const balls = frame.filter((b) => (b[4] ?? 0) >= 0.7);
  for (const t of mgr.tracks) {
    if (t.status !== 'active' || t.coastSec > 0.12) continue;
    const d = Math.min(
      Infinity,
      ...balls.map((b) =>
        Math.hypot(
          ((b[0] ?? 0) + (b[2] ?? 0)) / 2 - t.xPx,
          ((b[1] ?? 0) + (b[3] ?? 0)) / 2 - t.yPx,
        ),
      ),
    );
    total++;
    if (d > 0.05 * dump.heightPx) far1++;
    if (d > 0.1 * dump.heightPx) {
      far2++;
      const key = `sinceRestart=${String(Math.min(t.sinceRestart, 6))} coast=${String(Math.round(t.coastSec * 60))}`;
      cats.set(key, (cats.get(key) ?? 0) + 1);
    }
  }
});
console.log(
  `every=${String(every)} latency=${String(latency)}: ${String(total)} solid track-frames; ` +
    `> 0.05 H from every ball: ${((100 * far1) / total).toFixed(1)}%, > 0.1 H: ${((100 * far2) / total).toFixed(1)}%`,
);
console.log([...cats.entries()].map(([k, v]) => `${k}: ${String(v)}`).join('\n'));
