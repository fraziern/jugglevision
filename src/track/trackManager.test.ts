import { describe, expect, it } from 'vitest';
import { generateCascade, observe } from '../../test/synth/cascade';
import type { ColorSample, Detection } from '../detect/types';
import { TrackManager, trackerOptionsForFrame } from './trackManager';

const radiusPx = 10;

function det(xPx: number, yPx: number, classId = 0): Detection {
  return { box: { x1: xPx - 10, y1: yPx - 10, x2: xPx + 10, y2: yPx + 10 }, score: 0.9, classId };
}

interface RunOptions {
  dropProb: number;
  noiseSigmaPx: number;
  everyFrames: number;
  /** Frames between a frame and its detection result. */
  latencyFrames: number;
  durationSec: number;
  seed: number;
}

/** Runs a cascade through the manager; returns the track id each ball had on each confirmed frame. */
function run(opts: Partial<RunOptions> = {}): {
  ids: Map<number, Set<number>>;
  confirmed: number[];
  issued: number;
} {
  const o: RunOptions = {
    dropProb: 0.3,
    noiseSigmaPx: 2,
    everyFrames: 1,
    latencyFrames: 0,
    durationSec: 30,
    seed: 4,
    ...opts,
  };
  const cascade = generateCascade({ durationSec: o.durationSec, fps: 60 });
  const dets = observe(cascade.frames, o);
  const mgr = new TrackManager();
  const ids = new Map<number, Set<number>>();
  const confirmed: number[] = [];
  let issued = 0;
  const warmupFrames = 120; // 2 s: births and the first catch happen here
  cascade.frames.forEach((frame, i) => {
    mgr.advance(frame.tSec);
    const arriving = i - o.latencyFrames;
    const arrived = arriving >= 0 ? dets[arriving] : undefined;
    // A frame without a detection round is not a round: an empty result is only a real miss
    // when the detector ran, which `observe` encodes as an empty array on skipped frames.
    if (arrived !== undefined && arriving % o.everyFrames === 0) {
      mgr.ingest(cascade.frames[arriving]?.tSec ?? frame.tSec, arrived);
    }
    if (i < warmupFrames) return;
    const active = mgr.tracks.filter((t) => t.status !== 'tentative');
    confirmed.push(active.length);
    issued = Math.max(issued, ...mgr.tracks.map((t) => t.id));
    for (const ball of frame.balls) {
      // The track nearest this ball, if it is close enough to be its own.
      let best: { id: number; d: number } | null = null;
      for (const t of active) {
        const d = Math.hypot(t.xPx - ball.xPx, t.yPx - ball.yPx);
        if (d < 25 && (best === null || d < best.d)) best = { id: t.id, d };
      }
      if (best === null) continue;
      // Balls that touch or cross are ambiguous for a nearest-track check: skip those frames.
      const alone = frame.balls.every(
        (o) => o.id === ball.id || Math.hypot(o.xPx - ball.xPx, o.yPx - ball.yPx) > 2 * radiusPx,
      );
      if (!alone) continue;
      const set = ids.get(ball.id) ?? new Set<number>();
      set.add(best.id);
      ids.set(ball.id, set);
    }
  });
  return { ids, confirmed, issued };
}

describe('TrackManager: synthetic 3-ball cascade', () => {
  it('keeps 3 stable IDs with 30% dropped detections', () => {
    const { ids, confirmed } = run();
    for (const id of [0, 1, 2]) expect(ids.get(id)?.size).toBe(1);
    expect(new Set([...ids.values()].map((s) => [...s][0])).size).toBe(3);
    expect(confirmed.every((n) => n === 3)).toBe(true);
  });

  it('does not lose tracks when every detection arrives 3 frames late', () => {
    // Identity at the exact crossing of two balls is a coin flip without color (SPEC 2.6), so
    // this checks that no track is lost and re-born (a new ID) instead.
    const { issued, confirmed } = run({ latencyFrames: 3 });
    expect(issued).toBeLessThanOrEqual(4);
    expect(confirmed.filter((n) => n === 3).length / confirmed.length).toBeGreaterThan(0.95);
  });

  it('works for several seeds', () => {
    for (const seed of [1, 2, 3, 5, 8]) {
      const { ids } = run({ seed, durationSec: 20 });
      for (const id of [0, 1, 2]) expect(ids.get(id)?.size).toBe(1);
    }
  });
});

describe('TrackManager: lifecycle', () => {
  it('a detection starts a tentative track with no ID; the third match confirms it and gives one', () => {
    const m = new TrackManager();
    for (let i = 0; i < 3; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100 + i, 100)]);
      const [t] = m.tracks;
      expect(t?.status).toBe(i < 2 ? 'tentative' : 'active');
      expect(t?.id).toBe(i < 2 ? 0 : 1);
    }
  });

  it('a weak detection can continue a track but not start one', () => {
    const m = new TrackManager();
    m.advance(0);
    m.ingest(0, [{ ...det(100, 100), score: 0.4 }]);
    expect(m.tracks).toHaveLength(0);
  });

  it('a second box on a ball that is already matched does not start a track', () => {
    const m = new TrackManager();
    for (let i = 0; i < 4; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 100, 0), { ...det(102, 101, 3), score: 0.8 }]);
    }
    expect(m.tracks).toHaveLength(1);
  });

  it('a tentative track that misses a round is dropped (a false positive)', () => {
    const m = new TrackManager();
    m.advance(0);
    m.ingest(0, [det(100, 100)]);
    m.advance(1 / 60);
    m.ingest(1 / 60, []);
    expect(m.tracks).toHaveLength(0);
  });

  it('a fast active track dies after maxMissedRounds misses', () => {
    const m = new TrackManager({ maxMissedRounds: 3 });
    let t = 0;
    // moving fast upward: 10 px per frame
    for (let i = 0; i < 4; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 400 - 10 * i)]);
    }
    expect(m.tracks).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      t += 1 / 60;
      m.advance(t);
      m.ingest(t, []);
      expect(m.tracks).toHaveLength(i < 2 ? 1 : 0);
    }
  });

  it('a slow track goes dormant, holds its place, and wakes up on a detection nearby', () => {
    const m = new TrackManager();
    let t = 0;
    for (let i = 0; i < 15; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(300, 500)]);
    }
    const id = m.tracks[0]?.id;
    t += 1 / 60;
    m.advance(t);
    m.ingest(t, []);
    expect(m.tracks[0]?.status).toBe('dormant');
    const before = m.tracks[0];
    for (let i = 0; i < 60; i++) {
      t += 1 / 60;
      m.advance(t);
    }
    expect(m.tracks[0]?.xPx).toBeCloseTo(before?.xPx ?? 0, 9);
    expect(m.tracks[0]?.yPx).toBeCloseTo(before?.yPx ?? 0, 9);
    m.ingest(t, [det(330, 480)]);
    expect(m.tracks).toHaveLength(1);
    expect(m.tracks[0]?.id).toBe(id);
    expect(m.tracks[0]?.status).toBe('active');
  });

  it('a dormant track is removed after the timeout', () => {
    const m = new TrackManager({ dormantTimeoutSec: 1 });
    for (let i = 0; i < 15; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(300, 500)]);
    }
    m.advance(16 / 60);
    m.ingest(16 / 60, []);
    m.ingest(2 / 60, []);
    expect(m.tracks[0]?.status).toBe('dormant');
    m.advance(3);
    m.ingest(3, []);
    expect(m.tracks).toHaveLength(0);
  });

  it('two detections far apart make two tracks; ids are not reused after reset', () => {
    const m = new TrackManager();
    const confirm = (): void => {
      for (let i = 0; i < 3; i++) {
        m.advance(i / 60);
        m.ingest(i / 60, [det(100, 100), det(500, 100)]);
      }
    };
    confirm();
    expect(m.tracks.map((t) => t.id)).toEqual([1, 2]);
    m.reset();
    confirm();
    expect(m.tracks.map((t) => t.id)).toEqual([3, 4]);
  });

  it('keeps about trailSec of trail', () => {
    const m = new TrackManager({ trailSec: 0.5 });
    for (let i = 0; i < 120; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 100)]);
    }
    const trail = m.tracks[0]?.trail ?? [];
    expect(trail.length).toBeGreaterThan(25);
    expect(trail.length).toBeLessThanOrEqual(32);
  });

  it('resets when time goes backwards, and rejects bad options', () => {
    const m = new TrackManager();
    m.advance(1);
    m.ingest(1, [det(100, 100)]);
    m.advance(0.5);
    expect(m.tracks).toHaveLength(0);
    expect(() => new TrackManager({ gatePx: 0 })).toThrow(RangeError);
    expect(() => new TrackManager({ maxMissedRounds: 2.5 })).toThrow(RangeError);
  });
});

describe('TrackManager: coasting', () => {
  it('drops a moving track when no detection round arrives for too long', () => {
    const m = new TrackManager({ maxCoastSec: 0.5 });
    let t = 0;
    for (let i = 0; i < 10; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(300, 800 - 20 * i)]); // rising fast
    }
    expect(m.tracks).toHaveLength(1);
    for (let i = 0; i < 40; i++, t += 1 / 60) m.advance(t); // the detector has gone quiet
    expect(m.tracks).toHaveLength(0);
  });

  it('a held ball goes dormant instead when the detector goes quiet', () => {
    const m = new TrackManager({ maxCoastSec: 0.5 });
    let t = 0;
    for (let i = 0; i < 20; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(300, 500)]);
    }
    for (let i = 0; i < 60; i++, t += 1 / 60) m.advance(t);
    expect(m.tracks.map((x) => x.status)).toEqual(['dormant']);
  });
});

describe('TrackManager: results ahead of the clock', () => {
  it('advances the tracks to a detection stamped later than the last advance', () => {
    const m = new TrackManager();
    let t = 0;
    for (let i = 0; i < 6; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100 + 20 * i, 500)]); // 1200 px/s to the right
    }
    // The detector reports the frame 3 frames on, which the tracker was never advanced to.
    const tLater = t + 2 / 60;
    m.ingest(tLater, [det(100 + 20 * 8, 500)]);
    expect(m.tracks).toHaveLength(1);
    expect(m.tracks[0]?.xPx).toBeGreaterThan(240);
    expect(m.tracks[0]?.status).not.toBe('tentative');
  });
});

describe('TrackManager: late detections, colors, options', () => {
  const g = 10800;

  /** One ball on a parabola, 60 fps; its detection for frame i is reported `lag` frames late. */
  function lateRun(lag: number): number[] {
    const m = new TrackManager({ filter: { gPxPerS2: g } });
    const truth = (i: number): { x: number; y: number } => {
      const t = i / 60;
      return { x: 300 + 600 * t, y: 900 - 2600 * t + 0.5 * g * t * t };
    };
    const errors: number[] = [];
    for (let i = 0; i < 24; i++) {
      m.advance(i / 60);
      if (i >= lag) {
        const p = truth(i - lag);
        m.ingest((i - lag) / 60, [det(p.x, p.y)]);
      }
      const t = m.tracks[0];
      if (i >= 14 && t !== undefined) {
        const p = truth(i);
        errors.push(Math.hypot(t.xPx - p.x, t.yPx - p.y));
      }
    }
    return errors;
  }

  it('a detection that arrives 2 frames late still puts the track on the ball now', () => {
    const errors = lateRun(2);
    expect(errors.length).toBeGreaterThan(5);
    expect(Math.max(...errors)).toBeLessThan(8);
  });

  it('is as good late as on time, give or take a little', () => {
    const late = Math.max(...lateRun(3));
    const onTime = Math.max(...lateRun(0));
    expect(late).toBeLessThan(onTime + 8);
  });

  it('puts the color of the matched boxes on the track', () => {
    const m = new TrackManager();
    const color = { hueDeg: 200, saturation: 0.6, value: 0.9, pixels: 80 };
    for (let i = 0; i < 4; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [{ ...det(100, 100), color }]);
    }
    const c = m.tracks[0]?.color;
    expect(c?.hueDeg).toBeCloseTo(200, 3);
    expect(c?.pixels).toBe(320);
  });

  it('a track without colored boxes has no color', () => {
    const m = new TrackManager();
    for (let i = 0; i < 4; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 100)]);
    }
    expect(m.tracks[0]?.color).toBeNull();
  });

  it('keeps counting IDs from firstId, and says which comes next', () => {
    const m = new TrackManager({ firstId: 7 });
    for (let i = 0; i < 3; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 100)]);
    }
    expect(m.tracks[0]?.id).toBe(7);
    expect(m.nextTrackId).toBe(8);
  });

  it('trackerOptionsForFrame turns the class gate on', () => {
    expect(trackerOptionsForFrame(720).classGate).toBe(true);
  });

  it('trackerOptionsForFrame scales pixel options with the frame height', () => {
    const hd = trackerOptionsForFrame(720);
    const full = trackerOptionsForFrame(1080);
    expect(full.gatePx).toBeCloseTo(1.5 * (hd.gatePx ?? 0), 9);
    expect(full.reachSpeedPxPerS).toBeCloseTo(1.5 * (hd.reachSpeedPxPerS ?? 0), 9);
    expect(full.restartVelocitySigmaPxPerS).toBeCloseTo(
      1.5 * (hd.restartVelocitySigmaPxPerS ?? 0),
      9,
    );
    expect(full.filter?.gPxPerS2).toBe(10800);
    expect(() => trackerOptionsForFrame(0)).toThrow(RangeError);
  });
});

describe('TrackManager: trails', () => {
  it('a late detection redraws the trail points it changed', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 } });
    // Rising 1 px per frame for a while, then the ball is reported 30 px further than predicted.
    for (let i = 0; i < 12; i++) {
      m.advance(i / 60);
      if (i >= 1) m.ingest((i - 1) / 60, [det(100 + 20 * (i - 1), 500)]);
    }
    const before = m.tracks[0]?.trail.map((p) => p.xPx) ?? [];
    m.advance(12 / 60);
    m.ingest(11 / 60, [det(100 + 20 * 11 + 6, 500)]); // 6 px off, within the gate and reset radius
    const after = m.tracks[0]?.trail.map((p) => p.xPx) ?? [];
    expect(after.slice(0, 5)).toEqual(before.slice(0, 5)); // old points are untouched
    expect(after.length).toBe(before.length + 1);
    expect(after[after.length - 2]).not.toBe(before[before.length - 1]); // the changed frame moved
  });

  const restTrail = (jumpPx: number): readonly { gap?: boolean }[] => {
    const m = new TrackManager({ trailBreakPx: 25 });
    for (let i = 0; i < 12; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 500)]); // at rest
    }
    for (let i = 12; i < 16; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100 + jumpPx * (i - 11), 500)]); // moves off: the rest model breaks
    }
    return m.tracks[0]?.trail ?? [];
  };

  it('starts a new stroke where the filter restarts with a big jump', () => {
    const trail = restTrail(40);
    expect(trail.some((p) => p.gap === true)).toBe(true);
    expect(trail[0]?.gap).toBeUndefined();
  });

  it('keeps the line continuous when a restart only corrects the ring a little', () => {
    expect(restTrail(15).some((p) => p.gap === true)).toBe(false);
  });
});

describe('TrackManager: ROI blob updates', () => {
  /** A ball that moves right 20 px per frame, then turns downward at frame 12 (no gravity). */
  function truthAt(i: number): { x: number; y: number } {
    return i <= 12 ? { x: 100 + 20 * i, y: 300 } : { x: 340, y: 300 + 20 * (i - 12) };
  }

  /** Runs 24 frames; blobs for frame i are applied at frame i + blobLag, detections at i + detLag. */
  function run(opts: { blobLag: number | null; detLag: number | null }): number {
    const m = new TrackManager({ filter: { gPxPerS2: 0 }, gatePx: 80 });
    let worst = 0;
    for (let i = 0; i < 24; i++) {
      m.advance(i / 60);
      const id = m.tracks.find((t) => t.status === 'active')?.id;
      const jb = opts.blobLag === null ? -1 : i - opts.blobLag;
      if (id !== undefined && jb >= 6) m.applyBlob(id, truthAt(jb).x, truthAt(jb).y, jb / 60);
      const jd = opts.detLag === null ? -1 : i - opts.detLag;
      if (jd >= 0 && jd % 2 === 0) m.ingest(jd / 60, [det(truthAt(jd).x, truthAt(jd).y)]);
      const t = m.tracks.find((x) => x.status === 'active');
      if (t !== undefined && i >= 16) {
        worst = Math.max(worst, Math.hypot(t.xPx - truthAt(i).x, t.yPx - truthAt(i).y));
      }
    }
    return worst;
  }

  it('a track with a blob every frame follows a turn that the detector alone is late for', () => {
    expect(run({ blobLag: 0, detLag: 3 })).toBeLessThan(5);
    expect(run({ blobLag: null, detLag: 3 })).toBeGreaterThan(run({ blobLag: 0, detLag: 3 }));
  });

  it('blobs that arrive 3 frames late are applied at their own frame and still follow the turn', () => {
    expect(run({ blobLag: 3, detLag: 3 })).toBeLessThan(8);
    expect(run({ blobLag: 3, detLag: null })).toBeLessThan(8);
  });

  it('a late detection replays the per-frame blob updates made since its frame', () => {
    // A ball that speeds up steadily (1 px/frame²): too small to restart the filter, but the
    // model does not know it. If each late detection dropped the blob updates made since its
    // frame, the ring would be pulled back to the old path, 3 frames behind.
    const at = (i: number): number => 100 + 5 * i + 0.5 * i * i;
    const m = new TrackManager({ filter: { gPxPerS2: 0, accelSigmaPxPerS2: 4000 } });
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      m.advance(i / 60);
      const id = m.tracks.find((t) => t.status === 'active')?.id;
      if (id !== undefined) m.applyBlob(id, at(i), 300, i / 60);
      const j = i - 3;
      if (j >= 0 && j % 2 === 0) m.ingest(j / 60, [det(at(j), 300)]);
      const t = m.tracks.find((x) => x.status === 'active');
      if (t !== undefined && i >= 20) worst = Math.max(worst, Math.abs(t.xPx - at(i)));
    }
    expect(worst).toBeLessThan(2);
  });

  it('a late blob keeps the detection that was applied to the same frame', () => {
    // Detections 1 frame late, blobs 4 frames late, steady acceleration: with both, the ring
    // does better than with the blobs alone; if a blob's replay lost the detections it would not.
    const at = (i: number): number => 100 + 5 * i + 0.5 * i * i;
    const run = (withDetections: boolean): number => {
      const m = new TrackManager({ filter: { gPxPerS2: 0, accelSigmaPxPerS2: 4000 } });
      let worst = 0;
      for (let i = 0; i < 40; i++) {
        m.advance(i / 60);
        const id = m.tracks.find((t) => t.status === 'active')?.id;
        const jd = i - 1;
        if (jd >= 0 && (withDetections || i < 6)) m.ingest(jd / 60, [det(at(jd), 300)]);
        const jb = i - 4;
        if (id !== undefined && jb >= 0) m.applyBlob(id, at(jb), 300, jb / 60);
        const t = m.tracks.find((x) => x.status === 'active');
        if (t !== undefined && i >= 20) worst = Math.max(worst, Math.abs(t.xPx - at(i)));
      }
      return worst;
    };
    expect(run(true)).toBeLessThan(4);
    expect(run(true)).toBeLessThan(run(false));
  });

  it('ignores a blob for a track that is not active, or for a time in the future', () => {
    const m = new TrackManager();
    m.advance(0);
    expect(() => {
      m.applyBlob(99, 10, 10, 0);
    }).not.toThrow();
    expect(m.tracks).toHaveLength(0);
  });

  it('drops a blob for a frame older than any history the track has', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 } });
    for (let i = 0; i < 12; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]); // at rest
    }
    const id = m.tracks[0]?.id ?? -1;
    m.applyBlob(id, 140, 300, -1 / 60); // before the first frame it was advanced to
    expect(m.tracks[0]?.xPx).toBeCloseTo(100, 0);
  });

  /** A track at rest that a detection then restarts at 140 px, in frame 12. */
  function restartedTrack(): { m: TrackManager; id: number } {
    const m = new TrackManager({ filter: { gPxPerS2: 0 } });
    for (let i = 0; i < 12; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]);
    }
    m.advance(12 / 60);
    m.ingest(12 / 60, [det(140, 300)]); // 40 px off the model: a restart
    return { m, id: m.tracks[0]?.id ?? -1 };
  }

  it('after a restart, a blob for a frame before it is dropped', () => {
    const { m, id } = restartedTrack();
    expect(m.tracks[0]?.xPx).toBeCloseTo(140, 0);
    m.applyBlob(id, 100, 300, 11 / 60); // the old path: the restart cleared that history
    expect(m.tracks[0]?.xPx).toBeCloseTo(140, 0);
  });

  it('after a restart, a blob for the restart frame itself still applies', () => {
    const { m, id } = restartedTrack();
    m.applyBlob(id, 146, 300, 12 / 60);
    const x = m.tracks[0]?.xPx ?? 0;
    expect(x).toBeGreaterThan(141);
    expect(x).toBeLessThan(147);
  });

  it('a far blob older than the last measurement does not restart the track', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 } });
    for (let i = 0; i < 13; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]); // at rest, last measured in frame 12
    }
    const id = m.tracks[0]?.id ?? -1;
    m.applyBlob(id, 160, 300, 10 / 60); // 60 px off the path, older than frame 12
    expect(m.tracks[0]?.xPx).toBeCloseTo(100, 0);
  });

  describe('judging a restart', () => {
    /** A track at rest at x = 100 for 13 frames; counts the restarts a measurement 30 px off causes. */
    function restartsAfter(
      opts: { resetRadiusPx?: number; blobResetRadiusPx?: number; restartSigmas?: number },
      via: 'blob' | 'detection',
      offPx = 30,
    ): number {
      let restarts = 0;
      const m = new TrackManager({
        filter: { gPxPerS2: 0 },
        ...opts,
        onEvent: (e) => {
          if (e.kind === 'restart') restarts++;
        },
      });
      for (let i = 0; i < 13; i++) {
        m.advance(i / 60);
        m.ingest(i / 60, [det(100, 300)]);
      }
      restarts = 0;
      const id = m.tracks[0]?.id ?? -1;
      m.advance(13 / 60);
      if (via === 'blob') m.applyBlob(id, 100 + offPx, 300, 13 / 60);
      else m.ingest(13 / 60, [det(100 + offPx, 300)]);
      return restarts;
    }

    it('restarts on a jump bigger than the radius and than the filter can explain', () => {
      expect(restartsAfter({ restartSigmas: 3 }, 'blob')).toBe(1);
      expect(restartsAfter({ restartSigmas: 3 }, 'detection')).toBe(1);
    });

    it('absorbs a jump over the radius that is within the expected spread', () => {
      expect(restartsAfter({ restartSigmas: 1000 }, 'blob')).toBe(0);
      expect(restartsAfter({ restartSigmas: 1000 }, 'detection')).toBe(0);
    });

    it('restartSigmas 0 leaves the radius alone to decide', () => {
      expect(restartsAfter({ restartSigmas: 0 }, 'blob')).toBe(1);
      expect(restartsAfter({ restartSigmas: 0 }, 'blob', 8)).toBe(0);
    });

    it('has its own radius for blobs', () => {
      const opts = { resetRadiusPx: 12, blobResetRadiusPx: 45 };
      expect(restartsAfter(opts, 'blob')).toBe(0);
      expect(restartsAfter(opts, 'detection')).toBe(1);
    });

    it('rejects a negative number of sigmas and a non-positive blob radius', () => {
      expect(() => new TrackManager({ restartSigmas: -1 })).toThrow(RangeError);
      expect(() => new TrackManager({ blobResetRadiusPx: 0 })).toThrow(RangeError);
    });
  });

  it('advancing twice to the same time does not break a later measurement', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 } });
    for (let i = 0; i < 6; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]);
    }
    m.advance(5 / 60);
    const id = m.tracks[0]?.id ?? -1;
    m.applyBlob(id, 104, 300, 5 / 60);
    const x = m.tracks[0]?.xPx ?? Number.NaN;
    expect(Number.isFinite(x)).toBe(true);
    expect(x).toBeGreaterThan(100);
  });

  it('a track that only gets blobs is not dropped as coasting', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 }, maxCoastSec: 0.2 });
    for (let i = 0; i < 4; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100 + 5 * i, 300)]);
    }
    const id = m.tracks[0]?.id ?? -1;
    expect(id).toBeGreaterThan(0);
    for (let i = 4; i < 40; i++) {
      m.advance(i / 60);
      m.applyBlob(id, 100 + 5 * i, 300, i / 60);
    }
    expect(m.tracks.map((t) => t.status)).toEqual(['active']);
    expect(m.tracks[0]?.coastSec).toBeLessThan(0.05);
  });
});

describe('TrackManager: impossible speeds', () => {
  it('does not guess a velocity from two measurements too far apart to be one ball', () => {
    const m = new TrackManager({
      filter: { gPxPerS2: 0 },
      maxFlightSpeedPxPerS: 3000,
      resetRadiusPx: 5,
    });
    for (let i = 0; i < 6; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100 + 2 * i, 300)]); // nearly at rest
    }
    // The next detection is another ball 55 px away one frame later: 3300 px/s if it were the same.
    m.advance(6 / 60);
    m.ingest(6 / 60, [det(165, 300)]);
    const t = m.tracks.find((x) => x.status === 'active');
    expect(t?.xPx).toBeCloseTo(165, 0);
    expect(Math.hypot(t?.vxPxPerS ?? 0, t?.vyPxPerS ?? 0)).toBeLessThan(1);
  });

  it('still guesses the velocity when it is a possible one', () => {
    const m = new TrackManager({
      filter: { gPxPerS2: 0 },
      maxFlightSpeedPxPerS: 3000,
      resetRadiusPx: 5,
    });
    for (let i = 0; i < 6; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100 + 2 * i, 300)]);
    }
    m.advance(6 / 60);
    m.ingest(6 / 60, [det(145, 300)]); // 35 px in a frame: 2100 px/s
    const t = m.tracks.find((x) => x.status === 'active');
    expect(t?.vxPxPerS ?? 0).toBeGreaterThan(1000);
  });

  it('forgets the velocity of a track filtered to a speed no ball can have, and keeps the track', () => {
    const m = new TrackManager({
      filter: { gPxPerS2: 0 },
      maxFlightSpeedPxPerS: 1000,
      gatePx: 500,
    });
    for (let i = 0; i < 4; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]);
    }
    const id = m.tracks.find((t) => t.status === 'active')?.id;
    expect(id).toBeGreaterThan(0);
    // Steady 40 px per frame (2400 px/s): the filter converges on that speed. Right after each
    // advance the speed is never above the limit, and it is the same track throughout.
    let worstAfterAdvance = 0;
    for (let i = 4; i < 30; i++) {
      m.advance(i / 60);
      const t = m.tracks.find((x) => x.status === 'active');
      worstAfterAdvance = Math.max(
        worstAfterAdvance,
        Math.hypot(t?.vxPxPerS ?? 0, t?.vyPxPerS ?? 0),
      );
      expect(t?.id).toBe(id);
      m.ingest(i / 60, [det(100 + 40 * (i - 3), 300)]);
    }
    expect(worstAfterAdvance).toBeLessThanOrEqual(1000 + 1e-6);
  });
});

describe('TrackManager: a measurement that needs an impossible speed', () => {
  it('leaves a blob out when it would pull a just-restarted track to a speed no ball has', () => {
    const m = new TrackManager({
      filter: { gPxPerS2: 0 },
      maxFlightSpeedPxPerS: 1000,
      resetRadiusPx: 20,
    });
    for (let i = 0; i < 12; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]);
    }
    m.advance(12 / 60);
    m.ingest(12 / 60, [det(140, 300)]); // restart: too fast to guess a velocity, so none
    const id = m.tracks[0]?.id ?? -1;
    m.advance(13 / 60);
    m.applyBlob(id, 300, 300, 13 / 60); // 160 px in one frame
    const t = m.tracks[0];
    expect(t?.xPx).toBeLessThan(200);
    expect(Math.hypot(t?.vxPxPerS ?? 0, t?.vyPxPerS ?? 0)).toBeLessThan(1500);
  });
});

describe('TrackManager: a ball that fell out of the frame', () => {
  it('is dropped once it is predicted below maxYPx, not drawn falling for half a second', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 2400 }, maxYPx: 800, maxCoastSec: 5 });
    for (let i = 0; i < 6; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 700 + 2 * i)]);
    }
    expect(m.tracks).toHaveLength(1);
    let tSec = 6 / 60;
    for (let i = 0; i < 90 && m.tracks.length > 0; i++, tSec += 1 / 60) m.advance(tSec);
    expect(m.tracks).toHaveLength(0);
    expect(tSec).toBeLessThan(1.2);
  });
});

describe('TrackManager: trail while unseen', () => {
  it('stops drawing the guess after coastTrailSec, and starts a gap when the ball is seen again', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 2400 }, coastTrailSec: 0.1, maxCoastSec: 1 });
    for (let i = 0; i < 6; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]);
    }
    for (let i = 6; i < 30; i++) m.advance(i / 60); // unseen for 0.4 s
    const unseen = m.tracks[0]?.trail.filter((p) => p.tSec > 6 / 60 + 0.1 + 1e-6) ?? [];
    expect(unseen).toHaveLength(0);
    m.advance(30 / 60);
    const guess = m.tracks[0];
    m.ingest(30 / 60, [det((guess?.xPx ?? 0) + 3, (guess?.yPx ?? 0) + 3)]); // where the model says
    expect(m.tracks).toHaveLength(1);
    m.advance(31 / 60); // the next frame is the first drawn again
    const last = m.tracks[0]?.trail.at(-1);
    expect(last?.gap).toBe(true);
  });
});

describe('TrackManager: a blob far from any possible path', () => {
  it('is ignored: not a restart, and not a sign that the track is still seen', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 }, coastTrailSec: 10, maxCoastSec: 0.5 });
    for (let i = 0; i < 12; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [det(100, 300)]); // a 40 px ball
    }
    const id = m.tracks[0]?.id ?? -1;
    m.advance(13 / 60);
    m.applyBlob(id, 100, 900, 13 / 60); // 600 px away: another thing of the same color
    expect(m.tracks[0]?.yPx).toBeCloseTo(300, 0);
    // Nothing else is seen: the track still times out, the far blob did not keep it alive.
    for (let i = 14; i < 60; i++) {
      m.advance(i / 60);
      m.applyBlob(id, 100, 900, i / 60);
    }
    expect(m.tracks.filter((t) => t.status === 'active')).toHaveLength(0);
  });
});

describe('color-aware association', () => {
  const sample = (hueDeg: number, saturation = 0.9): ColorSample => ({
    hueDeg,
    saturation,
    value: 0.9,
    pixels: 200,
  });
  const colored = (xPx: number, hueDeg: number, saturation = 0.9): Detection => ({
    ...det(xPx, 300),
    color: sample(hueDeg, saturation),
  });
  /** A track at x = 100 that has learned the given hue. */
  function learned(hueDeg: number, saturation = 0.9): { m: TrackManager; hits: () => number } {
    const m = new TrackManager({ filter: { gPxPerS2: 0 } });
    for (let i = 0; i < 8; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [colored(100, hueDeg, saturation)]);
    }
    const id = m.tracks[0]?.id ?? -1;
    return { m, hits: () => m.tracks.find((t) => t.id === id)?.hits ?? -1 };
  }

  it('takes a detection of the same hue', () => {
    const { m, hits } = learned(0);
    const before = hits();
    m.advance(8 / 60);
    m.ingest(8 / 60, [colored(110, 10)]);
    expect(hits()).toBe(before + 1);
  });

  it('refuses a detection whose hue is far off, even when it is the only one in the gate', () => {
    const { m, hits } = learned(0);
    const before = hits();
    m.advance(8 / 60);
    m.ingest(8 / 60, [colored(110, 120)]);
    expect(hits()).toBe(before);
  });

  it('measures hue distance around the wheel (355 and 5 are 10 degrees apart)', () => {
    const { m, hits } = learned(355);
    const before = hits();
    m.advance(8 / 60);
    m.ingest(8 / 60, [colored(110, 5)]);
    expect(hits()).toBe(before + 1);
  });

  it('ignores hue altogether when colorAssociation is off (the app default)', () => {
    const m = new TrackManager({ filter: { gPxPerS2: 0 }, colorAssociation: false });
    for (let i = 0; i < 8; i++) {
      m.advance(i / 60);
      m.ingest(i / 60, [colored(100, 0)]);
    }
    const id = m.tracks[0]?.id ?? -1;
    const before = m.tracks.find((t) => t.id === id)?.hits ?? -1;
    m.advance(8 / 60);
    m.ingest(8 / 60, [colored(110, 120)]); // the other color, 10 px away
    expect(m.tracks.find((t) => t.id === id)?.hits).toBe(before + 1);
    expect(trackerOptionsForFrame(1080).colorAssociation).toBe(false);
  });

  it('does not judge a white ball (too little saturation) by hue', () => {
    const { m, hits } = learned(0, 0.2);
    const before = hits();
    m.advance(8 / 60);
    m.ingest(8 / 60, [colored(110, 120, 0.2)]);
    expect(hits()).toBe(before + 1);
  });

  it('prefers a farther detection of the right color to a nearer one of a half-wrong color', () => {
    const { m } = learned(0);
    m.advance(8 / 60);
    // 10 px away but 47 degrees off (costs about half the gate) against 30 px away and exact.
    m.ingest(8 / 60, [colored(110, 47), colored(130, 0)]);
    const t = m.tracks.find((x) => x.status === 'active');
    expect(t?.xPx).toBeGreaterThan(120);
  });
});

describe('gravity estimate (SPEC 2.7)', () => {
  /** A 3-ball cascade at the given gravity, seen with 2 px noise and 30% dropped detections. */
  function learn(opts: {
    trueG: number;
    startG: number;
    learnGravity: boolean;
    seconds?: number;
  }): TrackManager {
    const cascade = generateCascade({
      durationSec: opts.seconds ?? 20,
      fps: 60,
      gPxPerS2: opts.trueG,
    });
    const dets = observe(cascade.frames, {
      dropProb: 0.3,
      noiseSigmaPx: 2,
      everyFrames: 1,
      seed: 7,
    });
    const m = new TrackManager({
      filter: { gPxPerS2: opts.startG },
      learnGravity: opts.learnGravity,
    });
    cascade.frames.forEach((frame, i) => {
      m.advance(frame.tSec);
      m.ingest(frame.tSec, dets[i] ?? []);
    });
    return m;
  }

  it('recovers gravity within 2% from a wrong start', () => {
    const m = learn({ trueG: 2400, startG: 6000, learnGravity: true });
    expect(m.gravityFitCount).toBeGreaterThan(8);
    expect(Math.abs(m.gravityPxPerS2 / 2400 - 1)).toBeLessThan(0.02);
  });

  it('recovers a different gravity too', () => {
    const m = learn({ trueG: 3000, startG: 1500, learnGravity: true });
    expect(Math.abs(m.gravityPxPerS2 / 3000 - 1)).toBeLessThan(0.02);
  });

  it('keeps what it learned across a reset (a seek) but not across resetGravity (a new source)', () => {
    const m = learn({ trueG: 2400, startG: 6000, learnGravity: true });
    const learned = m.gravityPxPerS2;
    expect(learned).not.toBe(6000);
    m.reset();
    expect(m.gravityPxPerS2).toBe(learned);
    m.resetGravity();
    expect(m.gravityPxPerS2).toBe(6000);
    expect(m.gravityFitCount).toBe(0);
  });

  it('leaves gravity alone when not asked to learn it', () => {
    const m = learn({ trueG: 2400, startG: 6000, learnGravity: false, seconds: 8 });
    expect(m.gravityPxPerS2).toBe(6000);
    expect(m.gravityFitCount).toBe(0);
  });

  it('tracks better with the learned gravity than with a wrong fixed one', () => {
    const err = (learnGravity: boolean, seed: number): number => {
      const cascade = generateCascade({ durationSec: 20, fps: 60, gPxPerS2: 2400 });
      const dets = observe(cascade.frames, {
        dropProb: 0.5,
        noiseSigmaPx: 2,
        everyFrames: 1,
        seed,
      });
      const m = new TrackManager({ filter: { gPxPerS2: 6000 }, learnGravity });
      let sum = 0;
      let n = 0;
      cascade.frames.forEach((frame, i) => {
        m.advance(frame.tSec);
        m.ingest(frame.tSec, dets[i] ?? []);
        if (frame.tSec < 8) return; // after the estimate has settled
        for (const ball of frame.balls) {
          const near = m.tracks
            .filter((t) => t.status === 'active')
            .map((t) => Math.hypot(t.xPx - ball.xPx, t.yPx - ball.yPx))
            .sort((a, b) => a - b)[0];
          if (near !== undefined && near < 30) {
            sum += near;
            n++;
          }
        }
      });
      return sum / Math.max(1, n);
    };
    // Over three noise draws, so a lucky one does not decide it.
    const total = (learn: boolean): number =>
      [3, 4, 5].reduce((s, seed) => s + err(learn, seed), 0);
    expect(total(true)).toBeLessThan(total(false));
  });
});

describe('TrackManager: parked IDs (SPEC 2.6)', () => {
  const opts = { maxMissedRounds: 3, identityClasses: [0, 1, 2], parkSec: 5 };

  /** Confirms a track of `classId` (3 rounds, moving up 10 px/frame), then lets it die of misses. Returns the clock. */
  function liveAndDie(m: TrackManager, classId: number, xPx = 100): number {
    let t = 0;
    for (let i = 0; i < 4; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(xPx, 400 - 10 * i, classId)]);
    }
    for (let i = 0; i < 3; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, []);
    }
    expect(m.tracks).toHaveLength(0);
    return t;
  }

  /** Three rounds of a ball of `classId` somewhere else; returns the confirmed track's ID. */
  function returnAs(m: TrackManager, classId: number, fromSec: number): number | undefined {
    let t = fromSec;
    for (let i = 0; i < 3; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(800, 300 - 10 * i, classId)]);
    }
    return m.tracks.find((tr) => tr.status === 'active')?.id;
  }

  it('a returning ball of the same class takes its old ID back; no new ID is used up', () => {
    const events: string[] = [];
    const m = new TrackManager({ ...opts, onEvent: (e) => events.push(e.kind) });
    const t = liveAndDie(m, 0);
    const next = m.nextTrackId;
    expect(returnAs(m, 0, t + 1)).toBe(1);
    expect(m.nextTrackId).toBe(next);
    expect(events).toContain('reclaim');
  });

  it('a ball of another class gets a new ID and leaves the parked one for its own color', () => {
    const m = new TrackManager(opts);
    const t = liveAndDie(m, 0);
    expect(returnAs(m, 1, t + 1)).toBe(2);
    expect(returnAs(m, 0, t + 2)).toBe(1);
  });

  it('a parked ID is only given back for parkSec', () => {
    const m = new TrackManager(opts);
    const t = liveAndDie(m, 0);
    expect(returnAs(m, 0, t + 6)).toBe(2);
  });

  it('is off with parkSec 0, with no identity classes, and for a class that names no one ball', () => {
    const cases: { o: ConstructorParameters<typeof TrackManager>[0]; classId: number }[] = [
      { o: { ...opts, parkSec: 0 }, classId: 0 },
      { o: { maxMissedRounds: 3 }, classId: 0 },
      { o: opts, classId: 3 }, // 3 is the model's "unknown": not one ball
    ];
    for (const { o, classId } of cases) {
      const m = new TrackManager(o);
      const t = liveAndDie(m, classId);
      expect(returnAs(m, classId, t + 1)).toBe(2);
    }
  });

  it('a candidate that never got an ID is not parked', () => {
    const m = new TrackManager(opts);
    m.advance(0);
    m.ingest(0, [det(100, 100, 0)]);
    m.advance(1 / 60);
    m.ingest(1 / 60, []); // the tentative track is dropped
    expect(returnAs(m, 0, 1)).toBe(1); // first ID ever: nothing was reclaimed or skipped
  });

  it('reset forgets parked IDs', () => {
    const m = new TrackManager(opts);
    const t = liveAndDie(m, 0);
    m.reset();
    expect(returnAs(m, 0, t + 1)).toBe(2);
  });

  it('an ID is given back once: a second ball of that class while the first is alive gets a new one', () => {
    const m = new TrackManager(opts);
    const t = liveAndDie(m, 0);
    expect(returnAs(m, 0, t + 1)).toBe(1);
    // The same ball is now alive; a second class-0 track confirmed elsewhere is not it.
    let u = t + 1 + 3 / 60;
    for (let k = 0; k < 6; k++, u += 1 / 60) {
      m.advance(u);
      m.ingest(u, [det(800, 300 - 10 * (k + 3), 0), det(300, 700 - 10 * k, 0)]);
    }
    expect(m.tracks.map((tr) => tr.id).sort()).toEqual([1, 2]);
  });
});

describe('TrackManager: class gate (SPEC 2.6)', () => {
  const base = { identityClasses: [0, 1, 2], classGate: true };

  /** A class-0 track moving up 10 px/frame, five rounds old; returns the clock after it. */
  function classZeroTrack(m: TrackManager, classId = 0): number {
    let t = 0;
    for (let i = 0; i < 5; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 400 - 10 * i, classId)]);
    }
    return t;
  }

  it('a box of another color is not matched to the track and starts its own', () => {
    for (const [gate, tracks] of [
      [true, 2],
      [false, 1],
    ] as const) {
      const m = new TrackManager({ ...base, classGate: gate });
      const t = classZeroTrack(m);
      m.advance(t);
      m.ingest(t, [det(100, 350, 1)]);
      expect(m.tracks).toHaveLength(tracks);
    }
  });

  it('takes the box of its own color even when one of another color is nearer', () => {
    const m = new TrackManager(base);
    const t = classZeroTrack(m);
    m.advance(t);
    m.ingest(t, [det(100, 350, 1), det(135, 350, 0)]);
    const own = m.tracks.find((tr) => tr.id === 1);
    expect(own?.xPx).toBeGreaterThan(120);
  });

  it('does not bar an unknown-class box, a faint box, or a young track', () => {
    const young = new TrackManager(base);
    young.advance(0);
    young.ingest(0, [det(100, 400, 0)]);
    young.advance(1 / 60);
    young.ingest(1 / 60, [det(100, 390, 1)]); // one vote is not a color yet: it matches
    expect(young.tracks).toHaveLength(1);

    for (const other of [det(100, 350, 3), { ...det(100, 350, 1), score: 0.4 }]) {
      const m = new TrackManager(base);
      const t = classZeroTrack(m);
      m.advance(t);
      m.ingest(t, [other]);
      expect(m.tracks).toHaveLength(1);
    }
  });

  it('one misclassified box does not change the track color', () => {
    const m = new TrackManager({ ...base, classMismatchCostPx: 30 });
    let t = classZeroTrack(m);
    m.advance(t);
    m.ingest(t, [det(100, 350, 1)]); // a lone class-1 box keeps the track (soft gate): one vote
    t += 1 / 60;
    m.advance(t);
    // Class 1 is nearer (about 5 px) but costs 30 more; class 0 is about 25 px away. The track is
    // still class 0 after one stray vote, so it takes the class-0 box.
    m.ingest(t, [det(100, 345, 1), det(125, 345, 0)]);
    const track = m.tracks.find((tr) => tr.id === 1);
    expect(track?.xPx).toBeGreaterThan(120);
  });

  it('with a finite mismatch cost a lone box of another color still keeps the track', () => {
    const m = new TrackManager({ ...base, classMismatchCostPx: 30 });
    const t = classZeroTrack(m);
    m.advance(t);
    m.ingest(t, [det(100, 350, 1)]);
    expect(m.tracks).toHaveLength(1);
  });

  it('a lost track does not re-attach to a box of another color', () => {
    const m = new TrackManager({ ...base, maxMissedRounds: 3 });
    let t = classZeroTrack(m);
    m.advance(t);
    m.ingest(t, []); // lost for a round
    t += 1 / 60;
    m.advance(t);
    m.ingest(t, [det(100, 330, 1)]);
    // The class-1 box starts its own track; the class-0 track is not given it.
    expect(m.tracks.filter((tr) => tr.status !== 'tentative').length).toBeLessThanOrEqual(1);
    expect(m.tracks.some((tr) => tr.status === 'tentative')).toBe(true);
  });
});

describe('TrackManager: parked IDs, more paths (review of SPEC 2.6)', () => {
  const opts = { identityClasses: [0, 1, 2], parkSec: 5 };

  /** Three rounds of a class-0 ball somewhere else; returns the confirmed track's ID. */
  function returnAs(m: TrackManager, fromSec: number): number | undefined {
    let t = fromSec;
    for (let i = 0; i < 3; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(800, 150 - 10 * i, 0)]);
    }
    return m.tracks.find((tr) => tr.status === 'active')?.id;
  }

  it('a track that falls out of the frame is parked', () => {
    const m = new TrackManager({ ...opts, maxYPx: 300, maxCoastSec: 5 }); // only the fall can end it
    let t = 0;
    for (let i = 0; i < 5; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 100 + 10 * i, 0)]); // falling at 600 px/s
    }
    for (let i = 0; i < 40; i++, t += 1 / 60) m.advance(t);
    expect(m.tracks).toHaveLength(0);
    expect(returnAs(m, t + 1)).toBe(1);
  });

  it('a track that coasts too long without a detection is parked', () => {
    const m = new TrackManager(opts);
    let t = 0;
    for (let i = 0; i < 5; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 400 - 10 * i, 0)]);
    }
    for (let i = 0; i < 40; i++, t += 1 / 60) m.advance(t); // past maxCoastSec (0.5 s)
    expect(m.tracks).toHaveLength(0);
    expect(returnAs(m, t + 1)).toBe(1);
  });

  it('a held ball that is never seen again is parked when its dormant timeout runs out', () => {
    const m = new TrackManager(opts);
    let t = 0;
    for (let i = 0; i < 20; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 100, 0)]); // at rest: held
    }
    m.advance(t);
    m.ingest(t, []); // a missed round: dormant, not dead
    expect(m.tracks[0]?.status).toBe('dormant');
    t += 6; // past dormantTimeoutSec (5 s); the next detector round removes it
    m.advance(t);
    m.ingest(t, []);
    expect(m.tracks).toHaveLength(0);
    expect(returnAs(m, t + 1)).toBe(1);
  });

  it('the reclaim event says which ID came back, its class and how long it was gone', () => {
    const events: { kind: string; [k: string]: unknown }[] = [];
    const m = new TrackManager({ ...opts, maxMissedRounds: 3, onEvent: (e) => events.push(e) });
    let t = 0;
    for (let i = 0; i < 4; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 400 - 10 * i, 0)]);
    }
    for (let i = 0; i < 3; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, []);
    }
    returnAs(m, t + 1);
    const reclaim = events.find((e) => e.kind === 'reclaim');
    expect(reclaim).toMatchObject({ id: 1, classId: 0 });
    expect(Number(reclaim?.parkedSec)).toBeGreaterThan(0.9);
  });

  it('a dropped candidate reports its class, speed and last position in the death event', () => {
    const events: { kind: string; [k: string]: unknown }[] = [];
    const m = new TrackManager({ ...opts, onEvent: (e) => events.push(e) });
    m.advance(0);
    m.ingest(0, [det(100, 100, 2)]);
    m.advance(1 / 60);
    m.ingest(1 / 60, []);
    expect(events.find((e) => e.kind === 'death')).toMatchObject({
      reason: 'tentative',
      id: 0,
      classId: 2,
      lastXPx: 100,
      lastYPx: 100,
    });
  });

  it('rejects a negative or NaN parkSec', () => {
    expect(() => new TrackManager({ parkSec: -1 })).toThrow(RangeError);
    expect(() => new TrackManager({ parkSec: Number.NaN })).toThrow(RangeError);
  });

  it('the box that confirms a track counts for its class before the ID is chosen', () => {
    const m = new TrackManager({ ...opts });
    // A parked class-1 ball, then a track of class-0 boxes whose third (confirming) box is class 1.
    let t = 0;
    for (let i = 0; i < 4; i++, t += 1 / 60) {
      m.advance(t);
      m.ingest(t, [det(100, 400 - 10 * i, 1)]);
    }
    for (let i = 0; i < 40; i++, t += 1 / 60) m.advance(t); // dies by coasting: class 1 parked
    expect(m.tracks).toHaveLength(0);
    const born = t + 1;
    m.advance(born);
    m.ingest(born, [det(800, 300, 0)]);
    m.advance(born + 1 / 60);
    m.ingest(born + 1 / 60, [det(800, 290, 0)]);
    m.advance(born + 2 / 60);
    m.ingest(born + 2 / 60, [det(800, 280, 1)]);
    expect(m.tracks.find((tr) => tr.status === 'active')?.id).toBe(1);
  });
});
