import { describe, expect, it } from 'vitest';
import { Countdown } from './practice';
import { defaultDrillSec, drillLabel, drillLengthsSec, formatClock, parseDrillSec } from './drill';

describe('drill lengths', () => {
  it('keeps a length on offer and takes anything else as the default', () => {
    for (const s of drillLengthsSec) expect(parseDrillSec(s)).toBe(s);
    for (const bad of [45, -1, NaN, '60', null, undefined]) {
      expect(parseDrillSec(bad)).toBe(defaultDrillSec);
    }
  });

  it('default is 60 s', () => {
    expect(defaultDrillSec).toBe(60);
    expect(drillLabel(60)).toBe('1 min');
    expect(drillLabel(30)).toBe('30 s');
    expect(drillLabel(0)).toBe('Untimed');
  });
});

describe('formatClock', () => {
  it('writes m:ss, rounding a part second up as a countdown does', () => {
    expect(formatClock(60)).toBe('1:00');
    expect(formatClock(59.2)).toBe('1:00');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(9)).toBe('0:09');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-3)).toBe('0:00');
    expect(formatClock(NaN)).toBe('0:00');
  });
});

describe('a round on the countdown clock', () => {
  it('stands still when extended, and ignores a stopped clock', () => {
    const clock = new Countdown();
    clock.extend(5000); // not running: nothing happens
    expect(clock.running).toBe(false);
    clock.start(0, 10);
    clock.extend(4000);
    expect(clock.tick(13_999)?.finished).toBe(false);
    expect(clock.tick(14_000)?.finished).toBe(true);
  });

  it('counts a 60 s round down and finishes once', () => {
    const clock = new Countdown();
    clock.start(1000, 60);
    expect(clock.tick(1000)?.secondsLeft).toBe(60);
    expect(clock.tick(31_500)?.secondsLeft).toBe(30);
    expect(clock.tick(60_999)?.secondsLeft).toBe(1);
    expect(clock.tick(61_000)?.finished).toBe(true);
    expect(clock.running).toBe(false);
    expect(clock.tick(62_000)).toBeNull();
  });
});
