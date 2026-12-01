/**
 * Synthetic juggling trajectories (SPEC 2.1): an N-ball cascade with exact ground truth, so the
 * tracker and peak detector can be tested in public without private footage (D12). Pure.
 *
 * Coordinates are unmirrored video pixels, y down, so gravity is a positive `gPxPerS2` and a
 * ball's apex is its smallest y. Each throw leaves one hand and lands in the other (a cascade
 * has an odd ball count, so the next throw is from the hand that caught). The throw is a
 * parabola from hand height back to hand height: the apex is exactly halfway in time and
 * x, `gPxPerS2 * flightSec² / 8` above the hands.
 *
 * Simplification: a held ball sits at its hand's point (no stacking), and before the first
 * throw ball i waits in hand i % 2, so two balls share a hand at the very start.
 */
import { ballColorNames } from '../../src/detect/models';
import type { Detection } from '../../src/detect/types';

export type BallColor = (typeof ballColorNames)[number];

export interface CascadeOptions {
  /** Odd, at least 3 (a cascade). Default 3. */
  balls?: number;
  /** Gravity in video pixels per second squared. Default 2400. */
  gPxPerS2?: number;
  /** Frames per second of the sampled frames. Default 60. */
  fps?: number;
  /** Length of the run. Default 10 s. */
  durationSec?: number;
  /** Time between throws. Default 0.28 s. */
  beatSec?: number;
  /** How long a ball is held between catch and throw, in beats (0 ≤ dwell < balls). Default 0.4. */
  dwellBeats?: number;
  /** Distance between the hands. Default 300 px. */
  handSeparationPx?: number;
  /** x of the point between the hands. Default 640. */
  centerXPx?: number;
  /** y of the hands. Default 500. */
  handYPx?: number;
  /** One color per ball, cycling red, green, blue by default. */
  colors?: readonly BallColor[];
}

export interface BallState {
  id: number;
  color: BallColor;
  xPx: number;
  yPx: number;
  /** In the air (not held in a hand). */
  inFlight: boolean;
}

export interface SynthFrame {
  index: number;
  tSec: number;
  balls: BallState[];
}

/** One apex: the exact, analytic peak of a throw. */
export interface Peak {
  ballId: number;
  tSec: number;
  xPx: number;
  yPx: number;
}

export interface Cascade {
  options: Required<CascadeOptions>;
  /** Time one throw spends in the air. */
  flightSec: number;
  frames: SynthFrame[];
  /** Every apex inside the run, by time. */
  peaks: Peak[];
  /** Where ball `id` is at `tSec`. */
  stateAt(id: number, tSec: number): BallState;
}

const defaultColors: readonly BallColor[] = ['red', 'green', 'blue'];

function withDefaults(opts: CascadeOptions): Required<CascadeOptions> {
  const balls = opts.balls ?? 3;
  const o: Required<CascadeOptions> = {
    balls,
    gPxPerS2: opts.gPxPerS2 ?? 2400,
    fps: opts.fps ?? 60,
    durationSec: opts.durationSec ?? 10,
    beatSec: opts.beatSec ?? 0.28,
    dwellBeats: opts.dwellBeats ?? 0.4,
    handSeparationPx: opts.handSeparationPx ?? 300,
    centerXPx: opts.centerXPx ?? 640,
    handYPx: opts.handYPx ?? 500,
    colors:
      opts.colors ?? Array.from({ length: balls }, (_, i) => defaultColors[i % 3] ?? 'unknown'),
  };
  if (!Number.isInteger(balls) || balls < 3 || balls % 2 === 0) {
    throw new RangeError(`a cascade needs an odd ball count of at least 3, got ${String(balls)}`);
  }
  if (o.colors.length !== balls) throw new RangeError('colors needs one entry per ball');
  for (const [name, value] of [
    ['gPxPerS2', o.gPxPerS2],
    ['fps', o.fps],
    ['durationSec', o.durationSec],
    ['beatSec', o.beatSec],
  ] as const) {
    if (!(value > 0)) throw new RangeError(`${name} must be positive, got ${String(value)}`);
  }
  if (!(o.dwellBeats >= 0 && o.dwellBeats < balls)) {
    throw new RangeError(
      `dwellBeats must be in [0, ${String(balls)}), got ${String(o.dwellBeats)}`,
    );
  }
  return o;
}

export function generateCascade(opts: CascadeOptions = {}): Cascade {
  const o = withDefaults(opts);
  const flightSec = (o.balls - o.dwellBeats) * o.beatSec;
  const periodSec = o.balls * o.beatSec; // one ball's time between throws
  const handX = (hand: number): number =>
    o.centerXPx + (hand === 0 ? -o.handSeparationPx / 2 : o.handSeparationPx / 2);
  const vy0 = (-o.gPxPerS2 * flightSec) / 2; // up (negative y), so it returns to hand height

  const colorOf = (id: number): BallColor => o.colors[id] ?? 'unknown';

  function stateAt(id: number, tSec: number): BallState {
    const color = colorOf(id);
    const firstThrowSec = id * o.beatSec;
    if (tSec < firstThrowSec) {
      return { id, color, xPx: handX(id % 2), yPx: o.handYPx, inFlight: false };
    }
    const m = Math.floor((tSec - firstThrowSec) / periodSec);
    const throwSec = firstThrowSec + m * periodSec;
    const hand = (id + m * o.balls) % 2;
    const dt = tSec - throwSec;
    if (dt >= flightSec) {
      return { id, color, xPx: handX(1 - hand), yPx: o.handYPx, inFlight: false };
    }
    const u = dt / flightSec;
    return {
      id,
      color,
      xPx: handX(hand) + u * (handX(1 - hand) - handX(hand)),
      yPx: o.handYPx + vy0 * dt + 0.5 * o.gPxPerS2 * dt * dt,
      inFlight: true,
    };
  }

  const frameCount = Math.floor(o.durationSec * o.fps) + 1;
  const frames: SynthFrame[] = Array.from({ length: frameCount }, (_, index) => {
    const tSec = index / o.fps;
    return { index, tSec, balls: Array.from({ length: o.balls }, (_, id) => stateAt(id, tSec)) };
  });

  const peaks: Peak[] = [];
  for (let id = 0; id < o.balls; id++) {
    for (let m = 0; ; m++) {
      const throwSec = id * o.beatSec + m * periodSec;
      const tSec = throwSec + flightSec / 2;
      if (tSec > o.durationSec) break;
      const hand = (id + m * o.balls) % 2;
      peaks.push({
        ballId: id,
        tSec,
        xPx: (handX(hand) + handX(1 - hand)) / 2,
        yPx: o.handYPx - (o.gPxPerS2 * flightSec * flightSec) / 8,
      });
    }
  }
  peaks.sort((a, b) => a.tSec - b.tSec || a.ballId - b.ballId);

  return { options: o, flightSec, frames, peaks, stateAt };
}

export interface ObserveOptions {
  /** Gaussian noise on each box center, per axis. Default 0. */
  noiseSigmaPx?: number;
  /** Chance each detection is missed. Default 0. */
  dropProb?: number;
  /** The detector only runs on every Nth frame (SPEC 1.5). Default 1. */
  everyFrames?: number;
  /** Box half-size. Default 10 px. */
  ballRadiusPx?: number;
  /** Also detect held balls (the real model does when a ball is visible in a hand). Default true. */
  detectHeld?: boolean;
  /** Seed for the noise and drops, so a test run is repeatable. Default 1. */
  seed?: number;
}

/** Deterministic uniform [0, 1) generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * What a detector would report for each frame: boxes with noise, dropped detections and a
 * lower cadence. `result[i]` belongs to `frames[i]`; frames the detector skips are empty.
 */
export function observe(frames: readonly SynthFrame[], opts: ObserveOptions = {}): Detection[][] {
  const sigma = opts.noiseSigmaPx ?? 0;
  const dropProb = opts.dropProb ?? 0;
  const every = opts.everyFrames ?? 1;
  const r = opts.ballRadiusPx ?? 10;
  const detectHeld = opts.detectHeld ?? true;
  const random = seededRandom(opts.seed ?? 1);
  const gaussian = (): number =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  if (!Number.isInteger(every) || every < 1)
    throw new RangeError('everyFrames must be an integer ≥ 1');
  if (!(dropProb >= 0 && dropProb <= 1)) throw new RangeError('dropProb must be in [0, 1]');

  return frames.map((frame) => {
    if (frame.index % every !== 0) return [];
    const out: Detection[] = [];
    for (const ball of frame.balls) {
      if (!ball.inFlight && !detectHeld) continue;
      if (random() < dropProb) continue;
      const x = ball.xPx + sigma * gaussian();
      const y = ball.yPx + sigma * gaussian();
      out.push({
        box: { x1: x - r, y1: y - r, x2: x + r, y2: y + r },
        score: 0.9,
        classId: ballColorNames.indexOf(ball.color),
      });
    }
    return out;
  });
}
