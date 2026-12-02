/**
 * What colors does the tracker learn? Replays dumped detections (with colors, see
 * training/dump_detections.py) like replayTracks.ts and prints, at a few moments, each active
 * track's learned hue and how many samples it has, next to the color name the detector gave its
 * boxes.
 *
 *   npx vite-node tools/replayColors.ts -- <dets.json> [everyFrames=2] [latencyFrames=1]
 */
import { readFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [file, everyArg, latencyArg] = args;
if (file === undefined) throw new Error('usage: replayColors.ts <dets.json> [every] [latency]');
const every = Number(everyArg ?? 2);
const latency = Number(latencyArg ?? 1);
interface Dump {
  fps: number;
  heightPx: number;
  frames: number[][][];
}
const dump = JSON.parse(readFileSync(file, 'utf8')) as Dump;
const names = ['red', 'green', 'blue', 'unknown'];
const toDet = (b: number[]): Detection => {
  const d: Detection = {
    box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
    score: b[4] ?? 0,
    classId: b[5] ?? 0,
  };
  if (b.length >= 10) {
    d.color = {
      hueDeg: b[6] ?? 0,
      saturation: b[7] ?? 0,
      value: b[8] ?? 0,
      pixels: b[9] ?? 0,
    };
  }
  return d;
};
const mgr = new TrackManager(trackerOptionsForFrame(dump.heightPx));
const classVotes = new Map<number, number[]>();
dump.frames.forEach((_, i) => {
  mgr.advance(i / dump.fps);
  const j = i - latency;
  if (j >= 0 && j % every === 0) mgr.ingest(j / dump.fps, (dump.frames[j] ?? []).map(toDet));
  for (const t of mgr.tracks) {
    if (t.status === 'tentative' || t.coastSec > 0.05) continue;
    const votes = classVotes.get(t.id) ?? [0, 0, 0, 0];
    votes[t.classId] = (votes[t.classId] ?? 0) + 1;
    classVotes.set(t.id, votes);
  }
  if ([180, 300, 600, 1200, 2400].includes(i)) {
    console.log(`t=${(i / dump.fps).toFixed(0)}s`);
    for (const t of mgr.tracks.filter((x) => x.status !== 'tentative')) {
      const votes = classVotes.get(t.id) ?? [];
      const top = votes.indexOf(Math.max(...votes));
      console.log(
        `  #${String(t.id)} hue ${t.color?.hueDeg.toFixed(0) ?? '–'}° sat ${t.color?.saturation.toFixed(2) ?? '–'} val ${t.color?.value.toFixed(2) ?? '–'} samples ${String(t.hits)} detector says ${names[top] ?? '?'}`,
      );
    }
  }
});
