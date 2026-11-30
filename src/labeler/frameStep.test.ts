import { describe, expect, it } from 'vitest';
import { FrameDurEstimator, justBeforeSec, stepTargets } from './frameStep';

/** A clip as a list of frame presentation times; a seek shows the frame containing t. */
function frameAt(times: readonly number[], t: number): number {
  let shown = times[0] ?? 0;
  for (const ft of times) if (ft <= t) shown = ft;
  return shown;
}

/** Steps like the labeller: tries targets until the shown frame changes. */
function stepIn(times: readonly number[], from: number, frames: number, durSec: number): number {
  const last = times[times.length - 1] ?? 0;
  for (const target of stepTargets(from, frames, durSec, last + 0.02)) {
    const shown = frameAt(times, target);
    if (shown !== from) return shown;
  }
  return from;
}

// Variable frame rate with a held frame (50 ms) and a short one, like the phone clips.
const vfr = [0, 0.0168, 0.0337, 0.0837, 0.1006, 0.1171, 0.1341, 0.151];

describe('stepTargets', () => {
  it('one frame forward visits every frame, including after a held frame', () => {
    // Estimates from 0.5× to 1.55× the typical 16.8 ms frame.
    for (const dur of [0.0085, 1 / 60, 0.0165, 0.02, 0.026]) {
      const visited = [0];
      let t = 0;
      for (let i = 1; i < vfr.length; i++) {
        t = stepIn(vfr, t, 1, dur);
        visited.push(t);
      }
      expect(visited, `dur ${String(dur)}`).toEqual(vfr);
    }
  });

  it('one frame back is exact whatever the estimate', () => {
    for (const dur of [0.005, 1 / 60, 0.05]) {
      for (let i = vfr.length - 1; i > 0; i--) {
        expect(stepIn(vfr, vfr[i] ?? 0, -1, dur)).toBe(vfr[i - 1]);
      }
    }
  });

  it('stops at the clip ends', () => {
    expect(stepTargets(0, -1, 1 / 60, 1)).toEqual([]);
    const last = vfr[vfr.length - 1] ?? 0;
    expect(stepIn(vfr, last, 1, 1 / 60)).toBe(last);
    expect(stepTargets(0.99, 5, 1 / 60, 1)).toEqual([0.999]);
  });

  it('a one-frame back target sits just before the current frame', () => {
    expect(stepTargets(0.5, -1, 1 / 60, 10)).toEqual([0.5 - justBeforeSec]);
  });
});

describe('FrameDurEstimator', () => {
  it('takes the minimum of recent samples and ignores implausible ones', () => {
    const e = new FrameDurEstimator(1 / 60, 3);
    expect(e.durSec).toBeCloseTo(1 / 60);
    e.add(0.05); // held frame
    e.add(0.0168);
    e.add(0.001); // implausible
    e.add(0.2); // implausible
    expect(e.durSec).toBe(0.0168);
    e.add(0.03);
    e.add(0.03);
    e.add(0.03); // window of 3 forgets 0.0168
    expect(e.durSec).toBe(0.03);
    e.reset();
    expect(e.durSec).toBeCloseTo(1 / 60);
  });
});
