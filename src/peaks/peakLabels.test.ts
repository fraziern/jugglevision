import { describe, expect, it } from 'vitest';
import {
  addPeak,
  duplicateRadiusPx,
  emptyPeaks,
  neighborPeak,
  parsePeaks,
  peaksNear,
  peaksSummary,
  hasPeak,
  pickPeak,
  pruneAdded,
  removePeak,
} from './peakLabels';

const data = emptyPeaks('a.mp4', 1280, 720);
const p = (tSec: number, xPx = 100, yPx = 50): { tSec: number; xPx: number; yPx: number } => ({
  tSec,
  xPx,
  yPx,
});

describe('addPeak / removePeak', () => {
  it('keeps labels sorted by time and does not change its argument', () => {
    const a = addPeak(addPeak(data, p(2)), p(1));
    expect(a.peaks.map((x) => x.tSec)).toEqual([1, 2]);
    expect(data.peaks).toHaveLength(0);
  });

  it('a second click close to a label on the same frame replaces it (a correction)', () => {
    const a = addPeak(addPeak(data, p(1, 100, 50)), p(1, 105, 52));
    expect(a.peaks).toEqual([p(1, 105, 52)]);
  });

  it('keeps two apexes on one frame when they are different balls', () => {
    const a = addPeak(addPeak(data, p(1, 100, 50)), p(1, 100 + duplicateRadiusPx, 50));
    expect(a.peaks).toHaveLength(2);
  });

  it('keeps labels on other frames even at the same place', () => {
    expect(addPeak(addPeak(data, p(1)), p(1.0167)).peaks).toHaveLength(2);
  });

  it('removes exactly one label, and ignores one that is not there', () => {
    const a = addPeak(addPeak(data, p(1)), p(2));
    expect(removePeak(a, p(1)).peaks).toEqual([p(2)]);
    expect(removePeak(a, p(3))).toBe(a);
  });
});

describe('pruneAdded', () => {
  it('drops labels no longer in the data (replaced by a correction, or deleted)', () => {
    const first = p(1, 100, 50);
    const second = p(1, 105, 52); // replaces the first: same frame, within the duplicate radius
    const other = p(2);
    const d = addPeak(addPeak(addPeak(data, first), other), second);
    expect(hasPeak(d, first)).toBe(false);
    expect(hasPeak(d, second)).toBe(true);
    expect(pruneAdded([first, other, second], d)).toEqual([other, second]);
  });

  it('also drops both labels a click replaced when two were within the radius', () => {
    const a = p(1, 100, 50);
    const b = p(1, 100 + duplicateRadiusPx, 50); // kept beside a: exactly the radius apart
    const c = p(1, 100 + duplicateRadiusPx / 2, 50); // within the radius of both
    const d = addPeak(addPeak(addPeak(data, a), b), c);
    expect(d.peaks).toEqual([c]);
    expect(pruneAdded([a, b, c], d)).toEqual([c]);
  });
});

describe('pickPeak', () => {
  const a = addPeak(addPeak(addPeak(data, p(1, 100, 50)), p(1, 300, 60)), p(2, 100, 50));

  it('picks the nearest label on that frame within reach', () => {
    expect(pickPeak(a, 1, 290, 70)).toEqual(p(1, 300, 60));
    expect(pickPeak(a, 1, 110, 50)).toEqual(p(1, 100, 50));
  });

  it('ignores other frames and labels out of reach', () => {
    expect(pickPeak(a, 3, 100, 50)).toBeNull();
    expect(pickPeak(a, 1, 200, 400)).toBeNull();
  });
});

describe('peaksNear / neighborPeak', () => {
  const a = [1, 2, 4].reduce((d, t) => addPeak(d, p(t)), data);

  it('peaksNear takes labels within the window on both sides', () => {
    expect(peaksNear(a, 2.5, 0.6).map((x) => x.tSec)).toEqual([2]);
    expect(peaksNear(a, 3, 1).map((x) => x.tSec)).toEqual([2, 4]);
  });

  it('neighborPeak finds the next and previous label, strictly', () => {
    expect(neighborPeak(a, 2, 1)?.tSec).toBe(4);
    expect(neighborPeak(a, 2, -1)?.tSec).toBe(1);
    expect(neighborPeak(a, 4, 1)).toBeNull();
    expect(neighborPeak(a, 1, -1)).toBeNull();
    expect(neighborPeak(a, 2.5, -1)?.tSec).toBe(2);
  });
});

describe('parsePeaks', () => {
  it('round-trips and sorts', () => {
    const a = addPeak(addPeak(data, p(2)), p(1));
    const text = JSON.stringify({ ...a, peaks: [...a.peaks].reverse() });
    expect(parsePeaks(JSON.parse(text))).toEqual(a);
  });

  it('rejects bad files with a reason', () => {
    expect(() => parsePeaks(null)).toThrow(/not an object/);
    expect(() => parsePeaks({ ...data, version: 2 })).toThrow(/version/);
    expect(() => parsePeaks({ ...data, clip: 3 })).toThrow(/clip/);
    expect(() => parsePeaks({ ...data, videoWidthPx: 'x' })).toThrow(/size/);
    expect(() => parsePeaks({ ...data, peaks: 'no' })).toThrow(/peaks/);
    expect(() => parsePeaks({ ...data, peaks: [{ tSec: 1, xPx: Number.NaN, yPx: 1 }] })).toThrow(
      /peak fields/,
    );
  });
});

describe('peaksSummary', () => {
  it('says how many and over what span', () => {
    expect(peaksSummary(data)).toBe('no peaks yet');
    expect(peaksSummary(addPeak(data, p(3.04)))).toBe('1 peak, 3.0 s – 3.0 s');
    expect(peaksSummary([3, 44.2].reduce((d, t) => addPeak(d, p(t)), data))).toBe(
      '2 peaks, 3.0 s – 44.2 s',
    );
  });
});
