import { describe, expect, it } from 'vitest';
import {
  ApexMarks,
  Countdown,
  clampFadeSec,
  defaultFadeSec,
  maxFadeSec,
  minFadeSec,
  autoBox,
  suggestSetup,
} from './practice';
import { centerXPx } from './patternBox';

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

describe('suggestSetup', () => {
  const ring = (cxPx: number, dxPx: number, yPx: number): { xPx: number; yPx: number }[] => [
    { xPx: cxPx - dxPx, yPx },
    { xPx: cxPx + dxPx, yPx },
    { xPx: cxPx - dxPx + 2, yPx: yPx + 2 },
    { xPx: cxPx + dxPx - 2, yPx: yPx - 2 },
  ];

  it('keeps a centered box and puts the target at the median distance and height', () => {
    const got = suggestSetup(box, ring(300, 100, 100));
    expect(got?.boxMoved).toBe(false);
    expect(got?.box).toEqual(box);
    expect(got?.target.xFrac).toBeCloseTo(0.5, 1);
    expect(got?.target.yFrac).toBeCloseTo(0.125, 1);
  });

  it('moves a box that is off to the side so its center line is the middle of the throws', () => {
    // Throws centered at x = 200, 100 px each way, but the box center line is at x = 300.
    const got = suggestSetup(box, ring(200, 100, 100));
    expect(got?.boxMoved).toBe(true);
    expect(got?.box).toEqual({ x1: 0, y1: 50, x2: 400, y2: 450 });
    expect(centerXPx(got?.box ?? box)).toBeCloseTo(200, 0);
    expect(got?.target.xFrac).toBeCloseTo(0.5, 1); // 100 px of a 200 px half width
  });

  it('the two targets then sit on the two clusters, not one between them', () => {
    const marks = ring(200, 100, 100);
    const got = suggestSetup(box, marks);
    const cx = centerXPx(got?.box ?? box);
    const dx = (got?.target.xFrac ?? 0) * 200;
    expect(Math.abs(cx - dx - 100)).toBeLessThan(3);
    expect(Math.abs(cx + dx - 300)).toBeLessThan(3);
  });

  it('handles uneven numbers of left and right throws', () => {
    const marks = [
      ...Array.from({ length: 7 }, () => ({ xPx: 150, yPx: 100 })),
      ...Array.from({ length: 3 }, () => ({ xPx: 350, yPx: 100 })),
    ];
    const got = suggestSetup(box, marks);
    expect(centerXPx(got?.box ?? box)).toBeCloseTo(250, 0);
  });

  it('takes a median so a stray throw does not move it', () => {
    const marks = [...ring(300, 100, 100), { xPx: 100, yPx: 400 }];
    const got = suggestSetup(box, marks);
    expect(got?.target.xFrac).toBeCloseTo(0.5, 1);
    expect(got?.target.yFrac).toBeCloseTo(0.125, 1);
  });

  it('does not move the box for one column of throws', () => {
    const marks = Array.from({ length: 6 }, (_, i) => ({ xPx: 420 + i, yPx: 100 }));
    const got = suggestSetup(box, marks);
    expect(got?.boxMoved).toBe(false);
    expect(got?.target.xFrac).toBeCloseTo(0.6, 1);
  });

  it('is null with too few marks or a box without size', () => {
    expect(suggestSetup(box, [{ xPx: 400, yPx: 100 }])).toBeNull();
    const many = Array.from({ length: 5 }, () => ({ xPx: 400, yPx: 100 }));
    expect(suggestSetup({ x1: 5, y1: 5, x2: 5, y2: 50 }, many)).toBeNull();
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

describe('autoBox', () => {
  const frame = { widthPx: 640, heightPx: 480 };
  const throws = [
    { xPx: 200, yPx: 100 },
    { xPx: 400, yPx: 100 },
    { xPx: 205, yPx: 104 },
    { xPx: 395, yPx: 96 },
    { xPx: 198, yPx: 102 },
    { xPx: 402, yPx: 98 },
  ];

  it('is null with too few throws, no spread or no frame', () => {
    expect(autoBox(throws.slice(0, 3), frame)).toBeNull();
    expect(
      autoBox(
        Array.from({ length: 6 }, () => ({ xPx: 300, yPx: 100 })),
        frame,
      ),
    ).toBeNull();
    expect(autoBox(throws, { widthPx: 0, heightPx: 0 })).toBeNull();
  });

  it('is centered on the middle of the throws, wider than they are, median apex near the top', () => {
    const box = autoBox(throws, frame);
    expect(box).not.toBeNull();
    if (box === null) return;
    expect(Math.abs(centerXPx(box) - 300)).toBeLessThan(3);
    expect(box.x2 - box.x1).toBeGreaterThan(200); // 1.5 times the ~200 px spread
    expect(box.y2 - box.y1).toBeGreaterThan(0);
    const heightPx = box.y2 - box.y1;
    expect((100 - box.y1) / heightPx).toBeCloseTo(0.1, 1);
  });

  it('stays inside the frame and keeps the throws centered when it would stick out', () => {
    const edge = throws.map((t) => ({ xPx: t.xPx - 150, yPx: t.yPx - 90 })); // near the top left
    const box = autoBox(edge, frame);
    expect(box).not.toBeNull();
    if (box === null) return;
    expect(box.x1).toBeGreaterThanOrEqual(0);
    expect(box.y1).toBeGreaterThanOrEqual(0);
    expect(box.x2).toBeLessThanOrEqual(frame.widthPx);
    expect(box.y2).toBeLessThanOrEqual(frame.heightPx);
    expect(Math.abs(centerXPx(box) - 150)).toBeLessThan(3);
  });

  it('feeds suggestSetup with a target at the throws', () => {
    const box = autoBox(throws, frame);
    expect(box).not.toBeNull();
    if (box === null) return;
    const got = suggestSetup(box, throws);
    expect(got?.target.xFrac).toBeGreaterThan(0);
    expect(got?.target.yFrac).toBeCloseTo(0.1, 1);
  });
});
