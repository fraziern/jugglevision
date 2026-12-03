/**
 * Replays a saved track log (the app's "Save track log" button) through the tracker and the peak
 * detector, in the order the app saw things: a frame advance, a detection result, a color-search
 * blob. The log holds those inputs, so this reproduces a live session offline, blobs included
 * (`replayTracks.ts` has none). Prints how many of the clip's real apexes each peak-detector
 * setting finds, and compares with the peaks the app reported live (the log's `p` records).
 *
 *   npx vite-node tools/replayTrackLog.ts -- <track-log.json>
 *
 * "Real apexes" are found independently of the peak detector: a local height maximum in a track's
 * logged positions with the ball clearly rising before and falling after. The log's per-frame
 * positions are the live filter's, before later detections corrected them, so they are noisier
 * than the trail the detector read; the apexes are only used to count which throws were found.
 */
import { readFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import {
  PeakDetector,
  peakOptionsForFrame,
  type PeakDetectorOptions,
} from '../src/track/peakDetector';
import { TrackManager, trackerOptionsForFrame } from '../src/track/trackManager';

type Rec =
  | { k: 'f'; t: number; tracks: [number, number, number, number, number, string, number][] }
  | { k: 'd'; now: number; t: number; boxes: number[][]; cls?: number[] }
  | { k: 'b'; now: number; t: number; id: number; x: number | null; y: number | null }
  | { k: 'p'; t: number; x: number; y: number; res: string }
  | { k: string };
const file = process.argv.slice(2).filter((a) => a !== '--')[0];
if (file === undefined) throw new Error('usage: replayTrackLog.ts <track-log.json>');
const log = JSON.parse(readFileSync(file, 'utf8')) as {
  meta: { heightPx: number; options: Record<string, unknown> };
  records: Rec[];
};
const H = log.meta.heightPx;

interface Found {
  t: number;
  x: number;
  y: number;
  id: number;
  rms: number;
}

function replay(peakOpts: PeakDetectorOptions): Found[] {
  const mgr = new TrackManager({ ...trackerOptionsForFrame(H) });
  const det = new PeakDetector({ ...peakOptionsForFrame(H), ...peakOpts });
  const out: Found[] = [];
  for (const r of log.records) {
    if (r.k === 'f') {
      const f = r as Extract<Rec, { k: 'f' }>;
      mgr.advance(f.t);
      for (const p of det.update(f.t, mgr.tracks, mgr.gravityPxPerS2)) {
        out.push({ t: p.tSec, x: p.xPx, y: p.yPx, id: p.trackId, rms: p.rmsPx });
      }
    } else if (r.k === 'd') {
      const d = r as Extract<Rec, { k: 'd' }>;
      const dets: Detection[] = d.boxes.map((b, i) => ({
        box: { x1: b[0] ?? 0, y1: b[1] ?? 0, x2: b[2] ?? 0, y2: b[3] ?? 0 },
        score: b[4] ?? 0,
        classId: d.cls?.[i] ?? 0,
      }));
      mgr.ingest(d.t, dets);
    } else if (r.k === 'b') {
      const b = r as Extract<Rec, { k: 'b' }>;
      if (b.x !== null && b.y !== null) mgr.applyBlob(b.id, b.x, b.y, b.t);
    }
  }
  return out;
}

// Real apexes, from the logged per-frame positions.
const byId = new Map<number, { t: number; x: number; y: number }[]>();
for (const r of log.records) {
  if (r.k !== 'f') continue;
  const f = r as Extract<Rec, { k: 'f' }>;
  for (const [id, x, y] of f.tracks) {
    if (id <= 0) continue;
    const s = byId.get(id) ?? [];
    s.push({ t: f.t, x, y });
    byId.set(id, s);
  }
}
const apexes: { id: number; t: number; x: number; y: number }[] = [];
for (const [id, s] of byId) {
  for (const p of s) {
    const win = s.filter((q) => Math.abs(q.t - p.t) <= 0.25);
    if (win.length < 10 || p.y !== Math.min(...win.map((q) => q.y))) continue;
    const before = s.filter((q) => q.t < p.t && q.t >= p.t - 0.5);
    const after = s.filter((q) => q.t > p.t && q.t <= p.t + 0.5);
    if (before.length === 0 || after.length === 0) continue;
    if (Math.max(...before.map((q) => q.y)) - p.y < 0.12 * H) continue;
    if (Math.max(...after.map((q) => q.y)) - p.y < 0.12 * H) continue;
    // One apex per throw: a second minimum within 0.2 s on the same track is the same throw.
    if (apexes.some((a) => a.id === id && Math.abs(a.t - p.t) < 0.2)) continue;
    apexes.push({ id, ...p });
  }
}

const summarize = (label: string, peaks: { t: number; x: number; y: number }[]): void => {
  const near = (
    p: { t: number; x: number; y: number },
    a: { t: number; x: number; y: number },
  ): boolean => Math.abs(p.t - a.t) <= 0.2 && Math.hypot(p.x - a.x, p.y - a.y) < 0.15 * H;
  const found = apexes.filter((a) => peaks.some((p) => near(p, a))).length;
  const spurious = peaks.filter((p) => !apexes.some((a) => near(p, a))).length;
  console.log(
    `${label.padEnd(34)} ${String(found)}/${String(apexes.length)} apexes found (${((100 * found) / apexes.length).toFixed(0)}%), ${String(peaks.length)} peaks, ${String(spurious)} not near a real apex`,
  );
};

const live = log.records.filter((r): r is Extract<Rec, { k: 'p' }> => r.k === 'p');
console.log(`${file}\n${String(apexes.length)} real apexes in ${String(byId.size)} tracks`);
if (live.length > 0) summarize("live (the log's p records)", live);
const base = replay({});
summarize('replay, default options', base);
if (process.env.SWEEP !== undefined) {
  for (const maxRmsPx of [9, 12, 16, 24]) {
    summarize(`replay, maxRmsPx ${String(maxRmsPx)}`, replay({ maxRmsPx, maxRmsBallFrac: 0.001 }));
  }
  for (const frac of [0.1, 0.14, 0.18, 0.22, 0.3]) {
    summarize(`replay, maxRmsBallFrac ${String(frac)}`, replay({ maxRmsBallFrac: frac }));
  }
}
/** How far each peak is from the nearest detected ball box (within 0.06 s), as px and a share of its width. */
function accuracy(label: string, peaks: Found[]): void {
  const dist: number[] = [];
  const rel: number[] = [];
  for (const p of peaks) {
    let best: { d: number; w: number } | null = null;
    for (const r of log.records) {
      if (r.k !== 'd') continue;
      const d = r as Extract<Rec, { k: 'd' }>;
      if (Math.abs(d.t - p.t) > 0.06) continue;
      for (const b of d.boxes) {
        const cx = ((b[0] ?? 0) + (b[2] ?? 0)) / 2;
        const cy = ((b[1] ?? 0) + (b[3] ?? 0)) / 2;
        const dd = Math.hypot(cx - p.x, cy - p.y);
        if (best === null || dd < best.d) best = { d: dd, w: (b[2] ?? 0) - (b[0] ?? 0) };
      }
    }
    if (best !== null && best.d < 0.15 * H) {
      dist.push(best.d);
      rel.push(best.d / best.w);
    }
  }
  const q = (v: number[], f: number): number =>
    [...v].sort((x, y) => x - y)[Math.floor(f * (v.length - 1))] ?? Number.NaN;
  console.log(
    `${label.padEnd(34)} ${String(dist.length)} peaks with a box: distance median ${q(dist, 0.5).toFixed(1)} px, p90 ${q(dist, 0.9).toFixed(1)}, max ${q(dist, 1).toFixed(1)}; share of ball width median ${q(rel, 0.5).toFixed(2)}, p90 ${q(rel, 0.9).toFixed(2)}`,
  );
}
accuracy(
  'accuracy, live peaks',
  live.map((p) => ({ t: p.t, x: p.x, y: p.y, id: 0, rms: 0 })),
);
accuracy('accuracy, replay (new default)', base);
accuracy('accuracy, replay (old 6 px limit)', replay({ maxRmsBallFrac: 0.001 }));

const rms = base.map((p) => p.rms).sort((a, b) => a - b);
if (rms.length > 0) {
  console.log(
    `fit rms of the peaks found: median ${(rms[Math.floor(rms.length / 2)] ?? 0).toFixed(1)} px, max ${(rms[rms.length - 1] ?? 0).toFixed(1)} px`,
  );
}

if (process.env.WORST !== undefined) {
  // The peaks farthest from any detected box, to see what they have in common.
  const rows = base.map((p) => {
    let best = Number.POSITIVE_INFINITY;
    for (const r of log.records) {
      if (r.k !== 'd') continue;
      const d = r as Extract<Rec, { k: 'd' }>;
      if (Math.abs(d.t - p.t) > 0.06) continue;
      for (const b of d.boxes) {
        best = Math.min(
          best,
          Math.hypot(((b[0] ?? 0) + (b[2] ?? 0)) / 2 - p.x, ((b[1] ?? 0) + (b[3] ?? 0)) / 2 - p.y),
        );
      }
    }
    return { ...p, best };
  });
  for (const r of rows.sort((a, b) => b.best - a.best).slice(0, 8)) {
    console.log(
      `  t=${r.t.toFixed(2)} id=${String(r.id)} at (${r.x.toFixed(0)}, ${r.y.toFixed(0)}) rms ${r.rms.toFixed(1)} px, ${Number.isFinite(r.best) ? r.best.toFixed(0) : 'no'} px from the nearest box`,
    );
  }
}

if (process.env.BUCKETS !== undefined) {
  const dist = (p: Found): number => {
    let best = Number.POSITIVE_INFINITY;
    for (const r of log.records) {
      if (r.k !== 'd') continue;
      const d = r as Extract<Rec, { k: 'd' }>;
      if (Math.abs(d.t - p.t) > 0.06) continue;
      for (const b of d.boxes) {
        best = Math.min(
          best,
          Math.hypot(((b[0] ?? 0) + (b[2] ?? 0)) / 2 - p.x, ((b[1] ?? 0) + (b[3] ?? 0)) / 2 - p.y),
        );
      }
    }
    return best;
  };
  for (const [lo, hi] of [
    [0, 4],
    [4, 8],
    [8, 12],
    [12, 16],
    [16, 30],
  ] as const) {
    const ds = base
      .filter((p) => p.rms >= lo && p.rms < hi)
      .map(dist)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const q = (f: number): string => (ds[Math.floor(f * (ds.length - 1))] ?? Number.NaN).toFixed(0);
    console.log(
      `  fit rms ${String(lo)}–${String(hi)} px: ${String(ds.length)} peaks, distance to nearest box median ${q(0.5)}, p90 ${q(0.9)}, max ${q(1)} px`,
    );
  }
}

if (process.env.TIMELINE !== undefined) {
  // Per 5 s: frames with 0–3 confirmed active tracks, real apexes, and replay peaks found.
  const fr = log.records.filter((r): r is Extract<Rec, { k: 'f' }> => r.k === 'f');
  const last = fr[fr.length - 1]?.t ?? 0;
  for (let t0 = 0; t0 < last; t0 += 5) {
    const inB = fr.filter((f) => f.t >= t0 && f.t < t0 + 5);
    const counts = [0, 0, 0, 0];
    for (const f of inB) {
      const n = Math.min(3, f.tracks.filter((t) => t[0] > 0 && t[5] === 'a').length);
      counts[n] = (counts[n] ?? 0) + 1;
    }
    const ap = apexes.filter((a) => a.t >= t0 && a.t < t0 + 5);
    const found = ap.filter((a) =>
      base.some((p) => Math.abs(p.t - a.t) <= 0.2 && Math.hypot(p.x - a.x, p.y - a.y) < 0.15 * H),
    ).length;
    const pk = base.filter((p) => p.t >= t0 && p.t < t0 + 5).length;
    console.log(
      `  ${String(t0).padStart(2)}–${String(t0 + 5).padStart(2)} s: confirmed-active tracks per frame 0/1/2/3+ = ${counts.map((c) => String(Math.round((100 * c) / Math.max(1, inB.length))).padStart(3)).join('/')}%, real apexes ${String(ap.length)}, found ${String(found)}, peaks ${String(pk)}`,
    );
  }
}
