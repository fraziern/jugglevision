/**
 * How often do trails break? Replays dumped detections like replayTracks.ts and counts the
 * trail points flagged `gap` that are new, per second of clip.
 *   TRACK_OPTS='{"trailBreakPx":0}' npx vite-node tools/countGaps.ts -- <dets.json> [every] [latency]
 */
import { readFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, everyArg, latencyArg] = args;
if (file === undefined) throw new Error('usage: countGaps.ts <dets.json> [every] [latency]');
const every = Number(everyArg ?? 2);
const latency = Number(latencyArg ?? 1);
const dump = JSON.parse(readFileSync(file, 'utf8')) as {
  fps: number;
  heightPx: number;
  frames: number[][][];
};
const toDet = (b: number[]): Detection => ({
  box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
  score: b[4] ?? 0,
  classId: b[5] ?? 0,
});
const mgr = new TrackManager({
  ...trackerOptionsForFrame(dump.heightPx),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
});
const seen = new Set<string>();
dump.frames.forEach((_, i) => {
  mgr.advance(i / dump.fps);
  const j = i - latency;
  if (j >= 0 && j % every === 0) mgr.ingest(j / dump.fps, (dump.frames[j] ?? []).map(toDet));
  for (const t of mgr.tracks) {
    for (const p of t.trail) if (p.gap === true) seen.add(`${String(t.id)}@${p.tSec.toFixed(4)}`);
  }
});
const seconds = dump.frames.length / dump.fps;
console.log(
  `${String(seen.size)} trail breaks in ${seconds.toFixed(0)} s (${(seen.size / seconds).toFixed(2)}/s)`,
);
