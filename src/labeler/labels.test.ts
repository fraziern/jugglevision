import { describe, expect, it } from 'vitest';
import {
  clipOptionText,
  emptyLabels,
  findFrame,
  frameKey,
  modelBallIds,
  parseLabels,
  previousFrames,
  removeFrame,
  totalText,
  upsertFrame,
} from './labels';

const box = { ball: 'red' as const, x1: 1, y1: 2, x2: 11, y2: 12 };

describe('labels', () => {
  it('frameKey is whole microseconds, zero-padded, so keys sort like times', () => {
    expect(frameKey(1.2345678)).toBe('0001234568');
    expect(frameKey(0)).toBe('0000000000');
    expect(frameKey(0.0170001) < frameKey(0.034)).toBe(true);
  });

  it('upsert keeps frames sorted and replaces the same frame', () => {
    let l = emptyLabels('a.mp4', 1920, 1080);
    l = upsertFrame(l, { tSec: 2, boxes: [box] });
    l = upsertFrame(l, { tSec: 1, boxes: [] });
    l = upsertFrame(l, { tSec: 2.0000001, boxes: [box, box] }); // same microsecond
    expect(l.frames.map((f) => f.tSec)).toEqual([1, 2.0000001]);
    expect(findFrame(l, 2)?.boxes).toHaveLength(2);
    expect(findFrame(l, 3)).toBeUndefined();
  });

  it('upsert copies boxes, so later edits to the working copy do not leak in', () => {
    const boxes = [{ ...box }];
    const l = upsertFrame(emptyLabels('a.mp4', 10, 10), { tSec: 1, boxes });
    boxes[0] = { ...box, x1: 5 };
    expect(l.frames[0]?.boxes[0]?.x1).toBe(1);
  });

  it('remove and previousFrames', () => {
    let l = emptyLabels('a.mp4', 1920, 1080);
    for (const t of [1, 2, 3]) l = upsertFrame(l, { tSec: t, boxes: [] });
    expect(previousFrames(l, 2.5).map((f) => f.tSec)).toEqual([2, 1]);
    expect(previousFrames(l, 1)).toEqual([]);
    l = removeFrame(l, 2);
    expect(previousFrames(l, 3.5).map((f) => f.tSec)).toEqual([3, 1]);
  });

  it('parseLabels round-trips and rejects bad files', () => {
    const l = upsertFrame(emptyLabels('a.mp4', 1920, 1080), { tSec: 1, boxes: [box] });
    expect(parseLabels(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(() => parseLabels({ ...l, version: 2 })).toThrow(/version/);
    expect(() =>
      parseLabels({ ...l, frames: [{ tSec: 1, boxes: [{ ...box, ball: 'pink' }] }] }),
    ).toThrow(/ball/);
    expect(() =>
      parseLabels({ ...l, frames: [{ tSec: 1, boxes: [{ ...box, x1: 'a' }] }] }),
    ).toThrow(/coordinates/);
  });
});

describe('frame counts', () => {
  const counts = new Map<string, number | null>([
    ['a.mp4', 12],
    ['b.mp4', 0],
    ['c.mp4', null],
    ['d.mp4', 30],
  ]);

  it('clipOptionText shows a count, "?" when unreadable, nothing when none', () => {
    expect(clipOptionText('a.mp4', counts)).toBe('a.mp4 (12)');
    expect(clipOptionText('b.mp4', counts)).toBe('b.mp4');
    expect(clipOptionText('c.mp4', counts)).toBe('c.mp4 (?)');
    expect(clipOptionText('x.mp4', counts)).toBe('x.mp4');
  });

  it('totalText sums readable clips and notes unreadable ones', () => {
    expect(totalText(counts, 300)).toBe('All clips: 42 / 300 frames (1 clip unreadable)');
    expect(totalText(new Map(), 300)).toBe('All clips: 0 / 300 frames');
  });
});

describe('modelBallIds', () => {
  it('maps class names to balls; other names are unknown', () => {
    expect(modelBallIds({ names: ['red', 'green', 'blue', 'unknown'] })).toEqual([
      'red',
      'green',
      'blue',
      'unknown',
    ]);
    expect(modelBallIds({ names: ['ball'] })).toEqual(['unknown']);
    expect(modelBallIds({ names: ['red', 'ball'] })).toEqual(['red', 'unknown']);
  });

  it('rejects anything else', () => {
    for (const bad of [null, 'red', {}, { names: [] }, { names: 'red' }, { names: ['red', 3] }]) {
      expect(modelBallIds(bad)).toBeNull();
    }
  });
});
