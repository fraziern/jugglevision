import { describe, expect, it } from 'vitest';
import { IdleReveal } from './idleReveal';

describe('IdleReveal', () => {
  it('is hidden until the mouse moves, then hides after the delay', () => {
    const r = new IdleReveal(2500);
    expect(r.visible(0)).toBe(false);
    r.poke(1000);
    expect(r.visible(1000)).toBe(true);
    expect(r.visible(3499)).toBe(true);
    expect(r.visible(3500)).toBe(false);
  });

  it('a new movement restarts the delay', () => {
    const r = new IdleReveal(2500);
    r.poke(0);
    r.poke(2000);
    expect(r.visible(4000)).toBe(true);
    expect(r.visible(4500)).toBe(false);
  });

  it('stays while held, and the delay starts when the last hold ends', () => {
    const r = new IdleReveal(2500);
    r.poke(0);
    r.hold();
    r.hold(); // pointer over it and a menu open
    expect(r.visible(60_000)).toBe(true);
    r.release(60_000);
    expect(r.visible(70_000)).toBe(true); // one hold left
    r.release(70_000);
    expect(r.visible(71_000)).toBe(true);
    expect(r.visible(72_500)).toBe(false);
  });

  it('an extra release does not go below zero', () => {
    const r = new IdleReveal(1000);
    r.release(0);
    r.hold();
    expect(r.visible(5000)).toBe(true);
  });
});
