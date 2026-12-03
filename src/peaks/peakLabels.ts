/**
 * Ground-truth peaks for a clip (SPEC 3.7): where and when each throw really reached its apex,
 * marked by hand. One JSON file per clip in fixtures-private/peaks/ (never committed, SPEC D12).
 * Positions are in unmirrored source-video pixels, times are frame presentation times (rVFC
 * mediaTime, seconds), like everything else in the pipeline. Pure: no DOM.
 */

export interface PeakLabel {
  /** Presentation time of the frame the apex was marked on, seconds. */
  tSec: number;
  /** The ball's center at the apex, video px. */
  xPx: number;
  yPx: number;
}

export interface ClipPeaks {
  version: 1;
  clip: string;
  videoWidthPx: number;
  videoHeightPx: number;
  /** Sorted by tSec, then xPx. */
  peaks: PeakLabel[];
}

/** Two labels on one frame closer than this are the same apex marked twice. */
export const duplicateRadiusPx = 20;

/** A click this close to a label (video px) selects it, e.g. to delete it. */
export const pickRadiusPx = 40;

export function emptyPeaks(clip: string, videoWidthPx: number, videoHeightPx: number): ClipPeaks {
  return { version: 1, clip, videoWidthPx, videoHeightPx, peaks: [] };
}

/** Whole microseconds, as `frameKey` in the box labeler: the same frame gets the same key. */
const keyOf = (tSec: number): number => Math.round(tSec * 1e6);

const byTime = (a: PeakLabel, b: PeakLabel): number => a.tSec - b.tSec || a.xPx - b.xPx;

/**
 * Adds a label. One already on the same frame within `duplicateRadiusPx` is replaced (a re-click
 * to correct the position). Returns new data; the argument is not changed.
 */
export function addPeak(data: ClipPeaks, label: PeakLabel): ClipPeaks {
  const peaks = data.peaks.filter(
    (p) =>
      keyOf(p.tSec) !== keyOf(label.tSec) ||
      Math.hypot(p.xPx - label.xPx, p.yPx - label.yPx) >= duplicateRadiusPx,
  );
  peaks.push({ ...label });
  peaks.sort(byTime);
  return { ...data, peaks };
}

/** True if a label with exactly these values is in the data. */
export function hasPeak(data: ClipPeaks, label: PeakLabel): boolean {
  return data.peaks.some(
    (p) => keyOf(p.tSec) === keyOf(label.tSec) && p.xPx === label.xPx && p.yPx === label.yPx,
  );
}

/** The labels of `added` (in order) that are still in the data: undo bookkeeping after edits. */
export function pruneAdded(added: readonly PeakLabel[], data: ClipPeaks): PeakLabel[] {
  return added.filter((p) => hasPeak(data, p));
}

/** Removes one label (matched by value). Returns the data unchanged if it isn't there. */
export function removePeak(data: ClipPeaks, label: PeakLabel): ClipPeaks {
  const i = data.peaks.findIndex(
    (p) => keyOf(p.tSec) === keyOf(label.tSec) && p.xPx === label.xPx && p.yPx === label.yPx,
  );
  if (i < 0) return data;
  return { ...data, peaks: data.peaks.filter((_, j) => j !== i) };
}

/** The label on frame `tSec` nearest to (xPx, yPx) within `maxPx`, or null. */
export function pickPeak(
  data: ClipPeaks,
  tSec: number,
  xPx: number,
  yPx: number,
  maxPx = pickRadiusPx,
): PeakLabel | null {
  let best: PeakLabel | null = null;
  let bestPx = maxPx;
  for (const p of data.peaks) {
    if (keyOf(p.tSec) !== keyOf(tSec)) continue;
    const d = Math.hypot(p.xPx - xPx, p.yPx - yPx);
    if (d <= bestPx) {
      best = p;
      bestPx = d;
    }
  }
  return best;
}

/** Labels within `windowSec` of `tSec` (either side), for drawing the neighbors. */
export function peaksNear(data: ClipPeaks, tSec: number, windowSec: number): PeakLabel[] {
  return data.peaks.filter((p) => Math.abs(p.tSec - tSec) <= windowSec);
}

/** The first label strictly after (direction 1) or before (-1) `tSec`, or null. */
export function neighborPeak(data: ClipPeaks, tSec: number, direction: 1 | -1): PeakLabel | null {
  const t = keyOf(tSec);
  const candidates = data.peaks.filter((p) =>
    direction === 1 ? keyOf(p.tSec) > t : keyOf(p.tSec) < t,
  );
  if (candidates.length === 0) return null;
  return direction === 1 ? (candidates[0] ?? null) : (candidates[candidates.length - 1] ?? null);
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates a parsed JSON file; throws with the reason. Sorts the labels. */
export function parsePeaks(json: unknown): ClipPeaks {
  const bad = (what: string): never => {
    throw new Error(`Invalid peaks file: ${what}`);
  };
  if (typeof json !== 'object' || json === null) return bad('not an object');
  const o = json as Record<string, unknown>;
  if (o.version !== 1) return bad('unsupported version');
  if (typeof o.clip !== 'string') return bad('clip');
  if (!isFiniteNumber(o.videoWidthPx) || !isFiniteNumber(o.videoHeightPx)) return bad('size');
  if (!Array.isArray(o.peaks)) return bad('peaks');
  const peaks = o.peaks.map((p: unknown): PeakLabel => {
    if (typeof p !== 'object' || p === null) return bad('peak');
    const { tSec, xPx, yPx } = p as Record<string, unknown>;
    if (!isFiniteNumber(tSec) || !isFiniteNumber(xPx) || !isFiniteNumber(yPx))
      return bad('peak fields');
    return { tSec, xPx, yPx };
  });
  peaks.sort(byTime);
  return {
    version: 1,
    clip: o.clip,
    videoWidthPx: o.videoWidthPx,
    videoHeightPx: o.videoHeightPx,
    peaks,
  };
}

/** "37 peaks, 3 s – 44 s": what the side panel says. */
export function peaksSummary(data: ClipPeaks): string {
  const first = data.peaks[0];
  const last = data.peaks[data.peaks.length - 1];
  if (first === undefined || last === undefined) return 'no peaks yet';
  const n = data.peaks.length;
  return `${String(n)} peak${n === 1 ? '' : 's'}, ${first.tSec.toFixed(1)} s – ${last.tSec.toFixed(1)} s`;
}
