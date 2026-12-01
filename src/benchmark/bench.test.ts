import { describe, expect, it } from 'vitest';
import { detectionsPerSec, markdownTable, sampleTimes, summarize } from './bench';

describe('summarize', () => {
  it('mean and nearest-rank p95', () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    expect(summarize(values)).toEqual({ n: 20, mean: 10.5, p95: 19 });
    expect(summarize([5])).toEqual({ n: 1, mean: 5, p95: 5 });
  });

  it('no values: NaN, not a crash', () => {
    const s = summarize([]);
    expect(s.n).toBe(0);
    expect(s.mean).toBeNaN();
  });
});

describe('sampleTimes', () => {
  it('spreads frames over the clip after the skipped start', () => {
    expect(sampleTimes(10, 4, 2)).toEqual([3, 5, 7, 9]);
    expect(sampleTimes(10, 0)).toEqual([]);
    expect(sampleTimes(1, 3, 5)).toEqual([]); // skip past the end
  });
});

describe('markdownTable', () => {
  it('one row per run, with detections per second from the round trip', () => {
    const table = markdownTable([
      {
        model: 'ball-416',
        backend: 'webgpu',
        gpu: 'nvidia ampere',
        initMs: 812.4,
        modelMs: { n: 100, mean: 21.04, p95: 25.2 },
        roundTripMs: { n: 100, mean: 27.0, p95: 31.9 },
        ballsPerFrame: 2.954,
        boxesPerFrame: 2.954,
      },
    ]);
    expect(table.split('\n')).toHaveLength(3);
    expect(table).toContain(
      '| ball-416 | webgpu | nvidia ampere | 812 | 21.0 / 25.2 | 27.0 / 31.9 | 37 | 2.95 | 2.95 |',
    );
    expect(detectionsPerSec(0)).toBe(0);
  });
});
