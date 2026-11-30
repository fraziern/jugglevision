/**
 * Exact frame presentation times for the first video track of an MP4/MOV file, read from
 * its sample tables (moov/trak/mdia/minf/stbl: stts + ctts, timescale from mdhd, start
 * offset from edts/elst). The labeller steps frame by frame with these instead of guessing
 * frame durations, which vary in phone recordings (variable frame rate, held frames).
 */

interface Box {
  type: string;
  /** Payload start and end (after the header), absolute offsets in the buffer. */
  start: number;
  end: number;
}

function readType(view: DataView, at: number): string {
  return String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3),
  );
}

/** Box header at `at`; size 1 = 64-bit size follows, size 0 = to the end of `limit`. */
function readBoxHeader(
  view: DataView,
  at: number,
  limit: number,
): { type: string; headerSize: number; size: number } {
  let size = view.getUint32(at);
  const type = readType(view, at + 4);
  let headerSize = 8;
  if (size === 1) {
    size = Number(view.getBigUint64(at + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = limit - at;
  }
  if (size < headerSize || at + size > limit) throw new Error(`Malformed MP4 box '${type}'`);
  return { type, headerSize, size };
}

function children(view: DataView, parent: Box): Box[] {
  const boxes: Box[] = [];
  let at = parent.start;
  while (at + 8 <= parent.end) {
    const { type, headerSize, size } = readBoxHeader(view, at, parent.end);
    boxes.push({ type, start: at + headerSize, end: at + size });
    at += size;
  }
  return boxes;
}

function child(view: DataView, parent: Box, type: string): Box | undefined {
  return children(view, parent).find((b) => b.type === type);
}

function need(box: Box | undefined, what: string): Box {
  if (box === undefined) throw new Error(`MP4 has no ${what}`);
  return box;
}

/**
 * Frame presentation times (seconds, ascending) of the first video track, from the bytes
 * of a `moov` box (header included). As a player shows them: composition times, shifted so
 * the edit list's media start is at its presentation start.
 */
export function frameTimesFromMoov(moovBytes: Uint8Array): number[] {
  const view = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);
  const head = readBoxHeader(view, 0, moovBytes.byteLength);
  if (head.type !== 'moov') throw new Error('Not a moov box');
  const moov: Box = { type: 'moov', start: head.headerSize, end: head.size };

  const mvhd = need(child(view, moov, 'mvhd'), 'mvhd');
  const movieTimescale = view.getUint32(mvhd.start + (view.getUint8(mvhd.start) === 1 ? 20 : 12));

  for (const trak of children(view, moov).filter((b) => b.type === 'trak')) {
    const mdia = need(child(view, trak, 'mdia'), 'mdia');
    const hdlr = need(child(view, mdia, 'hdlr'), 'hdlr');
    if (readType(view, hdlr.start + 8) !== 'vide') continue;

    const mdhd = need(child(view, mdia, 'mdhd'), 'mdhd');
    const timescale = view.getUint32(mdhd.start + (view.getUint8(mdhd.start) === 1 ? 20 : 12));
    const stbl = need(child(view, need(child(view, mdia, 'minf'), 'minf'), 'stbl'), 'stbl');

    // Decode times from stts.
    const stts = need(child(view, stbl, 'stts'), 'stts');
    const decodeTimes: number[] = [];
    let dts = 0;
    for (let i = 0, n = view.getUint32(stts.start + 4); i < n; i++) {
      const count = view.getUint32(stts.start + 8 + i * 8);
      const delta = view.getUint32(stts.start + 12 + i * 8);
      for (let k = 0; k < count; k++) {
        decodeTimes.push(dts);
        dts += delta;
      }
    }

    // Composition offsets from ctts (read as signed: common in version 0 files too).
    const ctts = child(view, stbl, 'ctts');
    const offsets = new Array<number>(decodeTimes.length).fill(0);
    if (ctts !== undefined) {
      let s = 0;
      for (let i = 0, n = view.getUint32(ctts.start + 4); i < n; i++) {
        const count = view.getUint32(ctts.start + 8 + i * 8);
        const offset = view.getInt32(ctts.start + 12 + i * 8);
        for (let k = 0; k < count && s < offsets.length; k++) offsets[s++] = offset;
      }
    }

    // Edit list: leading empty edits delay the start; the first real edit's media_time is
    // the media time shown at that point.
    let startDelaySec = 0;
    let mediaStart = 0;
    let editEndSec = Infinity;
    const elst = child(view, child(view, trak, 'edts') ?? { type: '', start: 0, end: 0 }, 'elst');
    if (elst !== undefined) {
      const v1 = view.getUint8(elst.start) === 1;
      const entrySize = v1 ? 20 : 12;
      for (let i = 0, n = view.getUint32(elst.start + 4); i < n; i++) {
        const at = elst.start + 8 + i * entrySize;
        const duration = v1 ? Number(view.getBigUint64(at)) : view.getUint32(at);
        const mediaTime = v1 ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
        if (mediaTime === -1) {
          startDelaySec += duration / movieTimescale;
          continue;
        }
        mediaStart = mediaTime;
        // Duration 0 means "to the end"; otherwise frames after the edit aren't shown.
        if (duration > 0) editEndSec = startDelaySec + duration / movieTimescale;
        break;
      }
    }

    const times = decodeTimes.map(
      (d, i) => (d + (offsets[i] ?? 0) - mediaStart) / timescale + startDelaySec,
    );
    times.sort((a, b) => a - b);
    // Frames before the edit's start (e.g. B-frame lead-in) or after its end aren't shown.
    return times.filter((t) => t >= -1e-9 && t < editEndSec - 1e-9).map((t) => Math.max(0, t));
  }
  throw new Error('MP4 has no video track');
}

/** Reads `length` bytes at `offset` of the file (e.g. an HTTP Range request). */
export type RangeReader = (offset: number, length: number) => Promise<Uint8Array>;

/** Finds the top-level moov box and returns its bytes, reading only box headers and moov. */
export async function readMoov(read: RangeReader, fileSize: number): Promise<Uint8Array> {
  let at = 0;
  while (at + 8 <= fileSize) {
    const header = await read(at, 16);
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    let size = view.getUint32(0);
    const type = readType(view, 4);
    if (size === 1) size = Number(view.getBigUint64(8));
    else if (size === 0) size = fileSize - at;
    if (size < 8) throw new Error(`Malformed MP4 box '${type}'`);
    if (type === 'moov') return read(at, size);
    at += size;
  }
  throw new Error('MP4 has no moov box');
}

/**
 * Index of the frame shown at tSec: the last frame starting at or before it. `slackSec`
 * absorbs rounding (reported times are whole microseconds); keep it far below a frame.
 */
export function frameIndexAt(times: readonly number[], tSec: number, slackSec = 1e-6): number {
  let lo = 0;
  let hi = times.length - 1;
  if (hi < 0) return -1;
  if (tSec < (times[0] ?? 0)) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((times[mid] ?? Infinity) <= tSec + slackSec) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A seek time safely inside frame i: the middle of its display interval. */
export function seekTimeFor(times: readonly number[], i: number, clipDurationSec: number): number {
  const t = times[i] ?? 0;
  const next = times[i + 1] ?? Math.max(t + 0.001, clipDurationSec);
  return (t + next) / 2;
}
