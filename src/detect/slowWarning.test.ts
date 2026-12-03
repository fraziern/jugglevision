import { describe, expect, it } from 'vitest';
import { minRoundsForWarning, slowDetectorWarning, slowRoundTripMs } from './slowWarning';

describe('slowDetectorWarning', () => {
  it('says nothing for a fast detector (33 ms plugged in)', () => {
    expect(slowDetectorWarning(33, 100)).toBeNull();
    expect(slowDetectorWarning(slowRoundTripMs, 100)).toBeNull();
  });

  it('warns for a slow one (170 ms on battery), with the time and the advice', () => {
    const text = slowDetectorWarning(170.4, 100);
    expect(text).toContain('170 ms');
    expect(text).toMatch(/plug in/);
    expect(slowDetectorWarning(slowRoundTripMs + 1, 100)).not.toBeNull();
  });

  it('waits for enough rounds, so the cold first ones do not raise it', () => {
    expect(slowDetectorWarning(160, minRoundsForWarning - 1)).toBeNull();
    expect(slowDetectorWarning(160, minRoundsForWarning)).not.toBeNull();
  });

  it('says nothing without a measurement', () => {
    expect(slowDetectorWarning(Number.NaN, 100)).toBeNull();
    expect(slowDetectorWarning(200, 0)).toBeNull();
  });
});
