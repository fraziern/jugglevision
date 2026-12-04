/**
 * Replays a saved app track log through the tracker and the peak detector with other tracker
 * options, then scores the peaks against the hand-marked ground truth (as `eval:peaks` does for
 * the live peaks). Compare options on the same live session, color-search blobs included.
 *
 *   TRACK_OPTS='{"confirmHits":2}' npx vite-node tools/replayPeaks.ts -- <track-log.json>
 *
 * Limit: a blob goes to the track ID it had live, so once the replay's IDs differ, later blobs may
 * land on another ball's track (see `replayGate.ts`).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Detection } from '../src/detect/types';
import { defaultMatchOptions, evaluatePeaks, summarizeEval } from '../src/peaks/peakEval';
import { parsePeaks } from '../src/peaks/peakLabels';
import { PeakDetector, peakOptionsForFrame } from '../src/track/peakDetector';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const [file] = process.argv.slice(2).filter((a) => a !== '--');
if (file === undefined) throw new Error('usage: replayPeaks.ts <track-log.json>');
interface Rec {
  k: string;
  t?: number;
  boxes?: number[][];
  cls?: number[];
  id?: number;
  x?: number | null;
  y?: number | null;
}
const log = JSON.parse(readFileSync(file, 'utf8')) as {
  meta: { clip: string; heightPx: number };
  records: Rec[];
};
const H = log.meta.heightPx;
const mgr = new TrackManager({
  ...trackerOptionsForFrame(H),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
});
const detector = new PeakDetector(peakOptionsForFrame(H));
const found: { tSec: number; xPx: number; yPx: number; outcome: string }[] = [];
const sizes: number[] = [];
/** The live tracks (id, x, y) of the latest frame record: where a blob's live track was. */
let liveTracks: number[][] = [];
for (const r of log.records) {
  if (r.k === 'f' && r.t !== undefined) {
    liveTracks = (r as Rec & { tracks: number[][] }).tracks;
    mgr.advance(r.t);
    for (const p of detector.update(r.t, mgr.tracks, mgr.gravityPxPerS2)) {
      found.push({ tSec: p.tSec, xPx: p.xPx, yPx: p.yPx, outcome: '' });
    }
  } else if (r.k === 'd' && r.boxes !== undefined && r.t !== undefined) {
    const dets: Detection[] = r.boxes.map((b, i) => ({
      box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
      score: b[4] ?? 0,
      classId: r.cls?.[i] ?? 0,
    }));
    for (const b of r.boxes)
      sizes.push(Math.max((b[2] ?? 0) - (b[0] ?? 0), (b[3] ?? 0) - (b[1] ?? 0)));
    mgr.ingest(r.t, dets);
  } else if (r.k === 'b' && r.id !== undefined && r.t !== undefined && r.x != null && r.y != null) {
    // The replay's IDs differ from the live ones once the tracker changes: give the blob to the
    // replay track nearest where its live track was.
    const live = liveTracks.find((l) => l[0] === r.id);
    if (live === undefined) continue;
    let best: { id: number; d: number } | null = null;
    for (const t of mgr.tracks) {
      const d = Math.hypot(t.xPx - (live[1] ?? 0), t.yPx - (live[2] ?? 0));
      if (t.id > 0 && d < 0.06 * H && (best === null || d < best.d)) best = { id: t.id, d };
    }
    if (best !== null) mgr.applyBlob(best.id, r.x, r.y, r.t);
  }
}
sizes.sort((a, b) => a - b);
const diameterPx = sizes[Math.floor(sizes.length / 2)] ?? 0;
const stem = log.meta.clip.replace(/\.[^.]+$/, '');
const truthFile = path.resolve(
  import.meta.dirname,
  '..',
  'fixtures-private',
  'peaks',
  `${stem}.json`,
);
if (!existsSync(truthFile)) throw new Error(`No ground truth at ${truthFile}`);
const truth = parsePeaks(JSON.parse(readFileSync(truthFile, 'utf8')));
const result = evaluatePeaks(truth.peaks, found, defaultMatchOptions(diameterPx));
const s = summarizeEval(result, diameterPx);
console.log(
  JSON.stringify({
    ...s,
    missedAt: result.missed.map((m) => Number(m.tSec.toFixed(2))),
    foundEarly: found.filter((f) => f.tSec < 3).map((f) => Number(f.tSec.toFixed(2))),
  }),
);
