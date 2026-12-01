import { describe, expect, it } from 'vitest';
import { Cadence, maxEveryFrames } from './cadence';

const frameMs = 1000 / 60;

/** Presents `n` frames from `startIndex` at 60 fps, detecting (and starting) whenever one is due. */
function run(cadence: Cadence, startIndex: number, n: number, gapMs = frameMs): number[] {
  const detected: number[] = [];
  for (let i = startIndex; i < startIndex + n; i++) {
    if (cadence.onFrame(i * gapMs, false)) {
      detected.push(i);
      cadence.started();
    }
  }
  return detected;
}

function trips(cadence: Cadence, ms: number, n = 200): void {
  for (let i = 0; i < n; i++) cadence.recordRoundTrip(ms);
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
    trips(cadence, 27); // 27 ms: 2 frames at 60 fps
    expect(cadence.everyFrames).toBe(2);
    expect(run(cadence, 20, 8)).toEqual([21, 23, 25, 27]); // the last detection was frame 19
    expect(cadence.perSecond).toBeCloseTo(30, 0);
    trips(cadence, 40);
    expect(cadence.everyFrames).toBe(3);
    trips(cadence, 10);
    expect(cadence.everyFrames).toBe(1); // a fast model detects every frame
  });

  it('follows the frames actually arriving, e.g. a clip played at half speed', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20, 2 * frameMs); // a 30 fps clip at 0.5x: a frame every 66.7 ms
    trips(cadence, 27);
    expect(cadence.everyFrames).toBe(1); // 27 ms fits inside one frame interval
    const fast = new Cadence();
    run(fast, 0, 20, frameMs / 2); // 2x speed: a frame every 8.3 ms
    trips(fast, 27);
    expect(fast.everyFrames).toBe(4);
  });

  it('is capped, so a very slow detector still gets detections', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    trips(cadence, 2000);
    expect(cadence.everyFrames).toBe(maxEveryFrames);
  });

  it('stays due while a due frame could not start (a detection was still in flight)', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    trips(cadence, 27, 50);
    cadence.started();
    expect(cadence.onFrame(20 * frameMs, false)).toBe(false);
    expect(cadence.onFrame(21 * frameMs, false)).toBe(true); // due; caller found one running
    expect(cadence.onFrame(22 * frameMs, false)).toBe(true); // still due
  });

  it('request() makes the next frame due whatever the cadence', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    trips(cadence, 40, 50);
    cadence.started();
    expect(cadence.onFrame(20 * frameMs, false)).toBe(false);
    cadence.request();
    expect(cadence.onFrame(21 * frameMs, false)).toBe(true);
    cadence.started();
    expect(cadence.onFrame(22 * frameMs, false)).toBe(false); // back to the cadence
  });

  it('a discontinuity (seek, loop) makes its frame due: the boxes were dropped', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    trips(cadence, 40, 50);
    cadence.started();
    expect(cadence.onFrame(20 * frameMs, false)).toBe(false);
    expect(cadence.onFrame(21 * frameMs, true)).toBe(true);
  });

  it('does not take the gap across a discontinuity or a long pause as the frame interval', () => {
    const flagged = new Cadence();
    const unflagged = new Cadence();
    for (const cadence of [flagged, unflagged]) {
      run(cadence, 0, 20);
      trips(cadence, 27);
    }
    flagged.onFrame(20 * frameMs + 400, true); // a 400 ms gap that is a seek
    unflagged.onFrame(20 * frameMs + 400, false); // the same gap taken as a frame interval
    flagged.onFrame(21 * frameMs + 400, false);
    unflagged.onFrame(21 * frameMs + 400, false);
    expect(flagged.everyFrames).toBe(2);
    expect(unflagged.everyFrames).toBeLessThan(2); // it skewed the interval, so the flag matters
    const paused = new Cadence();
    run(paused, 0, 20);
    paused.onFrame(20 * frameMs + 5000, false); // over the gap limit: ignored
    trips(paused, 27);
    expect(paused.everyFrames).toBe(2);
  });

  it('reset() forgets the measurements and detects the next frame', () => {
    const cadence = new Cadence();
    run(cadence, 0, 20);
    trips(cadence, 40, 50);
    cadence.reset();
    expect(cadence.everyFrames).toBe(1);
    expect(cadence.onFrame(100000, false)).toBe(true);
  });
});
