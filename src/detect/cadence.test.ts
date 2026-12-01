import { describe, expect, it } from 'vitest';
import { Cadence, maxEveryFrames } from './cadence';

const frameSec = 1 / 60;

/** Presents `n` frames from `startIndex`, detecting (and starting) whenever one is due. */
function run(cadence: Cadence, startIndex: number, n: number): number[] {
  const detected: number[] = [];
  for (let i = startIndex; i < startIndex + n; i++) {
    if (cadence.onFrame(i * frameSec, false)) {
      detected.push(i);
      cadence.started();
    }
  }
  return detected;
}

describe('Cadence', () => {
  it('detects every frame until it has measured a round trip', () => {
    const cadence = new Cadence();
    expect(run(cadence, 0, 4)).toEqual([0, 1, 2, 3]);
    expect(cadence.everyFrames).toBe(1);
  });

  it('spaces detections N frames apart, N = ceil(round trip / frame interval)', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20); // learn the 60 fps frame interval
    for (let i = 0; i < 50; i++) cadence.recordRoundTrip(27); // 27 ms: 2 frames at 60 fps
    expect(cadence.everyFrames).toBe(2);
    expect(run(cadence, 20, 8)).toEqual([21, 23, 25, 27]); // the last detection was frame 19
    expect(cadence.perSecond).toBeCloseTo(30, 0);
    for (let i = 0; i < 200; i++) cadence.recordRoundTrip(40);
    expect(cadence.everyFrames).toBe(3);
    for (let i = 0; i < 200; i++) cadence.recordRoundTrip(10);
    expect(cadence.everyFrames).toBe(1); // a fast model detects every frame
  });

  it('is capped, so a very slow detector still gets detections', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    for (let i = 0; i < 200; i++) cadence.recordRoundTrip(2000);
    expect(cadence.everyFrames).toBe(maxEveryFrames);
  });

  it('stays due while a due frame could not start (a detection was still in flight)', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    for (let i = 0; i < 50; i++) cadence.recordRoundTrip(27);
    cadence.started();
    expect(cadence.onFrame(20 * frameSec, false)).toBe(false);
    expect(cadence.onFrame(21 * frameSec, false)).toBe(true); // due; caller found one running
    expect(cadence.onFrame(22 * frameSec, false)).toBe(true); // still due
  });

  it('request() makes the next frame due whatever the cadence', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    for (let i = 0; i < 50; i++) cadence.recordRoundTrip(40);
    cadence.started();
    expect(cadence.onFrame(20 * frameSec, false)).toBe(false);
    cadence.request();
    expect(cadence.onFrame(21 * frameSec, false)).toBe(true);
    cadence.started();
    expect(cadence.onFrame(22 * frameSec, false)).toBe(false); // back to the cadence
  });

  it('ignores seek and pause gaps when measuring the frame interval', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    cadence.onFrame(10, true); // a seek
    cadence.onFrame(10 + frameSec, false);
    cadence.onFrame(20, false); // a long pause, no discontinuity flag
    for (let i = 0; i < 50; i++) cadence.recordRoundTrip(27);
    expect(cadence.everyFrames).toBe(2);
  });

  it('reset() forgets the measurements and detects the next frame', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    for (let i = 0; i < 50; i++) cadence.recordRoundTrip(40);
    cadence.reset();
    expect(cadence.everyFrames).toBe(1);
    expect(cadence.onFrame(100, false)).toBe(true);
  });
});
