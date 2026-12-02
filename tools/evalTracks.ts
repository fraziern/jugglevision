/**
 * ID stability of saved track logs (SPEC 2.8): the share of in-flight track-frames whose ID is
 * on the color of its own ball (a swap to a ball of another color is an error), plus how many IDs
 * were issued for the balls there are (see `track/idStability.ts`
 * for the definition and its limits).
 *
 *   npm run eval:tracks -- <track-log.json | folder> [...]
 *
 * Takes files saved by the "Save track log" button, or folders of them (every `*.json` inside).
 * Prints one line per log, then the color groups with the IDs that carried each. Compare runs of
 * the tracker on the same clip; a color cannot tell two balls of one color apart.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { evaluateIdStability, type TrackLogFile } from '../src/track/idStability.ts';

const args = process.argv.slice(2).filter((a) => a !== '--');
if (args.length === 0) {
  throw new Error('usage: npm run eval:tracks -- <track-log.json | folder> [...]');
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
  const pct = Number.isNaN(r.stableFraction) ? '–' : `${(100 * r.stableFraction).toFixed(1)}%`;
  console.log(
    `${basename(file)}: stable ${pct} of ${String(r.samples)} samples` +
      ` (${String(r.flightFrames)} flight frames in ${r.durationSec.toFixed(1)} s),` +
      ` swapped ${String(r.swappedSamples)}, IDs ${String(r.idsIssued)}` +
      ` (max ${String(r.maxActive)} at once, ${String(r.excessIds)} excess)` +
      (r.colorsSeparateBalls ? '' : ' [fewer colors than balls: same-color swaps not seen]'),
  );
  for (const g of r.groups) {
    const ids = Object.entries(g.ids)
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => `#${id}:${String(n)}`)
      .join(' ');
    console.log(`    hue ${String(g.hueDeg)}°  ${String(g.samples)} samples  ${ids}`);
  }
}
if (totalSamples > 0) {
  console.log(
    `all: stable ${((100 * totalStable) / totalSamples).toFixed(1)}% of ${String(totalSamples)} samples`,
  );
}
