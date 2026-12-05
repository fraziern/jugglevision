import { describe, expect, it } from 'vitest';
import type { HitResult } from './hits';
import { RoundTimeline, roundThrow } from './roundLog';

describe('RoundTimeline', () => {
  it('adds up frame gaps and starts a new segment, adding no time, across a loop', () => {
    const line = new RoundTimeline();
    line.advance(10, false);
    line.advance(10.5, false);
    line.advance(11, false);
    line.advance(0, true); // the clip looped
    line.advance(0.25, false);
    expect(line.elapsedSec).toBeCloseTo(1.25);
    expect(line.segment).toBe(1);
    expect(line.timeOf(0.15)).toBeCloseTo(1.15);
  });

  it('starts at zero on the first frame after a reset, and never goes negative', () => {
    const line = new RoundTimeline();
    line.advance(5, false);
    line.advance(6, false);
    line.reset();
    line.advance(20, true);
    expect(line.elapsedSec).toBe(0);
    expect(line.segment).toBe(0);
    expect(line.timeOf(19.9)).toBe(0);
  });
});

describe('roundThrow', () => {
  const result = (side: 'left' | 'right', dxPx: number, dyPx: number): HitResult => ({
    peak: {
      trackId: 1,
      classId: 0,
      tSec: 2,
      xPx: 100,
      yPx: 50,
      detectedSec: 2.05,
      rmsPx: 1,
      samples: 10,
    },
    side,
    hit: false,
    score: 0,
    dxPx,
    dyPx,
    distPx: Math.hypot(dxPx, dyPx),
    radiusPx: 20,
  });

  it('measures up as above the target and out as away from the center line, in radii', () => {
    const line = new RoundTimeline();
    line.advance(1, false);
    line.advance(2.05, false);
    const left = roundThrow(result('left', -10, -40), line);
    expect(left.upRadii).toBe(2);
    expect(left.outRadii).toBe(0.5);
    expect(left.tSec).toBeCloseTo(1);
    expect(roundThrow(result('right', -10, 20), line)).toMatchObject({
      upRadii: -1,
      outRadii: -0.5,
    });
  });
});
