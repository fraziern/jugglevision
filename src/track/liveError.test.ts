import { describe, expect, it } from 'vitest';
import { LiveErrorMeter } from './liveError';

describe('LiveErrorMeter', () => {
  it('measures the distance from the ring drawn at a frame to the detector center of that frame', () => {
    const m = new LiveErrorMeter(20, { rate: 1 });
    m.record(1, [{ xPx: 100, yPx: 100 }]);
    m.record(1.1, [{ xPx: 500, yPx: 500 }]);
    m.compare(1, [{ xPx: 103, yPx: 104 }]);
    expect(m.meanPx).toBeCloseTo(5, 6);
    expect(m.farFraction).toBe(0);
  });

  it('pairs each center with the nearest ring and counts the far ones', () => {
    const m = new LiveErrorMeter(20, { rate: 1 });
    m.record(2, [
      { xPx: 0, yPx: 0 },
      { xPx: 300, yPx: 0 },
    ]);
    m.compare(2, [{ xPx: 310, yPx: 40 }]); // 41 px from the nearer ring
    expect(m.meanPx).toBeCloseTo(Math.hypot(10, 40), 6);
    expect(m.farFraction).toBe(1);
  });

  it('skips a center no ring is near, a frame it has no record of, and an empty frame', () => {
    const m = new LiveErrorMeter(20);
    m.record(3, [{ xPx: 0, yPx: 0 }]);
    m.record(4, []);
    m.compare(3, [{ xPx: 900, yPx: 900 }]); // too far from every ring: another ball, no track
    m.compare(9, [{ xPx: 0, yPx: 0 }]);
    m.compare(4, [{ xPx: 0, yPx: 0 }]);
    expect(m.meanPx).toBeNaN();
  });

  it('forgets old frames and starts over on reset', () => {
    const m = new LiveErrorMeter(20, { keepSec: 0.5, rate: 1 });
    m.record(0, [{ xPx: 0, yPx: 0 }]);
    m.record(1, [{ xPx: 0, yPx: 0 }]);
    m.compare(0, [{ xPx: 5, yPx: 0 }]);
    expect(m.meanPx).toBeNaN(); // frame 0 is gone
    m.compare(1, [{ xPx: 5, yPx: 0 }]);
    expect(m.meanPx).toBeCloseTo(5, 6);
    m.reset();
    expect(m.meanPx).toBeNaN();
  });

  it('averages with the given rate', () => {
    const m = new LiveErrorMeter(20, { rate: 0.5 });
    m.record(1, [{ xPx: 0, yPx: 0 }]);
    m.compare(1, [{ xPx: 10, yPx: 0 }]);
    m.compare(1, [{ xPx: 20, yPx: 0 }]);
    expect(m.meanPx).toBeCloseTo(15, 6);
  });
});
