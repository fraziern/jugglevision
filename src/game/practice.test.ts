import { describe, expect, it } from 'vitest';
import {
  ApexMarks,
  Countdown,
  clampFadeSec,
  defaultFadeSec,
  maxFadeSec,
  minFadeSec,
  suggestTarget,
} from './practice';

const box = { x1: 100, y1: 50, x2: 500, y2: 450 }; // 400 x 400, center line x = 300

describe('ApexMarks', () => {
  it('fades linearly and hides marks older than the fade', () => {
    const marks = new ApexMarks();
    marks.add({ xPx: 1, yPx: 2, tSec: 10 });
    expect(marks.active(10, 30)[0]?.alpha).toBe(1);
    expect(marks.active(25, 30)[0]?.alpha).toBeCloseTo(0.5);
    expect(marks.active(40, 30)).toEqual([]);
  });

  it('a longer fade brings back a mark a shorter one hid', () => {
    const marks = new ApexMarks();
    marks.add({ xPx: 1, yPx: 2, tSec: 0 });
    expect(marks.active(40, 30)).toEqual([]);
    expect(marks.active(40, 60)).toHaveLength(1);
  });

  it('forgets marks older than the longest fade when a new one is added', () => {
    const marks = new ApexMarks();
    marks.add({ xPx: 1, yPx: 2, tSec: 0 });
    marks.add({ xPx: 3, yPx: 4, tSec: 200 });
    expect(marks.count).toBe(1);
  });

  it('a mark from the future (a seek back) is full strength, not negative', () => {
    const marks = new ApexMarks();
    marks.add({ xPx: 1, yPx: 2, tSec: 50 });
    expect(marks.active(40, 30)[0]?.alpha).toBe(1);
  });

  it('keeps a bounded number and clears', () => {
    const marks = new ApexMarks();
    for (let i = 0; i < 1000; i++) marks.add({ xPx: i, yPx: 0, tSec: 0 });
    expect(marks.count).toBe(600);
    marks.clear();
    expect(marks.count).toBe(0);
  });

  it('clamps the fade to the slider range and defaults a bad value', () => {
    expect(clampFadeSec(1)).toBe(minFadeSec);
    expect(clampFadeSec(1e6)).toBe(maxFadeSec);
    expect(clampFadeSec(Number.NaN)).toBe(defaultFadeSec);
    expect(defaultFadeSec).toBe(30);
  });
});

describe('suggestTarget', () => {
  it('uses the distance from the center line, so marks on both sides count together', () => {
    const marks = [
      { xPx: 300 + 100, yPx: 100 },
      { xPx: 300 - 100, yPx: 100 },
      { xPx: 300 + 100, yPx: 100 },
      { xPx: 300 - 100, yPx: 100 },
    ];
    expect(suggestTarget(box, marks)).toEqual({ xFrac: 0.5, yFrac: 0.125 });
  });

  it('takes the median, so a stray throw does not move it', () => {
    const marks = [
      { xPx: 400, yPx: 100 },
      { xPx: 402, yPx: 102 },
      { xPx: 398, yPx: 98 },
      { xPx: 401, yPx: 101 },
      { xPx: 100, yPx: 400 }, // a wild one
    ];
    const t = suggestTarget(box, marks);
    expect(t?.xFrac).toBeCloseTo(0.5, 1);
    expect(t?.yFrac).toBeCloseTo(0.125, 1);
  });

  it('is null with too few marks or a box without size', () => {
    expect(suggestTarget(box, [{ xPx: 400, yPx: 100 }])).toBeNull();
    const many = Array.from({ length: 5 }, () => ({ xPx: 400, yPx: 100 }));
    expect(suggestTarget({ x1: 5, y1: 5, x2: 5, y2: 50 }, many)).toBeNull();
  });
});

describe('Countdown', () => {
  it('counts 5 4 3 2 1 and then finishes once', () => {
    const c = new Countdown();
    expect(c.tick(0)).toBeNull();
    c.start(1000, 5);
    expect(c.running).toBe(true);
    expect(c.tick(1000)).toEqual({ secondsLeft: 5, changed: true, finished: false });
    expect(c.tick(1500)).toEqual({ secondsLeft: 5, changed: false, finished: false });
    expect(c.tick(2100)).toEqual({ secondsLeft: 4, changed: true, finished: false });
    expect(c.tick(5900)).toEqual({ secondsLeft: 1, changed: true, finished: false });
    expect(c.tick(6000)).toEqual({ secondsLeft: 0, changed: true, finished: true });
    expect(c.running).toBe(false);
    expect(c.tick(6100)).toBeNull();
  });

  it('can be cancelled', () => {
    const c = new Countdown();
    c.start(0, 3);
    c.cancel();
    expect(c.running).toBe(false);
    expect(c.tick(10)).toBeNull();
  });
});
