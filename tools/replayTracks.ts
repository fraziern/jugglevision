/**
 * Replays dumped detections (training/dump_detections.py) through the TrackManager, as the app
 * would see them: the detector runs on every Nth frame and its result arrives a few frames late.
 *
 *   npx vite-node tools/replayTracks.ts -- <dets.json> [everyFrames=3] [latencyFrames=1]
 *
 * MIN_SCORE=<s> drops boxes below that score first (default 0.25; dumps may hold fainter ones),
 * TRACK_OPTS=<json> sets tracker options. LOG_OUT=<file.json> writes a track log (no color-search
 * blobs in it) that `npm run eval:tracks` scores: the share of flight frames with a stable ID and
 * the IDs issued per color.
 *
 * PEAKS=1 also runs the peak detector (SPEC 3.1) and prints its peaks: count, rate, per-ID spacing.
 *
 * Prints how many track IDs were issued and how many tracks are alive, per second, then how the
 * tracks that ended died (SPEC 2.6 step 0): by cause, and whether the detector still saw a box of
 * the track's class near where it ended within the next 0.5 s (the ball was there: a rebirth).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Detection } from '../src/detect/types';
import { PeakDetector, peakOptionsForFrame, type Peak } from '../src/track/peakDetector';
import { TrackLog } from '../src/track/trackLog';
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

const minScore = Number(process.env.MIN_SCORE ?? 0.25);
const reachPx = 1.5 * (trackerOptionsForFrame(dump.heightPx).gatePx ?? 60);
interface Death {
  reason: string;
  id: number;
  classId: number;
  tSec: number;
  xPx: number;
  yPx: number;
  speedPxPerS: number;
  unseenSec: number;
  lastXPx: number;
  lastYPx: number;
}
const log = new TrackLog(10_000_000);
const deaths: Death[] = [];
let reclaims = 0;
const births: { tSec: number; xPx: number; yPx: number; classId: number }[] = [];
const opts: ConstructorParameters<typeof TrackManager>[0] = {
  ...trackerOptionsForFrame(dump.heightPx),
  ...(JSON.parse(process.env.TRACK_OPTS ?? '{}') as object),
  onEvent: (e) => {
    log.event(e);
    if (e.kind === 'death') {
      deaths.push({
        reason: e.reason,
        id: e.id,
        classId: e.classId,
        tSec: e.nowSec,
        xPx: e.xPx,
        yPx: e.yPx,
        speedPxPerS: e.speedPxPerS,
        unseenSec: e.unseenSec,
        lastXPx: e.lastXPx,
        lastYPx: e.lastYPx,
      });
    } else if (e.kind === 'reclaim') reclaims++;
    else if (e.kind === 'birth')
      births.push({ tSec: e.nowSec, xPx: e.xPx, yPx: e.yPx, classId: e.classId });
  },
};
const mgr = new TrackManager(opts);
const peakDetector = new PeakDetector(peakOptionsForFrame(dump.heightPx));
const peaksFound: Peak[] = [];
let issued = 0;
const perSecond: string[] = [];
let sumActive = 0;
dump.frames.forEach((_, i) => {
  mgr.advance(i * dt);
  log.frame(i * dt, mgr.tracks);
  const j = i - latency;
  if (j >= 0 && j % every === 0) {
    const boxes = (dump.frames[j] ?? []).filter((b) => (b[4] ?? 0) >= minScore);
    mgr.ingest(j * dt, boxes.map(toDet));
    log.detections(
      i * dt,
      j * dt,
      boxes.map((b) => ({
        x1: b[0] ?? 0,
        y1: b[1] ?? 0,
        x2: b[2] ?? 0,
        y2: b[3] ?? 0,
        score: b[4] ?? 0,
        classId: b[5] ?? 0,
        ...(b[6] === undefined || b[7] === undefined ? {} : { hueDeg: b[6], saturation: b[7] }),
      })),
    );
  }
  const tracks = mgr.tracks;
  if (process.env.PEAKS !== undefined || process.env.PEAK_CHECK !== undefined)
    peaksFound.push(...peakDetector.update(i * dt, tracks, mgr.gravityPxPerS2));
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

/** Was a box of this class near the point in the 0.5 s after `tSec` (the ball was still visible)? */
function ballStillThere(d: Death): boolean {
  const from = Math.max(0, Math.floor(d.tSec / dt) - 1);
  const to = Math.min(dump.frames.length - 1, Math.ceil((d.tSec + 0.5) / dt));
  for (let f = from; f <= to; f++) {
    for (const b of dump.frames[f] ?? []) {
      if ((b[4] ?? 0) < minScore || (b[5] ?? -1) !== d.classId) continue;
      const cx = ((b[0] ?? 0) + (b[2] ?? 0)) / 2;
      const cy = ((b[1] ?? 0) + (b[3] ?? 0)) / 2;
      if (Math.hypot(cx - d.xPx, cy - d.yPx) <= reachPx) return true;
    }
  }
  return false;
}
console.log(`reclaims (a returning ball took its old ID): ${String(reclaims)}`);
const reasons = [...new Set(deaths.map((d) => d.reason))].sort();
console.log(
  'deaths by cause (confirmed = had an ID; seen = a box of its class within ' +
    reachPx.toFixed(0) +
    ' px in the next 0.5 s; reborn = a new track within 0.6 s and 2x that reach):',
);
for (const r of reasons) {
  const ds = deaths.filter((d) => d.reason === r);
  const confirmed = ds.filter((d) => d.id > 0);
  const seen = confirmed.filter(ballStillThere).length;
  const reborn = confirmed.filter((d) =>
    births.some(
      (b) =>
        b.tSec >= d.tSec &&
        b.tSec <= d.tSec + 0.6 &&
        Math.hypot(b.xPx - d.xPx, b.yPx - d.yPx) <= 2 * reachPx,
    ),
  ).length;
  const speed =
    confirmed.length === 0
      ? 0
      : confirmed.reduce((a, d) => a + d.speedPxPerS, 0) / confirmed.length;
  console.log(
    `  ${r.padEnd(10)} total ${String(ds.length).padStart(4)}  confirmed ${String(confirmed.length).padStart(3)}  seen ${String(seen).padStart(3)}  reborn ${String(reborn).padStart(3)}  mean speed ${speed.toFixed(0)} px/s`,
  );
}
if (process.env.DEATH_LIST !== undefined) {
  console.log(
    'confirmed deaths: time, reason, class, x, y (frame height ' +
      String(dump.heightPx) +
      '), next birth after it (dt s, x, y)',
  );
  for (const d of deaths.filter((x) => x.id > 0)) {
    const nb = births.find((b) => b.tSec > d.tSec);
    console.log(
      `  t=${d.tSec.toFixed(2)} ${d.reason} cls=${String(d.classId)} x=${d.xPx.toFixed(0)} y=${d.yPx.toFixed(0)} speed=${d.speedPxPerS.toFixed(0)} unseen=${d.unseenSec.toFixed(2)}s last seen at x=${d.lastXPx.toFixed(0)} y=${d.lastYPx.toFixed(0)}  next birth ${nb === undefined ? '-' : `+${(nb.tSec - d.tSec).toFixed(2)}s cls=${String(nb.classId)} x=${nb.xPx.toFixed(0)} y=${nb.yPx.toFixed(0)}`}`,
    );
  }
}

if (process.env.LOG_OUT !== undefined) {
  writeFileSync(
    process.env.LOG_OUT,
    JSON.stringify(
      log.toJSON({
        clip: file.replace(/^.*dets-/, '').replace(/.json$/, ''),
        widthPx: dump.widthPx,
        heightPx: dump.heightPx,
        options: {},
      }),
    ),
  );
}

/**
 * PEAK_CHECK=1: how far each peak is from the ball the detector saw at that moment. For each peak
 * it takes the detected box of the peak's color class nearest to the peak position, on the frames
 * around its time (the dump has every frame), and reports the offset in px and as a share of that
 * box's width. Near the apex the ball hardly moves, so a good peak is within a detection's noise.
 */
if (process.env.PEAK_CHECK !== undefined) {
  const rows: {
    dx: number;
    dy: number;
    dist: number;
    widthPx: number;
    tSec: number;
    cls: number;
  }[] = [];
  let unmatched = 0;
  for (const peak of peaksFound) {
    const f0 = Math.round(peak.tSec / dt);
    let best: { dx: number; dy: number; dist: number; widthPx: number } | null = null;
    for (const f of [f0 - 1, f0, f0 + 1]) {
      for (const b of dump.frames[f] ?? []) {
        if ((b[4] ?? 0) < minScore || (b[5] ?? -1) !== peak.classId) continue;
        const cx = ((b[0] ?? 0) + (b[2] ?? 0)) / 2;
        const cy = ((b[1] ?? 0) + (b[3] ?? 0)) / 2;
        const dist = Math.hypot(cx - peak.xPx, cy - peak.yPx);
        if (best === null || dist < best.dist) {
          best = { dx: peak.xPx - cx, dy: peak.yPx - cy, dist, widthPx: (b[2] ?? 0) - (b[0] ?? 0) };
        }
      }
    }
    if (best === null || best.dist > 0.2 * dump.heightPx) unmatched++;
    else rows.push({ ...best, tSec: peak.tSec, cls: peak.classId });
  }
  const q = (a: number[], f: number): number => {
    const v = [...a].sort((x, y) => x - y);
    return v[Math.floor(f * (v.length - 1))] ?? Number.NaN;
  };
  const dist = rows.map((r) => r.dist);
  const rel = rows.map((r) => r.dist / r.widthPx);
  const dys = rows.map((r) => r.dy);
  const dxs = rows.map((r) => r.dx);
  console.log(
    `peak check: ${String(rows.length)} peaks matched to a detected ball (${String(unmatched)} with none within 0.2 H)`,
  );
  console.log(
    `  distance px: median ${q(dist, 0.5).toFixed(1)}, p90 ${q(dist, 0.9).toFixed(1)}, max ${q(dist, 1).toFixed(1)}; as share of ball width: median ${q(rel, 0.5).toFixed(2)}, p90 ${q(rel, 0.9).toFixed(2)}; ball width median ${q(
      rows.map((r) => r.widthPx),
      0.5,
    ).toFixed(0)} px`,
  );
  console.log(
    `  signed dy (peak − ball, + is lower): median ${q(dys, 0.5).toFixed(1)}, p10 ${q(dys, 0.1).toFixed(1)}, p90 ${q(dys, 0.9).toFixed(1)}; dx median ${q(dxs, 0.5).toFixed(1)}, p10 ${q(dxs, 0.1).toFixed(1)}, p90 ${q(dxs, 0.9).toFixed(1)}`,
  );
}

if (process.env.PEAKS !== undefined) {
  const secs = dump.frames.length * dt;
  console.log(
    `peaks: ${String(peaksFound.length)} in ${secs.toFixed(0)} s (${(peaksFound.length / secs).toFixed(2)}/s), at ${dump.heightPx.toFixed(0)} px high`,
  );
  const byId = new Map<number, Peak[]>();
  for (const p of peaksFound) byId.set(p.trackId, [...(byId.get(p.trackId) ?? []), p]);
  for (const [id, ps] of [...byId].sort((a, b) => a[0] - b[0])) {
    const gaps = ps
      .slice(1)
      .map((p, k) => p.tSec - (ps[k]?.tSec ?? 0))
      .sort((a, b) => a - b);
    const ys = ps.map((p) => p.yPx).sort((a, b) => a - b);
    const q = (a: number[], f: number): number => a[Math.floor(f * (a.length - 1))] ?? Number.NaN;
    if (process.env.PEAK_GAPS !== undefined) {
      const long = ps
        .slice(1)
        .map((p, k) => ({ from: ps[k]?.tSec ?? 0, gap: p.tSec - (ps[k]?.tSec ?? 0) }))
        .filter((g) => g.gap > 1.5 * q(gaps, 0.5));
      console.log(
        `  #${String(id)} long gaps: ${long.map((g) => `${g.from.toFixed(1)}s+${g.gap.toFixed(1)}`).join(' ')}`,
      );
    }
    console.log(
      `  #${String(id)}: ${String(ps.length)} peaks, spacing median ${q(gaps, 0.5).toFixed(2)} s (min ${q(gaps, 0).toFixed(2)}), apex y median ${q(ys, 0.5).toFixed(0)} (p10 ${q(ys, 0.1).toFixed(0)}, p90 ${q(ys, 0.9).toFixed(0)}), mean fit rms ${(ps.reduce((a, p) => a + p.rmsPx, 0) / ps.length).toFixed(1)} px`,
    );
  }
}
