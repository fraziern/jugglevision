import { describe, expect, it } from 'vitest';
import { generateCascade, observe } from '../../test/synth/cascade';
import { PeakDetector, type Peak } from '../track/peakDetector';
import { TrackManager } from '../track/trackManager';
import { FeedbackLog } from './feedback';
import { evaluatePeak } from './hits';
import { addResult, emptyStats, summarize, type SessionStats } from './stats';
import type { TargetPair } from './targets';

const fps = 60;

/**
 * The whole scoring path on a synthetic cascade (SPEC 3.1 → 3.4 → 3.5): tracker, peak detector,
 * hit evaluator, feedback log. The targets are put where the exact apexes are, so a correct
 * pipeline hits nearly every throw, and feedback must start within the 100 ms budget of the apex.
 */
function run(opts: {
  noiseSigmaPx: number;
  dropProb: number;
  seed: number;
  /** The target the apexes belong to; the other is 120 px away across the center line. */
  side?: 'left' | 'right';
}) {
  const cascade = generateCascade({ durationSec: 20, fps });
  const exact = cascade.peaks.filter((p) => p.tSec > 2 && p.tSec < 19);
  // This cascade throws straight up, so every apex is at one x. The center line is 60 px to one
  // side of it, with the targets 60 px either side, so the apexes belong to the target on the
  // other side of the line.
  const side = opts.side ?? 'left';
  const apexXPx = exact[0]?.xPx ?? 0;
  const yPx = exact.reduce((sum, p) => sum + p.yPx, 0) / exact.length;
  const radiusPx = 25;
  const targets: TargetPair =
    side === 'left'
      ? {
          left: { xPx: apexXPx, yPx, radiusPx },
          right: { xPx: apexXPx + 120, yPx, radiusPx },
        }
      : {
          left: { xPx: apexXPx - 120, yPx, radiusPx },
          right: { xPx: apexXPx, yPx, radiusPx },
        };
  const dets = observe(cascade.frames, opts);
  const mgr = new TrackManager();
  const detector = new PeakDetector();
  const log = new FeedbackLog();
  const results: { peak: Peak; hit: boolean; score: number; side: string }[] = [];
  let stats: SessionStats = emptyStats();
  cascade.frames.forEach((frame, i) => {
    mgr.advance(frame.tSec);
    mgr.ingest(frame.tSec, dets[i] ?? []);
    for (const peak of detector.update(frame.tSec, mgr.tracks, mgr.gravityPxPerS2)) {
      const r = evaluatePeak(peak, targets);
      if (r === null) continue;
      log.add(r);
      if (peak.tSec > 2 && peak.tSec < 19) stats = addResult(stats, r);
      results.push({ peak, hit: r.hit, score: r.score, side: r.side });
    }
  });
  return {
    results: results.filter((r) => r.peak.tSec > 2 && r.peak.tSec < 19),
    exact,
    stats,
    targets,
    log,
  };
}

describe('scoring pipeline on a synthetic cascade', () => {
  it('scores every throw once, mostly hits, each detected within 100 ms of its apex', () => {
    const { results, exact } = run({ noiseSigmaPx: 0, dropProb: 0, seed: 1 });
    expect(results.length).toBe(exact.length);
    const hits = results.filter((r) => r.hit);
    expect(hits.length / results.length).toBeGreaterThan(0.95);
    expect(Math.min(...hits.map((r) => r.score))).toBeGreaterThan(60);
    for (const r of results) {
      expect(r.peak.detectedSec - r.peak.tSec).toBeLessThan(0.1);
    }
  });

  it('keeps scoring with detector noise and dropped detections', () => {
    for (const seed of [1, 2, 3]) {
      const { results, exact } = run({ noiseSigmaPx: 2, dropProb: 0.3, seed });
      expect(results.length).toBeGreaterThanOrEqual(exact.length - 1);
      expect(results.length).toBeLessThanOrEqual(exact.length + 1); // no doubles
      const hits = results.filter((r) => r.hit).length;
      expect(hits / results.length).toBeGreaterThan(0.8);
      for (const r of results) expect(r.peak.detectedSec - r.peak.tSec).toBeLessThan(0.1);
    }
  });

  it('feeds the session stats: every scored throw counted, on the side it was on', () => {
    const { results, stats } = run({ noiseSigmaPx: 0, dropProb: 0, seed: 1 });
    const s = summarize(stats);
    expect(s.scored).toBe(results.length);
    expect(s.hits).toBe(results.filter((r) => r.hit).length);
    expect(s.left.scored + s.right.scored).toBe(results.length);
    expect(s.bestStreak).toBeGreaterThan(0);
  });

  it('attributes each peak to the side of the center line it is on', () => {
    for (const side of ['left', 'right'] as const) {
      const { results } = run({ noiseSigmaPx: 0, dropProb: 0, seed: 1, side });
      expect(results.length).toBeGreaterThan(50);
      expect(results.every((r) => r.side === side && r.hit)).toBe(true);
    }
  });

  it('shows each result on the frame it was detected on, then fades it out', () => {
    const { results, log } = run({ noiseSigmaPx: 0, dropProb: 0, seed: 1 });
    const last = results[results.length - 1];
    if (last === undefined) throw new Error('no results');
    expect(
      log.active(last.peak.detectedSec).some((a) => a.entry.atSec === last.peak.detectedSec),
    ).toBe(true);
    expect(log.active(last.peak.detectedSec + 5)).toHaveLength(0);
  });
});
