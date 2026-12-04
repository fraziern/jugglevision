import { describe, expect, it } from 'vitest';
import type { HitResult } from '../game/hits';
import { addResult, emptyStats, summarize } from '../game/stats';
import { drillSummaryRows, formatRows, scoreboardText, screenSide, statsRows } from './statsPanel';

const peak = {
  trackId: 1,
  classId: 1,
  tSec: 1,
  xPx: 0,
  yPx: 0,
  detectedSec: 1.01,
  rmsPx: 1,
  samples: 20,
};
const result = (side: 'left' | 'right', hit: boolean, score: number, dyPx = 0): HitResult => ({
  peak,
  side,
  hit,
  score,
  dxPx: 0,
  dyPx,
  distPx: 0,
  radiusPx: 40,
});

describe('screenSide', () => {
  it('is the video side unmirrored, and swapped when mirrored', () => {
    expect(screenSide('left', false)).toBe('left');
    expect(screenSide('left', true)).toBe('right');
    expect(screenSide('right', true)).toBe('left');
  });
});

describe('statsRows', () => {
  const stats = [
    result('left', true, 100, -4),
    result('left', true, 60, 6),
    result('right', false, 0, 30),
  ].reduce(addResult, emptyStats());
  const rows = (mirrored: boolean): Record<string, string> =>
    Object.fromEntries(statsRows(summarize(stats), mirrored));

  it('shows the numbers', () => {
    const r = rows(false);
    expect(r['throws']).toBe('3 (2 hit, 1 miss)');
    expect(r['accuracy']).toBe('67%');
    expect(r['mean score']).toBe('53');
    expect(r['total score']).toBe('160');
    expect(r['streak']).toBe('0 (best 2)');
    expect(r['height spread']).toMatch(/^±\d+ px$/);
    expect(r['height offset']).toBe('+11 px (+ is lower)');
  });

  it('labels the circles by where they are on screen: unmirrored, video-left is the left circle', () => {
    const r = rows(false);
    expect(r['left circle']).toBe('2/2 (100%)');
    expect(r['right circle']).toBe('0/1 (0%)');
  });

  it('labels the circles by where they are on screen: mirrored, video-left is drawn on the right', () => {
    const r = rows(true);
    expect(r['left circle']).toBe('0/1 (0%)');
    expect(r['right circle']).toBe('2/2 (100%)');
  });

  it('shows dashes before any throw', () => {
    const r = Object.fromEntries(statsRows(summarize(emptyStats()), true));
    expect(r['throws']).toBe('0 (0 hit, 0 miss)');
    expect(r['accuracy']).toBe('–');
    expect(r['mean score']).toBe('–');
    expect(r['left circle']).toBe('–');
    expect(r['height spread']).toBe('–');
    expect(r['height offset']).toBe('–');
  });
});

describe('formatRows', () => {
  it('aligns the values', () => {
    expect(
      formatRows([
        ['a', '1'],
        ['long label', '2'],
      ]),
    ).toBe('a           1\nlong label  2');
    expect(formatRows([])).toBe('');
  });
});

describe('scoreboardText', () => {
  const summary = summarize(
    [
      result('left', true, 100, -4),
      result('left', true, 60, 6),
      result('right', false, 0, 30),
      result('right', true, 40, 1),
    ].reduce(addResult, emptyStats()),
  );

  it('counts points per side in points mode, by the side drawn on screen', () => {
    expect(scoreboardText(summary, 'points', false)).toMatchObject({
      value: 200,
      breakout: 'L 160 · R 40',
    });
    // Mirrored: video-left is drawn on the right.
    expect(scoreboardText(summary, 'points', true).breakout).toBe('L 40 · R 160');
  });

  it('counts 1 per hit in hits mode, whatever the points', () => {
    expect(scoreboardText(summary, 'hits', false)).toMatchObject({
      value: 3,
      breakout: 'L 2 · R 1',
      detail: '3/4 hit · streak 1',
    });
  });

  it('is empty-ish before the first throw', () => {
    expect(scoreboardText(summarize(emptyStats()), 'hits', true)).toEqual({
      value: 0,
      breakout: 'L 0 · R 0',
      detail: '',
    });
  });
});

describe('drillSummaryRows', () => {
  const summary = summarize(
    [
      result('left', true, 100, -4),
      result('right', false, 0, 30),
      result('left', true, 60, 6),
    ].reduce(addResult, emptyStats()),
  );

  it('leads with the score by the mode, then the round numbers', () => {
    const points = drillSummaryRows(summary, 'points', false);
    expect(points[0]).toEqual(['points', '160']);
    expect(drillSummaryRows(summary, 'hits', false)[0]).toEqual(['hits', '2']);
    const rest = Object.fromEntries(drillSummaryRows(summary, 'points', false, 59.6).slice(1));
    expect(rest['time']).toBe('1:00');
    expect(rest['throws']).toBe('3 (2 hit, 1 miss)');
    expect(rest['accuracy']).toBe('67%');
    expect(rest['best streak']).toBe('1');
  });

  it('puts the circles as drawn on screen', () => {
    const plain = Object.fromEntries(drillSummaryRows(summary, 'points', false));
    const mirrored = Object.fromEntries(drillSummaryRows(summary, 'points', true));
    expect(plain['left circle']).toBe(mirrored['right circle']);
  });
});
