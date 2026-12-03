/**
 * Scores the peaks the app found live against the hand-marked ground truth (SPEC 3.8).
 *
 *   npm run eval:peaks -- <track-log.json> [peaks.json]
 *
 * The track log is what the app's "Save track log" button writes: its `p` records are the peaks
 * the live pipeline reported (and what scoring made of each: hit, miss, low, off). The ground
 * truth is fixtures-private/peaks/<clip>.json from the peak labeler (SPEC 3.7), looked up by the
 * clip named in the log unless given. Only the stretch between the first and last mark is judged.
 * The ball diameter, the unit of the error, is the median size of the detector's boxes in the log.
 *
 * Each run is saved to fixtures-private/eval/peaks-<clip>.json and the next run prints what
 * changed since (set NOSAVE=1 to leave it alone, e.g. to try something without recording it).
 * Track logs are from a live session: to compare a tracker or peak-detector change, replay the
 * same log (`tools/replayTrackLog.ts`) or record a new one on the same clip.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  defaultMatchOptions,
  evaluatePeaks,
  formatSummary,
  summarizeEval,
  type EvalSummary,
  type FoundPeak,
} from '../src/peaks/peakEval';
import { parsePeaks } from '../src/peaks/peakLabels';

interface LogRecord {
  k: string;
  t?: number;
  x?: number;
  y?: number;
  res?: string;
  boxes?: number[][];
}

const args = process.argv.slice(2).filter((a) => a !== '--');
const [logFile, peaksArg] = args;
if (logFile === undefined) throw new Error('usage: evalPeaks.ts <track-log.json> [peaks.json]');

const log = JSON.parse(readFileSync(logFile, 'utf8')) as {
  meta: { clip: string };
  records: LogRecord[];
};
const fixtures = path.resolve(import.meta.dirname, '..', 'fixtures-private');
const stem = log.meta.clip.replace(/\.[^.]+$/, '');
const peaksFile = peaksArg ?? path.join(fixtures, 'peaks', `${stem}.json`);
if (!existsSync(peaksFile)) {
  throw new Error(`No ground truth at ${peaksFile}: mark peaks with /peaks.html first`);
}
const truth = parsePeaks(JSON.parse(readFileSync(peaksFile, 'utf8')));
if (truth.clip !== log.meta.clip) {
  throw new Error(`The peaks are for ${truth.clip}, the track log is for ${log.meta.clip}`);
}

const found: FoundPeak[] = [];
const sizes: number[] = [];
for (const r of log.records) {
  if (r.k === 'p' && r.t !== undefined && r.x !== undefined && r.y !== undefined) {
    found.push({ tSec: r.t, xPx: r.x, yPx: r.y, outcome: r.res ?? '' });
  } else if (r.k === 'd' && r.boxes !== undefined) {
    for (const b of r.boxes) {
      const [x1, y1, x2, y2] = b;
      if (x1 !== undefined && y1 !== undefined && x2 !== undefined && y2 !== undefined) {
        sizes.push(Math.max(x2 - x1, y2 - y1));
      }
    }
  }
}
if (found.length === 0) {
  throw new Error('The log has no peaks (p records): record it with the current app');
}
sizes.sort((a, b) => a - b);
const diameterPx = sizes[Math.floor(sizes.length / 2)] ?? 0;
if (!(diameterPx > 0)) throw new Error('The log has no detections to take the ball size from');

const result = evaluatePeaks(truth.peaks, found, defaultMatchOptions(diameterPx));
const summary = summarizeEval(result, diameterPx);

const evalFile = path.join(fixtures, 'eval', `peaks-${stem}.json`);
const previous = existsSync(evalFile)
  ? (JSON.parse(readFileSync(evalFile, 'utf8')) as { log: string; summary: EvalSummary })
  : null;

console.log(`${log.meta.clip}: ${path.basename(logFile)}`);
console.log(
  `stretch ${result.fromSec.toFixed(1)}–${result.toSec.toFixed(1)} s, ball diameter ${diameterPx.toFixed(0)} px, ${String(found.length)} peaks in the log`,
);
if (previous !== null) console.log(`compared with the previous run (${previous.log})`);
for (const line of formatSummary(summary, previous?.summary ?? null)) console.log(line);
const list = (title: string, times: number[]): void => {
  if (times.length > 0) console.log(`${title}: ${times.map((t) => t.toFixed(2)).join(' ')}`);
};
list(
  'missed at (s)',
  result.missed.map((m) => m.tSec),
);
list(
  'extra at (s)',
  result.extra.map((e) => e.tSec),
);
const worst = [...result.matches].sort((a, b) => b.distPx - a.distPx).slice(0, 5);
if (worst.length > 0) {
  console.log(
    `worst errors: ${worst.map((m) => `${m.label.tSec.toFixed(2)} s ${(m.distPx / diameterPx).toFixed(2)} d`).join(', ')}`,
  );
}

if (process.env.NOSAVE === '1') {
  console.log('(not saved: NOSAVE=1)');
} else {
  mkdirSync(path.dirname(evalFile), { recursive: true });
  writeFileSync(
    evalFile,
    `${JSON.stringify({ log: path.basename(logFile), when: new Date().toISOString(), summary }, null, 1)}\n`,
  );
}
