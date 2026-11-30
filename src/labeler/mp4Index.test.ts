import { describe, expect, it } from 'vitest';
import { frameIndexAt, frameTimesFromMoov, readMoov, seekTimeFor } from './mp4Index';

// --- a tiny MP4 box writer ---------------------------------------------------------------

function u32(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}
const i32 = (n: number): number[] => u32(n >>> 0);
const fourcc = (t: string): number[] => Array.from({ length: t.length }, (_, i) => t.charCodeAt(i));

function box(type: string, ...payload: number[][]): number[] {
  const body = payload.flat();
  return [...u32(8 + body.length), ...fourcc(type), ...body];
}

/** mvhd/mdhd version 0: version+flags, ctime, mtime, timescale, duration. */
const header = (type: string, timescale: number): number[] =>
  box(type, u32(0), u32(0), u32(0), u32(timescale), u32(0));

const hdlr = (handler: string): number[] => box('hdlr', u32(0), u32(0), fourcc(handler));

function trak(opts: {
  handler: string;
  timescale: number;
  stts: [number, number][];
  ctts?: [number, number][];
  elst?: [number, number][];
}): number[] {
  const stts = box(
    'stts',
    u32(0),
    u32(opts.stts.length),
    ...opts.stts.map(([c, d]) => [...u32(c), ...u32(d)]),
  );
  const ctts =
    opts.ctts === undefined
      ? []
      : box(
          'ctts',
          u32(0),
          u32(opts.ctts.length),
          ...opts.ctts.map(([c, o]) => [...u32(c), ...i32(o)]),
        );
  const edts =
    opts.elst === undefined
      ? []
      : box(
          'edts',
          box(
            'elst',
            u32(0),
            u32(opts.elst.length),
            ...opts.elst.map(([dur, mediaTime]) => [
              ...u32(dur),
              ...i32(mediaTime),
              ...u32(0x10000),
            ]),
          ),
        );
  return box(
    'trak',
    edts,
    box(
      'mdia',
      header('mdhd', opts.timescale),
      hdlr(opts.handler),
      box('minf', box('stbl', stts, ctts)),
    ),
  );
}

const moov = (...traks: number[][]): Uint8Array =>
  new Uint8Array(box('moov', header('mvhd', 1000), ...traks));

// --- tests --------------------------------------------------------------------------------

describe('frameTimesFromMoov', () => {
  it('reads variable frame durations of the video track, skipping other tracks', () => {
    const times = frameTimesFromMoov(
      moov(
        trak({ handler: 'soun', timescale: 48000, stts: [[10, 1024]] }),
        trak({
          handler: 'vide',
          timescale: 90000,
          stts: [
            [2, 1500],
            [1, 4500],
            [2, 1520],
          ],
        }),
      ),
    );
    expect(times).toEqual([0, 1500, 3000, 7500, 9020].map((t) => t / 90000));
  });

  it('applies B-frame composition offsets and the edit list start, in display order', () => {
    // Decode order I P B B with ctts; the edit list starts the media at 1000 (one frame in).
    const times = frameTimesFromMoov(
      moov(
        trak({
          handler: 'vide',
          timescale: 1000,
          stts: [[4, 100]],
          ctts: [
            [1, 100],
            [1, 400],
            [1, 100],
            [1, 100],
          ],
          elst: [[500, 100]],
        }),
      ),
    );
    // dts 0,100,200,300 + ctts -> 100,500,300,400; minus media start 100 -> 0,400,200,300.
    expect(times).toEqual([0, 0.2, 0.3, 0.4]);
  });

  it('a leading empty edit delays the start (movie timescale)', () => {
    const times = frameTimesFromMoov(
      moov(
        trak({
          handler: 'vide',
          timescale: 600,
          stts: [[2, 10]],
          elst: [
            [50, -1],
            [1000, 0],
          ],
        }),
      ),
    );
    expect(times[0]).toBeCloseTo(0.05);
    expect(times[1]).toBeCloseTo(0.05 + 10 / 600);
  });

  it('drops frames after the edit ends; negative composition offsets work', () => {
    const times = frameTimesFromMoov(
      moov(
        trak({
          handler: 'vide',
          timescale: 1000,
          stts: [[4, 100]],
          ctts: [
            [1, 0],
            [1, 200],
            [1, -100],
            [1, -100],
          ],
          elst: [[300, 0]], // movie timescale 1000: shows 0.3 s
        }),
      ),
    );
    // pts 0, 300, 100, 200 -> sorted 0, 100, 200, 300; the edit ends at 0.3 s.
    expect(times).toEqual([0, 0.1, 0.2]);
  });

  it('rejects files without a video track or a moov', () => {
    expect(() =>
      frameTimesFromMoov(moov(trak({ handler: 'soun', timescale: 1, stts: [] }))),
    ).toThrow(/no video track/);
    expect(() => frameTimesFromMoov(new Uint8Array(box('free', u32(0))))).toThrow(/moov/);
  });
});

describe('readMoov', () => {
  it('skips other top-level boxes, including 64-bit sized ones, and returns moov', async () => {
    const m = moov(trak({ handler: 'vide', timescale: 1000, stts: [[3, 20]] }));
    const big = [...u32(1), ...fourcc('mdat'), ...u32(0), ...u32(24), ...u32(7), ...u32(7)];
    const file = new Uint8Array([...box('ftyp', fourcc('isom')), ...big, ...m]);
    const reads: [number, number][] = [];
    const read = (offset: number, length: number): Promise<Uint8Array> => {
      reads.push([offset, length]);
      return Promise.resolve(file.slice(offset, offset + length));
    };
    const found = await readMoov(read, file.length);
    expect(Array.from(found)).toEqual(Array.from(m));
    expect(frameTimesFromMoov(found)).toEqual([0, 0.02, 0.04]);
    expect(reads.every(([, len]) => len <= 16 || len === m.length)).toBe(true); // headers only
  });
});

describe('frame lookup', () => {
  const times = [0, 0.0168, 0.0337, 0.0837, 0.1006];

  it('frameIndexAt finds the frame displayed at a time', () => {
    expect(frameIndexAt(times, 0)).toBe(0);
    expect(frameIndexAt(times, 0.0336)).toBe(1);
    expect(frameIndexAt(times, 0.0337)).toBe(2);
    expect(frameIndexAt(times, 0.08)).toBe(2); // held frame
    expect(frameIndexAt(times, 5)).toBe(4);
    expect(frameIndexAt(times, -1)).toBe(0);
    expect(frameIndexAt([], 1)).toBe(-1);
  });

  it('frameIndexAt absorbs microsecond rounding with a slack', () => {
    expect(frameIndexAt(times, 0.0337 - 2e-6)).toBe(1);
    expect(frameIndexAt(times, 0.0337 - 2e-6, 0.0005)).toBe(2);
  });

  it('seekTimeFor lands inside the frame, also the last one', () => {
    for (let i = 0; i < times.length; i++) {
      expect(frameIndexAt(times, seekTimeFor(times, i, 0.12))).toBe(i);
    }
  });
});
