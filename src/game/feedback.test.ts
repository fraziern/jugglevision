import { describe, expect, it } from 'vitest';
import type { Peak } from '../track/peakDetector';
import {
  FeedbackLog,
  fadeAlpha,
  flashSec,
  missMarkerSec,
  popupSec,
  pulseBump,
  pulseSec,
  toneFrequencyHz,
} from './feedback';
import type { HitResult } from './hits';

const result = (over: Partial<HitResult> & { detectedSec?: number } = {}): HitResult => {
  const { detectedSec = 10, ...rest } = over;
  const peak: Peak = {
    trackId: 3,
    classId: 1,
    tSec: detectedSec - 0.01,
    xPx: 470,
    yPx: 90,
    detectedSec,
    rmsPx: 0.5,
    samples: 20,
  };
  return {
    peak,
    side: 'right',
    hit: true,
    score: 75,
    dxPx: 10,
    dyPx: -10,
    distPx: Math.hypot(10, 10),
    radiusPx: 40,
    ...rest,
  };
};

describe('fadeAlpha', () => {
  it('falls linearly from 1 to 0 over the life, and is 0 outside it', () => {
    expect(fadeAlpha(0, 2)).toBe(1);
    expect(fadeAlpha(1, 2)).toBe(0.5);
    expect(fadeAlpha(2, 2)).toBe(0);
    expect(fadeAlpha(3, 2)).toBe(0);
    expect(fadeAlpha(-0.1, 2)).toBe(0);
    expect(fadeAlpha(Number.NaN, 2)).toBe(0);
    expect(fadeAlpha(0.5, 0)).toBe(0);
  });
});

describe('pulseBump', () => {
  it('swells to the peak at the middle and is 0 at the ends and outside', () => {
    expect(pulseBump(0)).toBeCloseTo(0);
    expect(pulseBump(pulseSec / 2, 2)).toBeCloseTo(2);
    expect(pulseBump(pulseSec)).toBe(0);
    expect(pulseBump(pulseSec + 1)).toBe(0);
    expect(pulseBump(-0.1)).toBe(0);
    expect(pulseBump(Number.NaN)).toBe(0);
  });
});

describe('toneFrequencyHz', () => {
  it('rises with the score, from 440 Hz to 880 Hz', () => {
    expect(toneFrequencyHz(0)).toBeCloseTo(440);
    expect(toneFrequencyHz(100)).toBeCloseTo(880);
    expect(toneFrequencyHz(50)).toBeCloseTo(440 * Math.SQRT2);
    expect(toneFrequencyHz(80)).toBeGreaterThan(toneFrequencyHz(60));
  });

  it('clamps scores outside 0–100 and ignores NaN', () => {
    expect(toneFrequencyHz(150)).toBeCloseTo(880);
    expect(toneFrequencyHz(-5)).toBeCloseTo(440);
    expect(toneFrequencyHz(Number.NaN)).toBeCloseTo(440);
  });
});

describe('FeedbackLog', () => {
  it('starts an entry on the frame it was detected on, with the target as it was then', () => {
    const log = new FeedbackLog();
    const e = log.add(result({ detectedSec: 10 }));
    expect(e).toMatchObject({
      hit: true,
      side: 'right',
      score: 75,
      atSec: 10,
      peakXPx: 470,
      peakYPx: 90,
      targetXPx: 460, // peak − offset
      targetYPx: 100,
      radiusPx: 40,
    });
    expect(log.active(10)).toEqual([{ entry: e, ageSec: 0 }]);
    expect(log.active(10.25)[0]?.ageSec).toBeCloseTo(0.25);
  });

  it('forgets an entry once it is older than the longest feedback', () => {
    const log = new FeedbackLog();
    log.add(result({ detectedSec: 10 }));
    const longest = Math.max(flashSec, popupSec, missMarkerSec);
    expect(log.active(10 + longest - 0.01)).toHaveLength(1);
    expect(log.active(10 + longest)).toHaveLength(0);
    expect(log.active(10)).toHaveLength(0); // gone for good, not just hidden
  });

  it('forgets entries from the future: time went backwards', () => {
    const log = new FeedbackLog();
    log.add(result({ detectedSec: 10 }));
    expect(log.active(5)).toHaveLength(0);
    expect(log.active(10)).toHaveLength(0);
  });

  it('keeps a paused clip showing its feedback (the same time gives the same answer)', () => {
    const log = new FeedbackLog();
    log.add(result({ detectedSec: 10 }));
    expect(log.active(10.3)).toEqual(log.active(10.3));
    expect(log.active(10.3)).toHaveLength(1);
  });

  it('lists entries oldest first and keeps at most 64', () => {
    const log = new FeedbackLog();
    for (let i = 0; i < 100; i++) log.add(result({ detectedSec: 10 + i * 0.001 }));
    const active = log.active(10.2);
    expect(active).toHaveLength(64);
    expect(active[0]?.entry.atSec).toBeCloseTo(10.036);
    expect(active[63]?.entry.atSec).toBeCloseTo(10.099);
  });

  it('records a miss at the real peak position', () => {
    const log = new FeedbackLog();
    const e = log.add(result({ hit: false, score: 0, dxPx: 60, dyPx: 5 }));
    expect(e).toMatchObject({ hit: false, score: 0, peakXPx: 470, targetXPx: 410, targetYPx: 85 });
  });

  it('clear empties it', () => {
    const log = new FeedbackLog();
    log.add(result());
    log.clear();
    expect(log.active(10)).toHaveLength(0);
  });
});
