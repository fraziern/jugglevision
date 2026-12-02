/**
 * ID stability of saved track logs (SPEC 2.8): the share of in-flight track-frames whose ID is
 * on the color of its own ball (a swap to a ball of another color is an error), plus how many IDs
 * were issued for the balls there are (see `track/idStability.ts`
 * for the definition and its limits).
 *
 *   npm run eval:tracks -- <track-log.json | folder> [...]
 *
 * Takes files saved by the "Save track log" button, or folders of them (every `*.json` inside).
 * When the labeler's file for the clip is in `fixtures-private/labels/` (or the folder given with
 * `--labels <folder>`), a second line scores the IDs against those hand-checked labels, which
 * cover only the first few seconds of a clip but need no color guess.
 * Prints one line per log, then the color groups with the IDs that carried each. Compare runs of
 * the tracker on the same clip; a color cannot tell two balls of one color apart.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  evaluateIdStability,
  withLabelsAsDetections,
  type LabelFile,
  type TrackLogFile,
} from '../src/track/idStability.ts';

const rawArgs = process.argv.slice(2).filter((a) => a !== '--');
const flagAt = rawArgs.indexOf('--labels');
const args = flagAt >= 0 ? rawArgs.filter((_, i) => i !== flagAt && i !== flagAt + 1) : rawArgs;
if (args.length === 0) {
  throw new Error('usage: npm run eval:tracks -- <track-log.json | folder> [...]');
}

const labelsArg = process.argv.indexOf('--labels');
const labelsDir = labelsArg >= 0 ? (process.argv[labelsArg + 1] ?? '') : 'fixtures-private/labels';

function show(name: string, r: ReturnType<typeof evaluateIdStability>): void {
  const pct = Number.isNaN(r.stableFraction) ? '–' : `${(100 * r.stableFraction).toFixed(1)}%`;
  const one = Number.isNaN(r.oneIdFraction) ? '–' : `${(100 * r.oneIdFraction).toFixed(1)}%`;
  console.log(
    `${name}: stable ${pct}, one ID per color ${one}, of ${String(r.samples)} samples` +
      ` (${String(r.flightFrames)} flight frames in ${r.durationSec.toFixed(1)} s),` +
      ` swapped ${String(r.swappedSamples)}, IDs ${String(r.idsIssued)}` +
      ` (max ${String(r.maxActive)} at once, ${String(r.excessIds)} excess), by ${r.identity}` +
      (r.colorsSeparateBalls ? '' : ' [fewer colors than balls: same-color swaps not seen]'),
  );
  for (const g of r.groups) {
    const ids = Object.entries(g.ids)
      .sort((x, y) => y[1] - x[1])
      .map(([id, n]) => `#${id}:${String(n)}`)
      .join(' ');
    console.log(`    ${g.label}  ${String(g.samples)} samples  ${ids}`);
  }
}

const files: string[] = [];
for (const arg of args) {
  if (statSync(arg).isDirectory()) {
    for (const name of readdirSync(arg).sort()) {
      if (name.endsWith('.json')) files.push(join(arg, name));
    }
  } else {
    files.push(arg);
  }
}

let totalSamples = 0;
let totalStable = 0;
for (const file of files) {
  let log: TrackLogFile & { format?: string };
  try {
    log = JSON.parse(readFileSync(file, 'utf8')) as TrackLogFile & { format?: string };
  } catch {
    console.log(`${file}: not JSON, skipped`);
    continue;
  }
  if (log.format !== 'juggle-targets-track-log') {
    console.log(`${file}: not a track log, skipped`);
    continue;
  }
  const r = evaluateIdStability(log);
  totalSamples += r.samples;
  totalStable += r.stableSamples;
  show(basename(file), r);
  // Ground truth: the labeled frames of the same clip, when the labeler's file is there.
  const labelFile = join(labelsDir, `${log.meta.clip.replace(/.[^.]+$/, '')}.json`);
  if (existsSync(labelFile)) {
    const labels = JSON.parse(readFileSync(labelFile, 'utf8')) as LabelFile;
    const g = evaluateIdStability(withLabelsAsDetections(log, labels));
    show('  vs labels', g);
  }
}
if (totalSamples > 0) {
  console.log(
    `all: stable ${((100 * totalStable) / totalSamples).toFixed(1)}% of ${String(totalSamples)} samples`,
  );
}
