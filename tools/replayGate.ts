/**
 * Replays a saved app track log through the tracker with other tracker options and writes the
 * resulting track log, for `npm run eval:tracks` (compare options on the same live session,
 * color-search blobs included).
 *
 *   TRACK_OPTS='{"classGate":true}' npx vite-node tools/replayGate.ts -- <track-log.json> <out.json>
 *
 * Limit: a blob is applied to the track ID the live run gave it; once the replay's IDs diverge
 * from the live ones, later blobs may land on another ball's track.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { TrackLog } from '../src/track/trackLog';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

const [file, out] = process.argv.slice(2).filter((a) => a !== '--');
if (file === undefined || out === undefined) throw new Error('usage: replayGate.ts <in> <out>');
type Rec = {
  k: string;
  t?: number;
  now?: number;
  boxes?: number[][];
  cls?: number[];
  id?: number;
  x?: number | null;
  y?: number | null;
};
const src = JSON.parse(readFileSync(file, 'utf8')) as {
  meta: { clip: string; widthPx: number; heightPx: number };
  records: Rec[];
};
const log = new TrackLog(10_000_000);
const mgr = new TrackManager({
  ...trackerOptionsForFrame(src.meta.heightPx),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
  onEvent: (e) => {
    log.event(e);
  },
});
for (const r of src.records) {
  if (r.k === 'f' && r.t !== undefined) {
    mgr.advance(r.t);
    log.frame(r.t, mgr.tracks);
  } else if (r.k === 'd' && r.boxes !== undefined && r.t !== undefined) {
    const dets: Detection[] = r.boxes.map((b, i) => ({
      box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
      score: b[4] ?? 0,
      classId: r.cls?.[i] ?? 0,
    }));
    mgr.ingest(r.t, dets);
    log.detections(
      r.now ?? r.t,
      r.t,
      r.boxes.map((b, i) => ({
        x1: b[0] ?? 0,
        y1: b[1] ?? 0,
        x2: b[2] ?? 0,
        y2: b[3] ?? 0,
        score: b[4] ?? 0,
        classId: r.cls?.[i] ?? 0,
        ...(b[5] === undefined || b[6] === undefined ? {} : { hueDeg: b[5], saturation: b[6] }),
      })),
    );
  } else if (r.k === 'b' && r.id !== undefined && r.t !== undefined && r.x != null && r.y != null) {
    mgr.applyBlob(r.id, r.x, r.y, r.t);
  }
}
writeFileSync(out, JSON.stringify(log.toJSON({ ...src.meta, options: {} })));
