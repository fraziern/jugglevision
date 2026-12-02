/**
 * Replays dumped detections (training/dump_detections.py) through the TrackManager, as the app
 * would see them: the detector runs on every Nth frame and its result arrives a few frames late.
 *
 *   npx vite-node tools/replayTracks.ts -- <dets.json> [everyFrames=3] [latencyFrames=1]
 *
 * Prints how many track IDs were issued and how many tracks are alive, per second.
 */
import { readFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, everyArg, latencyArg] = args;
if (file === undefined) throw new Error('usage: replayTracks.ts <dets.json> [every] [latency]');
const every = Number(everyArg ?? 3);
const latency = Number(latencyArg ?? 1);

interface Dump {
  fps: number;
  widthPx: number;
  heightPx: number;
  frames: number[][][];
}
const dump = JSON.parse(readFileSync(file, 'utf8')) as Dump;
const dt = 1 / dump.fps;
const toDet = (b: number[]): Detection => ({
  box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
  score: b[4] ?? 0,
  classId: b[5] ?? 0,
});

const opts: ConstructorParameters<typeof TrackManager>[0] = {
  ...trackerOptionsForFrame(dump.heightPx),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
};
const mgr = new TrackManager(opts);
let issued = 0;
const perSecond: string[] = [];
let sumActive = 0;
dump.frames.forEach((_, i) => {
  mgr.advance(i * dt);
  const j = i - latency;
  if (j >= 0 && j % every === 0) mgr.ingest(j * dt, (dump.frames[j] ?? []).map(toDet));
  const tracks = mgr.tracks;
  issued = Math.max(issued, ...tracks.map((t) => t.id));
  sumActive += tracks.filter((t) => t.status === 'active').length;
  if (i % Math.round(dump.fps) === 0 && i < 20 * dump.fps) {
    const c = (s: string): number => tracks.filter((t) => t.status === s).length;
    perSecond.push(
      `t=${(i * dt).toFixed(0)}s issued=${String(issued)} active=${String(c('active'))} dormant=${String(c('dormant'))} tentative=${String(c('tentative'))} dets=${String(dump.frames[i]?.length ?? 0)}`,
    );
  }
});
console.log(perSecond.join('\n'));
const seconds = dump.frames.length * dt;
console.log(
  `every=${String(every)} latency=${String(latency)}: ${String(issued)} ids in ${seconds.toFixed(0)} s (${(issued / seconds).toFixed(2)}/s), mean active ${(sumActive / dump.frames.length).toFixed(2)}`,
);
