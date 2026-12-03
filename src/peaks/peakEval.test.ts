import { describe, expect, it } from 'vitest';
import type { PeakLabel } from './peakLabels';
import {
  defaultMatchOptions,
  evaluatePeaks,
  formatSummary,
  summarizeEval,
  type FoundPeak,
} from './peakEval';

const D = 100; // ball diameter, px
const opts = defaultMatchOptions(D);
const label = (tSec: number, xPx = 500, yPx = 300): PeakLabel => ({ tSec, xPx, yPx });
const found = (tSec: number, xPx = 500, yPx = 300, outcome = 'hit'): FoundPeak => ({
  tSec,
  xPx,
  yPx,
  outcome,
});

describe('evaluatePeaks', () => {
  it('matches each label with the peak of its throw and measures the error', () => {
    const r = evaluatePeaks(
      [label(1), label(2, 600, 310)],
      [found(1.01, 530, 340), found(1.98, 600, 310)],
      opts,
    );
    expect(r.matches).toHaveLength(2);
    expect(r.matches[0]?.distPx).toBeCloseTo(50);
    expect(r.matches[0]?.dtSec).toBeCloseTo(0.01);
    expect(r.matches[1]?.dtSec).toBeCloseTo(-0.02);
    expect(r.missed).toEqual([]);
    expect(r.extra).toEqual([]);
  });

  it('reports a label without a peak as missed, and a peak without a label as extra', () => {
    const r = evaluatePeaks(
      [label(1), label(2), label(3)],
      [found(1), found(2.5, 900, 100), found(3)],
      opts,
    );
    expect(r.missed.map((m) => m.tSec)).toEqual([2]);
    expect(r.extra.map((e) => e.tSec)).toEqual([2.5]);
  });

  it('does not match a peak far away in time or in the image', () => {
    const r = evaluatePeaks([label(1), label(2)], [found(1.3), found(2, 500 + 3 * D, 300)], opts);
    expect(r.matches).toHaveLength(0);
    expect(r.missed).toHaveLength(2);
  });

  it('uses each peak and each label once, closest pairs first', () => {
    // One peak between two labels belongs to the nearer one; the other label is missed.
    const r = evaluatePeaks([label(1), label(1.15)], [found(1.12)], opts);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]?.label.tSec).toBe(1.15);
    expect(r.missed.map((m) => m.tSec)).toEqual([1]);
  });

  it('judges only the stretch between the first and last mark', () => {
    const r = evaluatePeaks([label(5), label(6)], [found(1), found(5), found(6), found(9)], opts);
    expect(r.extra).toEqual([]);
    expect(r.matches).toHaveLength(2);
  });

  it('keeps a peak just outside the stretch if it belongs to an edge mark', () => {
    const r = evaluatePeaks([label(5), label(6)], [found(4.9), found(6)], opts);
    expect(r.matches.map((m) => m.label.tSec)).toEqual([5, 6]);
    expect(r.extra).toEqual([]);
  });

  it('has nothing to judge without labels', () => {
    expect(evaluatePeaks([], [found(1)], opts)).toMatchObject({
      matches: [],
      missed: [],
      extra: [],
    });
  });
});

describe('summarizeEval', () => {
  const r = evaluatePeaks(
    [label(1), label(2), label(3), label(4)],
    [found(1, 550, 300), found(2, 500, 400, 'miss'), found(3, 500, 300), found(9)],
    opts,
  );
  const s = summarizeEval(r, D);

  it('counts and measures', () => {
    expect(s).toMatchObject({ labeled: 4, matched: 3, missed: 1, extra: 0, hits: 2 });
    expect(s.meanErrPx).toBeCloseTo(50);
    expect(s.meanErrDiameters).toBeCloseTo(0.5);
    expect(s.medianErrDiameters).toBeCloseTo(0.5);
    expect(s.p90ErrDiameters).toBeCloseTo(0.9); // interpolated between 0.5 and 1
    expect(s.recall).toBeCloseTo(0.75);
    expect(s.passed).toBe(true);
  });

  it('fails the target when the mean error is over one diameter', () => {
    const far = evaluatePeaks([label(1)], [found(1, 500 + 1.2 * D, 300)], opts);
    expect(summarizeEval(far, D).passed).toBe(false);
  });

  it('does not pass with nothing matched', () => {
    const none = evaluatePeaks([label(1)], [], opts);
    const s0 = summarizeEval(none, D);
    expect(s0.passed).toBe(false);
    expect(Number.isNaN(s0.meanErrDiameters)).toBe(true);
  });
});

describe('formatSummary', () => {
  const base = summarizeEval(evaluatePeaks([label(1), label(2)], [found(1)], opts), D);
  const better = summarizeEval(evaluatePeaks([label(1), label(2)], [found(1), found(2)], opts), D);

  it('shows the numbers and the verdict', () => {
    const text = formatSummary(base, null).join('\n');
    expect(text).toMatch(/matched\s+1/);
    expect(text).toMatch(/missed\s+1/);
    expect(text).toMatch(/PASS/);
    expect(text).not.toMatch(/better|worse/);
  });

  it('treats a null from a saved NaN as no previous value', () => {
    const none = summarizeEval(evaluatePeaks([label(1)], [], opts), D); // mean error is NaN
    const saved = JSON.parse(JSON.stringify(none)) as typeof none;
    expect(Number.isNaN(none.meanErrDiameters)).toBe(true);
    const text = formatSummary(base, saved).join('\n');
    // No bogus change figure after the numbers, whichever way the old value comes back.
    expect(text).toMatch(/mean error +\S+ diameters \([\d.]+ px\)\n/);
    expect(text).not.toMatch(/mean error.*(better|worse)/);
  });

  it('shows what changed since the previous run', () => {
    const text = formatSummary(better, base).join('\n');
    expect(text).toMatch(/matched\s+2 {3}\(\+1 better\)/);
    expect(text).toMatch(/missed\s+0 {3}\(-1 better\)/);
    const worse = formatSummary(base, better).join('\n');
    expect(worse).toMatch(/\(-1 worse\)/);
  });
});
