/**
 * Detector-only track manager (SPEC 2.3). Pure: no DOM, no clock; time is the frame's
 * `mediaTime` in seconds.
 *
 * Two calls drive it, in time order:
 * - `advance(tSec)` moves every track to the frame at `tSec` (called for each presented frame);
 * - `ingest(detTSec, detections)` is one detector round, for the frame at `detTSec`, which may
 *   be a few frames older than the manager's current time (inference latency).
 *
 * Lifecycle: a detection that matches nothing starts a *tentative* track; a second matched round
 * confirms it (*active*); a tentative track that misses a round is dropped. An active track that
 * misses `maxMissedRounds` rounds in a row dies. An active track that misses a round while slow
 * (a ball resting in a hand, where a gravity model is wrong) turns *dormant*: it stops moving and
 * waits up to `dormantTimeoutSec`, and re-activates when a detection appears within
 * `dormantGatePx` of it, plus 900 px/s of the time it was unseen, up to 0.4 s (it may have been thrown). Association is the Hungarian algorithm on the distance between each
 * detection and the track's position at the detection's time, gated by `gatePx`.
 */
import type { Detection } from '../detect/types';
import { assign } from './hungarian';
import { ColorLearner, hueDistanceDeg } from './color';
import type { RoiRegion } from './roiSearch';
import type { ColorSample } from '../detect/types';
import { GravityKalman, type GravityKalmanOptions, type KalmanSnapshot } from './gravityKalman';
import {
  fitGravity,
  GravityEstimator,
  type FlightSample,
  type GravityEstimatorOptions,
  type GravityFitOptions,
} from './gravityEstimate';

/** One measurement of a ball's center, kept so it can be replayed. */
interface Measurement {
  xPx: number;
  yPx: number;
  /** Undefined: the filter's default measurement noise. */
  sigmaPx: number | undefined;
}

/** The filter at one frame: the state before any measurement of that frame, then those. */
interface HistoryEntry {
  tSec: number;
  snap: KalmanSnapshot;
  meas: Measurement[];
}

export type TrackStatus = 'tentative' | 'active' | 'dormant';

export interface TrackManagerOptions {
  /** Max distance between a detection and a track's predicted position. Default 60 px. */
  gatePx?: number;
  /** Same gate for a dormant track. Default 80 px. */
  dormantGatePx?: number;
  /** Detector rounds in a row an active track may miss before it dies. Default 10. */
  maxMissedRounds?: number;
  /** A detection scoring below this may continue a track but not start one. Default 0.5. */
  minBirthScore?: number;
  /** Matched rounds that confirm a tentative track (and give it an ID). Default 3. */
  confirmHits?: number;
  /** Below this speed, a track that missed a round goes dormant instead of dying. Default 150 px/s. */
  heldSpeedPxPerS?: number;
  /** How long a dormant track is kept. Default 5 s. */
  dormantTimeoutSec?: number;
  /** An active or tentative track without a detection for this long is dropped (or goes dormant if held). Default 0.5 s. */
  maxCoastSec?: number;
  /** A track unseen for longer than this (s) stops extending its trail: the guess is not drawn. Default 0.2. */
  coastTrailSec?: number;
  /**
   * A color-search blob farther than this many ball sizes from the track's predicted path is
   * ignored: it is another thing of the same color, not a ball that left its path. Default 2.5.
   */
  blobReachSizes?: number;
  /**
   * Color-aware association (SPEC 2.6). A detection whose color differs from the track's by more
   * than `colorRejectHueDeg` (default 70°) is another ball and is not matched to it; between
   * `colorFreeHueDeg` (25°) and that, the cost grows up to one gate. Only for tracks with at least
   * 3 color samples and detections that have a color. Set `colorRejectHueDeg` to 180 to switch off.
   */
  colorFreeHueDeg?: number;
  /**
   * Use the hue term at all (association and re-attaching a lost track). Default true for the
   * class; `trackerOptionsForFrame` turns it off: the hue of a box is unreliable on some clips
   * (all of G3 reads about 149°), and with it on G3 kept one ID per color for 52-70% of the clip
   * against 85-87% with it off (SPEC 2.6).
   */
  colorAssociation?: boolean;
  colorRejectHueDeg?: number;
  /** Called for each restart, ignored blob, birth and death, for the track log. */
  onEvent?: (event: TrackEvent) => void;
  /** Fastest plausible ball, for the gate of a held ball. Default 2200 px/s (720 px high frame). */
  maxSpeedPxPerS?: number;
  /**
   * Fastest a ball can fly (a throw from the bottom of the frame to its top and a bit more is
   * about 5 frame heights per second). A restart does not guess a velocity beyond it (two
   * measurements of different balls would make one up), and a track filtered beyond it
   * has its velocity forgotten. Default 3300 px/s (720 px high frame).
   */
  maxFlightSpeedPxPerS?: number;
  /**
   * A track predicted to be falling below this y (a bit beyond the frame's bottom edge) is
   * dropped: a ball that fell out of sight is not coming back, and its coasting prediction would
   * draw a line far below the frame. Default: no limit.
   */
  maxYPx?: number;
  /** How fast the reach of a dormant track grows while it is unseen. Default 900 px/s (720 px high frame). */
  reachSpeedPxPerS?: number;
  /** Uncertainty of the velocity guessed when a filter restarts. Default 400 px/s (720 px high frame). */
  restartVelocitySigmaPxPerS?: number;
  /**
   * Class ids that each name one ball (the ball-color model's red, green and blue: 0, 1, 2).
   * Only these let a returning ball take back its old ID (see `parkSec`). Default none.
   */
  identityClasses?: readonly number[];
  /**
   * Class gate (SPEC 2.6): a detection of a different identity class than the track's (its
   * majority class, once it has about 3 votes and 70% of them) is not matched to it, in the normal
   * pass and when a lost track looks for its ball. Only boxes scoring at least `classVetoScore`
   * count; a box of no identity class (unknown) never vetoes. Needs `identityClasses`. Off unless set here; `trackerOptionsForFrame` turns it on
   * (the app default since 2026-12-03). A track without a majority class yet is not gated.
   */
  classGate?: boolean;
  /** Lowest box score whose class is believed by the class gate. Default 0.5. */
  classVetoScore?: number;
  /**
   * What a class mismatch costs in the gate, in px added to the match distance. Infinity (the
   * default) forbids the match; a finite value only prefers a box of the track's own class, and a
   * lone box of another class can still keep the track.
   */
  classMismatchCostPx?: number;
  /**
   * A confirmed track of an identity class that dies (it fell out of the frame, was lost, or a
   * held ball was never seen again) is parked for this many seconds; the next track of the same
   * class that gets confirmed takes its ID instead of a new one. 0 turns it off. Default 5.
   */
  parkSec?: number;
  /** The first ID to hand out, to keep counting up across a new manager. Default 1. */
  firstId?: number;
  /** Farthest a lost track may re-attach to a detection from where it was last seen. Default 6 × dormantGatePx. */
  maxReachPx?: number;
  /** A track whose detections stay within this radius for `holdWindowSec` is held. Default 5 px. */
  holdRadiusPx?: number;
  /** A matched detection farther than this from the prediction means the motion model broke (a throw, a catch): the filter restarts on it. Default 12 px. */
  resetRadiusPx?: number;
  /** Like `resetRadiusPx`, for a color-search blob (they jitter more than detections). Default = `resetRadiusPx`. */
  blobResetRadiusPx?: number;
  /**
   * A measurement also has to be this many standard deviations (the filter's position spread plus
   * the measurement's) off the prediction to restart the filter; a smaller jump is an ordinary
   * update. 0 turns this off (the radius alone decides). Default 3.
   */
  restartSigmas?: number;
  /** A filter restart that moves the ring farther than this breaks the trail line. Default 100 px (720 px high frame). */
  trailBreakPx?: number;
  /** See `holdRadiusPx`. Default 0.15 s. */
  holdWindowSec?: number;
  /** Seconds of positions kept in a track's trail. Default 1 s. */
  trailSec?: number;
  /** Std. dev. of a position found by the ROI blob finder (SPEC 2.5). Default 3 px (720 px high frame). */
  roiSigmaPx?: number;
  /** Options of every track's filter. */
  filter?: GravityKalmanOptions;
  /**
   * Fit gravity from completed flights and feed the estimate back into every filter (SPEC 2.7).
   * `filter.gPxPerS2` is the starting value. Default false.
   */
  learnGravity?: boolean;
  /** How a window of heights is fitted when `learnGravity` is on. */
  gravityFit?: GravityFitOptions;
  /** Length of the window of recent heights that is fitted. Default 0.35 s. */
  gravityWindowSec?: number;
  /** Fit at most this often per track. Default 0.1 s. */
  gravityEverySec?: number;
  /** How the fits are combined when `learnGravity` is on. */
  gravityEstimate?: GravityEstimatorOptions;
}

export interface TrailPoint {
  tSec: number;
  xPx: number;
  yPx: number;
  /** The filter restarted here (a throw, a catch, a jump): do not draw a line from the previous point. */
  gap?: boolean;
}

/** Why a filter restarted. */
export type RestartCause = 'blob' | 'detection' | 'dormant' | 'speed';

/** Something the tracker decided, for the track log (`onEvent`). Times are media seconds. */
export type TrackEvent =
  | {
      kind: 'restart';
      cause: RestartCause;
      nowSec: number;
      /** The frame the measurement is of. */
      tSec: number;
      id: number;
      fromXPx: number;
      fromYPx: number;
      toXPx: number;
      toYPx: number;
      vxPxPerS: number;
      vyPxPerS: number;
      /** True when the restart guessed a velocity from the previous measurement. */
      guessedVelocity: boolean;
    }
  | {
      kind: 'blobIgnored';
      reason: 'reach' | 'speed';
      nowSec: number;
      tSec: number;
      id: number;
      xPx: number;
      yPx: number;
      offPathPx: number;
    }
  | { kind: 'birth'; nowSec: number; xPx: number; yPx: number; classId: number }
  | {
      /** A newly confirmed track took the ID of a parked one of the same class. */
      kind: 'reclaim';
      nowSec: number;
      id: number;
      classId: number;
      /** How long the old track had been gone. */
      parkedSec: number;
    }
  | {
      kind: 'death';
      /**
       * coast: no detection or blob for too long; fell: predicted off the bottom; tentative: a
       * candidate that missed a round (not confirmed, so it never had an ID: id is 0);
       * missed: an active track that missed maxMissedRounds rounds; dormant: a held ball unseen
       * for dormantTimeoutSec.
       */
      reason: 'coast' | 'fell' | 'tentative' | 'missed' | 'dormant';
      nowSec: number;
      id: number;
      xPx: number;
      yPx: number;
      /** The class of the last matched box, and the speed when it died. */
      classId: number;
      speedPxPerS: number;
      /** Seconds since a detection or blob last matched it, and where that was. */
      unseenSec: number;
      lastXPx: number;
      lastYPx: number;
    };

export interface Track {
  /** 0 while tentative; a confirmed track keeps its ID for life. */
  readonly id: number;
  readonly status: TrackStatus;
  /** Class of the last matched detection. */
  readonly classId: number;
  readonly xPx: number;
  readonly yPx: number;
  readonly vxPxPerS: number;
  readonly vyPxPerS: number;
  /** The ball's LED color learned from its detection boxes, or null before any sample. */
  readonly color: ColorSample | null;
  /** Matched rounds since the filter last restarted (its velocity is a guess until about 3). */
  readonly sinceRestart: number;
  /** Detector rounds that matched this track. */
  readonly hits: number;
  /** Rounds missed in a row. */
  readonly missedRounds: number;
  /** Seconds since the last matched detection: a large value means the position is only a prediction. */
  readonly coastSec: number;
  /** Filtered positions at the last frames. */
  readonly trail: readonly TrailPoint[];
  /** The ball's size in the frame: a running average of its matched boxes' longer side. */
  readonly sizePx: number;
}

interface InternalTrack {
  id: number;
  status: TrackStatus | 'dead';
  classId: number;
  /** Decayed count of the identity class of each matched box: the track's color class. */
  classVotes: Map<number, number>;
  kf: GravityKalman;
  /** Learns the LED color from the boxes matched to this track. */
  color: ColorLearner;
  /** The filter state at each recent frame, to apply a late detection at its own time. */
  history: HistoryEntry[];
  /** Time the filter state is at. */
  tSec: number;
  /** Time of the last matched detection (frozen state's time when dormant). */
  lastHitSec: number;
  /** Time of the last position found by the ROI blob finder (SPEC 2.5); -Infinity if none. */
  lastBlobSec: number;
  /** Size of the ball in the frame: a running average of its matched boxes' longer side. */
  sizePx: number;
  hits: number;
  missedRounds: number;
  trail: TrailPoint[];
  /** The next trail point starts a new stroke (the filter restarted since the last one). */
  trailGap: boolean;
  /** Matched detections of the last `holdWindowSec`, to tell a ball at rest in a hand. */
  recent: TrailPoint[];
  /** At rest: the free-flight model is switched off. */
  held: boolean;
  /** Matched rounds since the filter last restarted: its velocity is unknown at first, so the
   * prediction is poor and a large miss then does not mean the model broke. */
  sinceRestart: number;
  /** The last measurement, a matched detection or a blob: where a restart guesses velocity from. */
  lastMeasSec: number;
  lastMeasXPx: number;
  lastMeasYPx: number;
  /** Last matched detection. */
  lastXPx: number;
  lastYPx: number;
  /** The most recent measured heights (`gravityWindowSec`), for the gravity fit. */
  flight: FlightSample[];
  /** Time of the newest sample at the last gravity fit. */
  lastFitSec: number;
}

function boxSizePx(d: Detection): number {
  return Math.max(d.box.x2 - d.box.x1, d.box.y2 - d.box.y1);
}

function centerOf(d: Detection): { xPx: number; yPx: number } {
  return { xPx: (d.box.x1 + d.box.x2) / 2, yPx: (d.box.y1 + d.box.y2) / 2 };
}

export class TrackManager {
  private readonly gatePx: number;
  private readonly dormantGatePx: number;
  private readonly maxMissedRounds: number;
  private readonly minBirthScore: number;
  private readonly confirmHits: number;
  private readonly heldSpeedPxPerS: number;
  private readonly dormantTimeoutSec: number;
  private readonly maxCoastSec: number;
  private readonly coastTrailSec: number;
  private readonly blobReachSizes: number;
  private readonly colorFreeHueDeg: number;
  private readonly colorAssociation: boolean;
  private readonly colorRejectHueDeg: number;
  private readonly onEvent: ((event: TrackEvent) => void) | undefined;
  private readonly maxSpeedPxPerS: number;
  private readonly reachSpeedPxPerS: number;
  private readonly maxFlightSpeedPxPerS: number;
  private readonly maxYPx: number;
  private readonly restartVelocitySigmaPxPerS: number;
  private nextId: number;
  private readonly identityClasses: ReadonlySet<number>;
  private readonly parkSec: number;
  private readonly classGate: boolean;
  private readonly classVetoScore: number;
  private readonly classMismatchCostPx: number;
  /** Dead confirmed tracks whose ID a returning ball of the same class may take back. */
  private parked: { id: number; classId: number; sinceSec: number }[] = [];
  private readonly maxReachPx: number;
  private readonly trailSec: number;
  private readonly holdRadiusPx: number;
  private readonly holdWindowSec: number;
  private readonly resetRadiusPx: number;
  private readonly blobResetRadiusPx: number;
  private readonly restartSigmas: number;
  private readonly trailBreakPx: number;
  private readonly roiSigmaPx: number;
  private readonly filterOptions: GravityKalmanOptions;
  private readonly gravityEstimator: GravityEstimator | null;
  private readonly gravityFit: GravityFitOptions;
  private readonly gravityWindowSec: number;
  private readonly gravityEverySec: number;
  private gPxPerS2: number;
  private tracks_: InternalTrack[] = [];
  private nowSec = Number.NEGATIVE_INFINITY;

  constructor(opts: TrackManagerOptions = {}) {
    this.gatePx = opts.gatePx ?? 60;
    this.dormantGatePx = opts.dormantGatePx ?? 80;
    this.maxMissedRounds = opts.maxMissedRounds ?? 10;
    this.minBirthScore = opts.minBirthScore ?? 0.5;
    this.confirmHits = opts.confirmHits ?? 3;
    this.heldSpeedPxPerS = opts.heldSpeedPxPerS ?? 150;
    if (!Number.isInteger(this.maxMissedRounds))
      throw new RangeError('maxMissedRounds must be an integer');
    this.dormantTimeoutSec = opts.dormantTimeoutSec ?? 5;
    this.maxCoastSec = opts.maxCoastSec ?? 0.5;
    this.coastTrailSec = opts.coastTrailSec ?? 0.2;
    this.blobReachSizes = opts.blobReachSizes ?? 2.5;
    this.colorFreeHueDeg = opts.colorFreeHueDeg ?? 25;
    this.colorAssociation = opts.colorAssociation ?? true;
    this.colorRejectHueDeg = opts.colorRejectHueDeg ?? 70;
    this.onEvent = opts.onEvent;
    this.maxSpeedPxPerS = opts.maxSpeedPxPerS ?? 2200;
    this.reachSpeedPxPerS = opts.reachSpeedPxPerS ?? 900;
    this.maxFlightSpeedPxPerS = opts.maxFlightSpeedPxPerS ?? 3300;
    this.maxYPx = opts.maxYPx ?? Number.POSITIVE_INFINITY;
    this.restartVelocitySigmaPxPerS = opts.restartVelocitySigmaPxPerS ?? 400;
    this.nextId = opts.firstId ?? 1;
    this.identityClasses = new Set(opts.identityClasses ?? []);
    this.parkSec = opts.parkSec ?? 5;
    this.classGate = opts.classGate ?? false;
    this.classVetoScore = opts.classVetoScore ?? 0.5;
    this.classMismatchCostPx = opts.classMismatchCostPx ?? Number.POSITIVE_INFINITY;
    if (!(this.parkSec >= 0) || !Number.isFinite(this.parkSec))
      throw new RangeError('parkSec must be 0 or positive');
    this.maxReachPx = opts.maxReachPx ?? 6 * this.dormantGatePx;
    this.trailSec = opts.trailSec ?? 1;
    this.holdRadiusPx = opts.holdRadiusPx ?? 5;
    this.holdWindowSec = opts.holdWindowSec ?? 0.15;
    this.resetRadiusPx = opts.resetRadiusPx ?? 12;
    this.blobResetRadiusPx = opts.blobResetRadiusPx ?? this.resetRadiusPx;
    this.restartSigmas = opts.restartSigmas ?? 3;
    if (!(this.restartSigmas >= 0) || !Number.isFinite(this.restartSigmas))
      throw new RangeError('restartSigmas must be zero or positive');
    this.trailBreakPx = opts.trailBreakPx ?? 100;
    this.roiSigmaPx = opts.roiSigmaPx ?? 3;
    this.filterOptions = opts.filter ?? {};
    this.gPxPerS2 = this.filterOptions.gPxPerS2 ?? 2400;
    this.gravityFit = opts.gravityFit ?? {};
    this.gravityWindowSec = opts.gravityWindowSec ?? 0.35;
    this.gravityEverySec = opts.gravityEverySec ?? 0.1;
    if (!(this.gravityWindowSec > 0) || !(this.gravityEverySec > 0)) {
      throw new RangeError('gravityWindowSec and gravityEverySec must be positive');
    }
    this.gravityEstimator =
      opts.learnGravity === true ? new GravityEstimator(this.gPxPerS2, opts.gravityEstimate) : null;
    for (const [name, value] of [
      ['gatePx', this.gatePx],
      ['dormantGatePx', this.dormantGatePx],
      ['maxMissedRounds', this.maxMissedRounds],
      ['dormantTimeoutSec', this.dormantTimeoutSec],
      ['maxCoastSec', this.maxCoastSec],
      ['heldSpeedPxPerS', this.heldSpeedPxPerS],
      ['trailSec', this.trailSec],
      ['holdRadiusPx', this.holdRadiusPx],
      ['holdWindowSec', this.holdWindowSec],
      ['resetRadiusPx', this.resetRadiusPx],
      ['blobResetRadiusPx', this.blobResetRadiusPx],
      ['roiSigmaPx', this.roiSigmaPx],
    ] as const) {
      if (!(value > 0) || !Number.isFinite(value)) throw new RangeError(`${name} must be positive`);
    }
  }

  /** The gravity the filters use now: the estimate from flights once there is one (SPEC 2.7). */
  get gravityPxPerS2(): number {
    return this.gPxPerS2;
  }

  /** How many flight fits the gravity estimate rests on; 0 when it is not learned. */
  get gravityFitCount(): number {
    return this.gravityEstimator?.fitCount ?? 0;
  }

  /**
   * Forget the learned gravity (a new source: the camera and the distance are different). Not for
   * a seek or a loop: the setup is the same.
   */
  resetGravity(): void {
    this.gravityEstimator?.reset();
    this.setGravity(this.filterOptions.gPxPerS2 ?? 2400);
    for (const t of this.tracks_) t.flight = [];
  }

  /** The ID the next confirmed track gets. */
  get nextTrackId(): number {
    return this.nextId;
  }

  /** All tracks (tentative, active, dormant) by id. Builds new views: call once per frame. */
  get tracks(): readonly Track[] {
    return this.tracks_.map((t) => toView(t, this.nowSec)).sort((a, b) => a.id - b.id);
  }

  /** Forget every track (a seek, a source switch). IDs keep counting up. */
  reset(): void {
    this.tracks_ = [];
    this.parked = [];
    this.nowSec = Number.NEGATIVE_INFINITY;
  }

  /** Move the active and tentative tracks to the frame at `tSec` and extend their trails. */
  advance(tSec: number): void {
    if (!Number.isFinite(tSec)) throw new RangeError('tSec must be finite');
    if (tSec < this.nowSec) this.reset(); // time jumped back (a seek the caller missed): start over
    this.nowSec = tSec;
    for (const t of this.tracks_) {
      if (t.status !== 'dormant') {
        t.kf.predict(tSec - t.tSec, !t.held);
        t.tSec = tSec;
        t.history.push({ tSec, snap: t.kf.snapshot(), meas: [] });
        while (t.history.length > 1 && tSec - (t.history[0]?.tSec ?? tSec) > 0.6) {
          t.history.shift();
        }
        // Faster than any ball can fly: the filter was fed two different balls, or a bad blob.
        // The position is probably still about right, the velocity is not: forget the velocity.
        const v = t.kf.state;
        if (Math.hypot(v.vxPxPerS, v.vyPxPerS) > this.maxFlightSpeedPxPerS) {
          t.flight = [];
          t.kf.init(v.xPx, v.yPx);
          t.history = [{ tSec, snap: t.kf.snapshot(), meas: [] }];
          t.sinceRestart = 0;
        }
        if (!t.held && v.yPx > this.maxYPx && v.vyPxPerS > 0) {
          t.flight = [];
          t.status = 'dead';
          this.park(t);
          this.onEvent?.({
            kind: 'death',
            reason: 'fell',
            nowSec: tSec,
            id: t.id,
            xPx: v.xPx,
            yPx: v.yPx,
            classId: t.classId,
            speedPxPerS: Math.hypot(v.vxPxPerS, v.vyPxPerS),
            unseenSec: tSec - Math.max(t.lastHitSec, t.lastBlobSec),
            lastXPx: t.lastXPx,
            lastYPx: t.lastYPx,
          });
        }
        // No detection for too long (the detector stalled or lost the ball): a model that
        // keeps falling under gravity is no longer a guess worth showing.
        if (
          t.status !== 'dead' &&
          tSec - Math.max(t.lastHitSec, t.lastBlobSec) > this.maxCoastSec
        ) {
          if (!t.held) {
            this.onEvent?.({
              kind: 'death',
              reason: 'coast',
              nowSec: tSec,
              id: t.id,
              xPx: v.xPx,
              yPx: v.yPx,
              classId: t.classId,
              speedPxPerS: Math.hypot(v.vxPxPerS, v.vyPxPerS),
              unseenSec: tSec - Math.max(t.lastHitSec, t.lastBlobSec),
              lastXPx: t.lastXPx,
              lastYPx: t.lastYPx,
            });
          }
          t.flight = [];
          t.status = t.held ? 'dormant' : 'dead';
          if (!t.held) this.park(t);
        }
      }
      // Unseen for a while: the model is guessing (a caught or hidden ball keeps "falling" in it).
      // Don't draw the guess; the next measured point starts a new piece of the line.
      if (tSec - Math.max(t.lastHitSec, t.lastBlobSec) > this.coastTrailSec && !t.held) {
        t.trailGap = true;
        continue;
      }
      const s = t.kf.state;
      t.trail.push(
        t.trailGap ? { tSec, xPx: s.xPx, yPx: s.yPx, gap: true } : { tSec, xPx: s.xPx, yPx: s.yPx },
      );
      t.trailGap = false;
      while (t.trail.length > 1 && tSec - (t.trail[0]?.tSec ?? tSec) > this.trailSec) {
        t.trail.shift();
      }
    }
    this.tracks_ = this.tracks_.filter((t) => t.status !== 'dead');
  }

  /**
   * Where each track wants a look at the current frame (SPEC 2.5): the tracks that are flying and
   * know their color. Search the pixels there with `findBlob`, then report with `applyBlob`.
   */
  roiRequests(): RoiRegion[] {
    const requests: RoiRegion[] = [];
    for (const t of this.tracks_) {
      const color = t.color.signature;
      if (t.status !== 'active' || t.held || color === null || t.color.samples < 3) continue;
      const sigma = t.kf.positionSigmaPx;
      const marginPx = Math.max(0.5 * t.sizePx, 4 * Math.max(sigma.x, sigma.y));
      const s = t.kf.state;
      requests.push({
        id: t.id,
        xPx: s.xPx,
        yPx: s.yPx,
        halfPx: Math.min(0.5 * t.sizePx + marginPx, 2.5 * t.sizePx),
        windowRadiusPx: Math.max(6, 0.6 * t.sizePx),
        hueDeg: color.hueDeg,
      });
    }
    return requests;
  }

  /**
   * The ball of track `id` was found at this position in the frame at `tSec` (the current frame
   * or an earlier one: the search runs in a worker and its answer arrives a few frames late).
   * Corrects the filter as of that frame and re-predicts to now. Ignored if the track restarted
   * after that frame, since the old frame no longer describes this filter.
   */
  applyBlob(id: number, xPx: number, yPx: number, tSec: number): void {
    const t = this.tracks_.find((x) => x.id === id && x.status === 'active');
    if (t === undefined || tSec > this.nowSec + 1e-9) return;
    const lagSec = Math.max(0, this.nowSec - tSec);
    if (!t.history.some((h) => h.tSec <= tSec + 1e-9)) return; // older than the last restart
    const at = t.kf.meanAt(-lagSec, !t.held);
    const offPathPx = Math.hypot(xPx - at.xPx, yPx - at.yPx);
    // Something of the ball's color far from where it can be (a red cord on the floor, a light on
    // the shelf) is not the ball. Throws and catches bend the path by a ball or two, not more.
    const sigma = t.kf.positionSigmaPx;
    if (offPathPx > this.blobReachSizes * t.sizePx + 4 * Math.max(sigma.x, sigma.y)) {
      this.onEvent?.({
        kind: 'blobIgnored',
        reason: 'reach',
        nowSec: this.nowSec,
        tSec,
        id,
        xPx,
        yPx,
        offPathPx,
      });
      return;
    }
    if (this.pathBroke(t, offPathPx, this.blobResetRadiusPx, this.roiSigmaPx)) {
      // The ball left the model's path (a throw, a catch): do not wait for a detection to say so.
      // Waiting for a second blob to confirm was tried and was worse: most far blobs are real.
      // Not if something newer was measured since: the path already has that, and a restart
      // here would clear it and put the track back at an older position.
      if (tSec < t.lastMeasSec - 1e-9) return;
      // (A restart clears the history, so blobs for the frames before it find no entry and are
      // dropped: they are older than the restart anyway.)
      this.restartFilter(t, xPx, yPx, lagSec, 'blob');
      t.recent = [];
      t.held = false;
      t.sinceRestart = 0;
    } else {
      if (!this.measureAt(t, xPx, yPx, lagSec, this.roiSigmaPx, false)) {
        this.onEvent?.({
          kind: 'blobIgnored',
          reason: 'speed',
          nowSec: this.nowSec,
          tSec,
          id,
          xPx,
          yPx,
          offPathPx,
        });
        return;
      }
      t.sinceRestart++;
    }
    t.lastBlobSec = Math.max(t.lastBlobSec, tSec);
    if (tSec >= t.lastMeasSec) {
      t.lastMeasSec = tSec;
      t.lastMeasXPx = xPx;
      t.lastMeasYPx = yPx;
    }
  }

  /**
   * Extra association cost for a detection whose color differs from the track's: 0 within
   * `colorFreeHueDeg`, rising linearly to `gatePx` at `colorRejectHueDeg`, and Infinity beyond.
   * Colors that are not saturated enough to have a reliable hue (a white ball) cost nothing.
   */
  private colorCostPx(
    track: ColorSample | null,
    det: ColorSample | undefined,
    gatePx: number,
  ): number {
    if (!this.colorAssociation || track === null || det === undefined) return 0;
    if (track.saturation < 0.45 || det.saturation < 0.45) return 0;
    const hueDeg = hueDistanceDeg(track.hueDeg, det.hueDeg);
    if (hueDeg <= this.colorFreeHueDeg) return 0;
    if (hueDeg >= this.colorRejectHueDeg) return Number.POSITIVE_INFINITY;
    return (
      (gatePx * (hueDeg - this.colorFreeHueDeg)) / (this.colorRejectHueDeg - this.colorFreeHueDeg)
    );
  }

  /** One detector round for the frame at `detTSec` (≤ the current time). */
  ingest(detTSec: number, detections: readonly Detection[]): void {
    if (!Number.isFinite(detTSec)) throw new RangeError('detTSec must be finite');
    if (this.nowSec === Number.NEGATIVE_INFINITY) this.nowSec = detTSec;
    // A result for a frame the tracks were not advanced to (a paused frame, say): catch up first,
    // or they sit at an older moment than the detections.
    if (detTSec > this.nowSec) this.advance(detTSec);
    const lagSec = Math.max(0, this.nowSec - detTSec);
    const points = detections.map((d) => ({ d, ...centerOf(d) }));

    // Candidates: every track; a dormant one sits where it froze.
    const candidates = this.tracks_;
    const cost = candidates.map((t) => {
      const at = t.status === 'dormant' ? t.kf.state : t.kf.meanAt(-lagSec, !t.held);
      // A ball resting in a hand may be thrown at any moment: the gate must reach as far as a
      // fast throw gets since the last round.
      const sinceHitSec = Math.max(0, this.nowSec - lagSec - t.lastHitSec);
      const gate =
        t.status === 'dormant'
          ? this.dormantGate(t)
          : t.held
            ? this.gatePx + this.maxSpeedPxPerS * sinceHitSec
            : this.gatePx;
      const signature = t.color.samples >= 3 ? t.color.signature : null;
      return points.map((p) => {
        const dist = Math.hypot(p.xPx - at.xPx, p.yPx - at.yPx);
        if (dist > gate) return Infinity;
        return dist + this.colorCostPx(signature, p.d.color, gate) + this.classCostPx(t, p.d);
      });
    });
    const matches = assign(cost);
    const matchedTrack = new Set<number>();
    const matchedPoint = new Set<number>();
    for (const [ti, pi] of matches) {
      const t = candidates[ti];
      const p = points[pi];
      if (t === undefined || p === undefined) continue;
      matchedTrack.add(ti);
      matchedPoint.add(pi);
      this.hit(t, p.xPx, p.yPx, p.d.classId, lagSec);
      t.sizePx += 0.3 * (boxSizePx(p.d) - t.sizePx);
      if (p.d.color !== undefined) t.color.add(p.d.color);
    }

    // Second chance: an active track that found nothing near its prediction (it was caught, or
    // thrown, while the detector missed it) may pick up a leftover detection near where it was
    // last seen. This is what keeps an ID across a catch.
    const lost = candidates
      .map((t, ti) => ({ t, ti }))
      .filter(({ t, ti }) => t.status === 'active' && !matchedTrack.has(ti));
    // A second box on a ball another detection already explains (two classes on one ball) is
    // neither a lost track's ball nor a new one.
    const duplicate = new Set<number>();
    points.forEach((p, pi) => {
      if (matchedPoint.has(pi)) return;
      const size = Math.max(p.d.box.x2 - p.d.box.x1, p.d.box.y2 - p.d.box.y1);
      for (const mi of matchedPoint) {
        const m = points[mi];
        if (m !== undefined && Math.hypot(p.xPx - m.xPx, p.yPx - m.yPx) < 0.5 * size)
          duplicate.add(pi);
      }
    });
    const free = points
      .map((p, pi) => ({ p, pi }))
      .filter(({ pi }) => !matchedPoint.has(pi) && !duplicate.has(pi));
    const second = assign(
      lost.map(({ t }) =>
        free.map(({ p }) => {
          const dist = Math.hypot(p.xPx - t.lastXPx, p.yPx - t.lastYPx);
          const v = t.kf.state;
          const reachPx = Math.min(
            this.dormantGatePx +
              Math.hypot(v.vxPxPerS, v.vyPxPerS) * Math.max(0, this.nowSec - t.lastHitSec),
            this.maxReachPx,
          );
          if (dist > reachPx) return Infinity;
          const classCost = this.classCostPx(t, p.d);
          // Another ball's color is not this ball coming back, however near it is.
          const signature = t.color.samples >= 3 ? t.color.signature : null;
          return Number.isFinite(this.colorCostPx(signature, p.d.color, reachPx))
            ? dist + classCost
            : Infinity;
        }),
      ),
    );
    for (const [li, fi] of second) {
      const l = lost[li];
      const f = free[fi];
      if (l === undefined || f === undefined) continue;
      matchedTrack.add(l.ti);
      matchedPoint.add(f.pi);
      this.hit(l.t, f.p.xPx, f.p.yPx, f.p.d.classId, lagSec, true);
      if (f.p.d.color !== undefined) l.t.color.add(f.p.d.color);
    }

    candidates.forEach((t, ti) => {
      if (!matchedTrack.has(ti)) this.miss(t);
    });
    // Strongest first, so of two boxes on one ball the better one starts the track.
    const born: { xPx: number; yPx: number }[] = [];
    points
      .map((p, pi) => ({ p, pi }))
      .sort((a, b) => b.p.d.score - a.p.d.score)
      .forEach(({ p, pi }) => {
        if (matchedPoint.has(pi) || duplicate.has(pi) || p.d.score < this.minBirthScore) return;
        const size = Math.max(p.d.box.x2 - p.d.box.x1, p.d.box.y2 - p.d.box.y1);
        if (born.some((b) => Math.hypot(p.xPx - b.xPx, p.yPx - b.yPx) < 0.5 * size)) return;
        born.push({ xPx: p.xPx, yPx: p.yPx });
        this.birth(p.xPx, p.yPx, p.d.classId, detTSec, lagSec, p.d.color, boxSizePx(p.d));
      });

    this.tracks_ = this.tracks_.filter((t) => {
      if (t.status === 'dead') return false;
      if (t.status === 'dormant' && this.nowSec - t.lastHitSec > this.dormantTimeoutSec) {
        this.emitDeath(t, 'dormant');
        this.park(t);
        return false;
      }
      return true;
    });
  }

  private hit(
    t: InternalTrack,
    xPx: number,
    yPx: number,
    classId: number,
    lagSec: number,
    restart = false,
  ): void {
    let restarted = false;
    if (t.status === 'dormant') {
      // The ball moved while unseen: restart the filter at the detection, at the current time.
      this.restartFilter(t, xPx, yPx, lagSec, 'dormant');
      t.recent = [];
      t.held = false;
      restarted = true;
      t.tSec = this.nowSec;
      t.status = 'active';
    } else if (
      restart ||
      this.pathBroke(
        t,
        this.pastDistance(t, xPx, yPx, lagSec),
        this.resetRadiusPx,
        this.filterOptions.measurementSigmaPx ?? 2,
      )
    ) {
      // A throw or a catch (or a hand that moved): the current motion model no longer
      // holds, so restart the filter on the detection and advance it by the lag.
      this.restartFilter(t, xPx, yPx, lagSec, 'detection');
      restarted = true;
      t.recent = [];
      t.held = false;
    } else if (!this.measureAt(t, xPx, yPx, lagSec, undefined, true)) {
      // Would need an impossible speed to be this ball: the detection is right, the model is
      // not. Start over there (the trail breaks if it is far).
      this.restartFilter(t, xPx, yPx, lagSec, 'speed');
      restarted = true;
      t.recent = [];
      t.held = false;
    }
    t.hits++;
    t.sinceRestart = restarted ? 0 : t.sinceRestart + 1;
    // The box that confirms a track counts for its class before the ID is chosen.
    t.classId = classId;
    this.vote(t, classId);
    if (t.status === 'tentative' && t.hits >= this.confirmHits) {
      t.status = 'active';
      t.id = this.claimId(t); // only confirmed tracks use up an ID
    }
    t.missedRounds = 0;
    t.lastHitSec = this.nowSec - lagSec;
    t.lastMeasSec = t.lastHitSec;
    t.lastMeasXPx = xPx;
    t.lastMeasYPx = yPx;
    t.lastXPx = xPx;
    t.lastYPx = yPx;
    this.updateHeld(t, xPx, yPx);
  }

  /** A dormant ball may have been thrown: its gate grows with the time unseen (capped). */
  private dormantGate(t: InternalTrack): number {
    const ageSec = Math.min(Math.max(0, this.nowSec - t.lastHitSec), 0.4);
    return this.dormantGatePx + this.reachSpeedPxPerS * ageSec;
  }

  /**
   * Restart a track's filter on a detection from `lagSec` ago (the motion model just broke), then
   * advance it to now. When the last detection was recent, the velocity is guessed from the two
   * positions (loosely: the motion changed). Without the guess a fresh restart shows the ball's
   * old position until the next round; it halved the far-from-the-ball frames on the G3 clip.
   */
  private restartFilter(
    t: InternalTrack,
    xPx: number,
    yPx: number,
    lagSec: number,
    cause: RestartCause,
  ): void {
    t.history = []; // snapshots from before the restart no longer describe this filter
    const before = t.kf.state;
    // A restart far from the path is probably another ball: its heights do not belong in the
    // window the gravity is fitted on.
    if (Math.hypot(xPx - before.xPx, yPx - before.yPx) > this.trailBreakPx) t.flight = [];
    const dtSec = this.nowSec - lagSec - t.lastMeasSec;
    const vxGuess = (xPx - t.lastMeasXPx) / dtSec;
    const vyGuess = (yPx - t.lastMeasYPx) / dtSec;
    const guessedVelocity =
      dtSec > 0 && dtSec <= 0.15 && Math.hypot(vxGuess, vyGuess) <= this.maxFlightSpeedPxPerS;
    if (guessedVelocity) {
      t.kf.init(xPx, yPx, vxGuess, vyGuess, this.restartVelocitySigmaPxPerS);
    } else {
      t.kf.init(xPx, yPx);
    }
    t.kf.predict(lagSec);
    if (!t.held) this.sampleFlight(t, this.nowSec - lagSec, yPx);
    if (this.onEvent !== undefined) {
      const now = t.kf.state;
      this.onEvent({
        kind: 'restart',
        cause,
        nowSec: this.nowSec,
        tSec: this.nowSec - lagSec,
        id: t.id,
        fromXPx: before.xPx,
        fromYPx: before.yPx,
        toXPx: now.xPx,
        toYPx: now.yPx,
        vxPxPerS: now.vxPxPerS,
        vyPxPerS: now.vyPxPerS,
        guessedVelocity,
      });
    }
    // Start the history again here, so a result for this very frame can still be applied.
    t.history.push({ tSec: this.nowSec, snap: t.kf.snapshot(), meas: [] });
    // Only a real jump starts a new stroke; a small correction keeps the line continuous.
    const after = t.kf.state;
    if (Math.hypot(after.xPx - before.xPx, after.yPx - before.yPx) <= this.trailBreakPx) return;
    t.trailGap = true;
    const last = t.trail[t.trail.length - 1];
    if (last !== undefined && Math.abs(last.tSec - this.nowSec) < 1e-9) {
      last.xPx = after.xPx;
      last.yPx = after.yPx;
      last.gap = true;
      t.trailGap = false;
    }
  }

  /**
   * Apply a measurement of the frame `lagSec` ago: keep it with that frame's history entry, go
   * back to the filter state of that frame, apply it and everything measured since, and predict
   * forward again, so the track is exact at the current time. False if there is no history to
   * put it in (and `approximate` is off); with it on, a detection is applied the old, approximate
   * way (innovation against the past position, noise inflated by the lag).
   */
  private measureAt(
    t: InternalTrack,
    xPx: number,
    yPx: number,
    lagSec: number,
    sigmaPx: number | undefined,
    approximate: boolean,
  ): boolean {
    const detSec = this.nowSec - lagSec;
    let k = -1;
    t.history.forEach((h, i) => {
      if (h.tSec <= detSec + 1e-9) k = i;
    });
    const base = t.history[k];
    if (base === undefined) {
      if (!approximate) return false;
      if (lagSec <= 0) t.kf.update(xPx, yPx, sigmaPx);
      else t.kf.updateDelayed(xPx, yPx, lagSec, sigmaPx, !t.held);
      return true;
    }
    base.meas.push({ xPx, yPx, sigmaPx });
    const newest = k === t.history.length - 1 && lagSec <= 0;
    const before = t.kf.snapshot();
    if (newest) {
      t.kf.update(xPx, yPx, sigmaPx); // the newest frame: no need to replay
    } else {
      this.replayFrom(t, k);
    }
    // Pulled to a speed no ball can have: this is another ball (or a bad blob), not a
    // correction. Taking it would draw a straight line across the frame; leave it out.
    const v = t.kf.state;
    if (Math.hypot(v.vxPxPerS, v.vyPxPerS) > this.maxFlightSpeedPxPerS) {
      base.meas.pop();
      if (newest) t.kf.restore(before);
      else this.replayFrom(t, k);
      return false;
    }
    if (!t.held) this.sampleFlight(t, detSec, yPx);
    if (newest) this.setTrailPoint(t, base.tSec);
    return true;
  }

  /** Redo the filter from history entry `k` (its state before its measurements) to now. */
  private replayFrom(t: InternalTrack, k: number): void {
    const first = t.history[k];
    if (first === undefined) return;
    t.kf.restore(first.snap);
    let at = first.tSec;
    for (let i = k; i < t.history.length; i++) {
      const h = t.history[i];
      if (h === undefined) continue;
      if (i > k) {
        t.kf.predict(h.tSec - at, !t.held);
        at = h.tSec;
        h.snap = t.kf.snapshot();
      }
      for (const m of h.meas) t.kf.update(m.xPx, m.yPx, m.sigmaPx);
      this.setTrailPoint(t, h.tSec);
    }
    if (this.nowSec > at) t.kf.predict(this.nowSec - at, !t.held);
  }

  /** A late detection changed the past: redraw the trail point of that frame from the filter. */
  private setTrailPoint(t: InternalTrack, tSec: number): void {
    for (let i = t.trail.length - 1; i >= 0; i--) {
      const p = t.trail[i];
      if (p === undefined || p.tSec < tSec - 1e-9) return;
      if (Math.abs(p.tSec - tSec) < 1e-9) {
        const s = t.kf.state;
        p.xPx = s.xPx;
        p.yPx = s.yPx;
        return;
      }
    }
  }

  /**
   * Did the ball leave the model's path (a throw, a catch)? Only when it is off by more than the
   * radius and by more than the filter and the measurement can explain, and the filter has had a
   * few measurements to settle.
   */
  private pathBroke(
    t: InternalTrack,
    offPathPx: number,
    radiusPx: number,
    measSigmaPx: number,
  ): boolean {
    if (t.sinceRestart < 3 || offPathPx <= radiusPx) return false;
    const sigma = t.kf.positionSigmaPx;
    return offPathPx > this.restartSigmas * Math.hypot(sigma.x, sigma.y, measSigmaPx);
  }

  private pastDistance(t: InternalTrack, xPx: number, yPx: number, lagSec: number): number {
    const at = t.kf.meanAt(-lagSec, !t.held);
    return Math.hypot(xPx - at.xPx, yPx - at.yPx);
  }

  /** A ball whose detections stay put for the hold window is resting in a hand. */
  private updateHeld(t: InternalTrack, xPx: number, yPx: number): void {
    t.recent.push({ tSec: t.lastHitSec, xPx, yPx });
    while (t.recent.length > 2 && t.lastHitSec - (t.recent[1]?.tSec ?? 0) >= this.holdWindowSec) {
      t.recent.shift();
    }
    const first = t.recent[0];
    const spanSec = first === undefined ? 0 : t.lastHitSec - first.tSec;
    const n = t.recent.length;
    const cx = t.recent.reduce((s, p) => s + p.xPx, 0) / n;
    const cy = t.recent.reduce((s, p) => s + p.yPx, 0) / n;
    t.held =
      spanSec >= this.holdWindowSec &&
      t.recent.every((p) => Math.hypot(p.xPx - cx, p.yPx - cy) <= this.holdRadiusPx);
    if (t.held) t.flight = []; // at rest: the free-flight model does not apply
  }

  /**
   * Keep a measured height for the gravity fit and, every `gravityEverySec`, fit the last
   * `gravityWindowSec`. A window that holds a throw or a catch is not one parabola and is
   * refused by the fit; the estimate is the median of the windows that were.
   */
  private sampleFlight(t: InternalTrack, tSec: number, yPx: number): void {
    const estimator = this.gravityEstimator;
    if (estimator === null) return;
    t.flight.push({ tSec, yPx });
    const newestSec = t.flight.reduce((m, s) => Math.max(m, s.tSec), tSec);
    t.flight = t.flight.filter((s) => newestSec - s.tSec <= this.gravityWindowSec);
    if (newestSec - t.lastFitSec < this.gravityEverySec) return;
    t.lastFitSec = newestSec;
    const fit = fitGravity(t.flight, this.gravityFit);
    if (fit !== null && estimator.add(fit.gPxPerS2)) this.setGravity(estimator.gPxPerS2);
  }

  private setGravity(gPxPerS2: number): void {
    if (gPxPerS2 === this.gPxPerS2) return;
    this.gPxPerS2 = gPxPerS2;
    for (const t of this.tracks_) t.kf.setGravity(gPxPerS2);
  }

  private miss(t: InternalTrack): void {
    t.missedRounds++;
    if (t.status === 'tentative') {
      this.emitDeath(t, 'tentative');
      t.status = 'dead';
      return;
    }
    if (t.status !== 'active') return;
    const s = t.kf.state;
    const slow = Math.hypot(s.vxPxPerS, s.vyPxPerS) < this.heldSpeedPxPerS;
    if (t.held || (slow && t.missedRounds >= 1)) {
      t.flight = [];
      t.status = 'dormant';
    } else if (t.missedRounds >= this.maxMissedRounds) {
      this.emitDeath(t, 'missed');
      t.status = 'dead';
      this.park(t);
    }
  }

  /** Count a matched box's class; only identity classes vote, older votes fade. */
  private vote(t: InternalTrack, classId: number): void {
    if (!this.identityClasses.has(classId)) return;
    for (const [c, w] of t.classVotes) t.classVotes.set(c, w * 0.9);
    t.classVotes.set(classId, (t.classVotes.get(classId) ?? 0) + 1);
  }

  /** The track's color class: the majority of its votes, once they are enough and clear; else null. */
  private trackClass(t: InternalTrack): number | null {
    let best: number | null = null;
    let bestW = 0;
    let total = 0;
    for (const [c, w] of t.classVotes) {
      total += w;
      if (w > bestW) {
        best = c;
        bestW = w;
      }
    }
    return best !== null && bestW >= 2 && bestW >= 0.7 * total ? best : null;
  }

  /** What the class gate adds to matching this detection to this track (Infinity: barred). */
  private classCostPx(t: InternalTrack, d: Detection): number {
    if (!this.classGate || d.score < this.classVetoScore) return 0;
    if (!this.identityClasses.has(d.classId)) return 0;
    const own = this.trackClass(t);
    return own !== null && own !== d.classId ? this.classMismatchCostPx : 0;
  }

  /** Remember a dead confirmed track's ID, if its class names one ball. */
  private park(t: InternalTrack): void {
    const classId = this.trackClass(t) ?? t.classId;
    if (this.parkSec <= 0 || t.id <= 0 || !this.identityClasses.has(classId)) return;
    this.parked = this.parked.filter((p) => p.classId !== classId);
    this.parked.push({ id: t.id, classId, sinceSec: this.nowSec });
  }

  /**
   * The ID for a track that has just been confirmed: that of a parked track of the same class (the
   * ball came back), else a new one.
   */
  private claimId(t: InternalTrack): number {
    this.parked = this.parked.filter((p) => this.nowSec - p.sinceSec <= this.parkSec);
    const classId = this.trackClass(t) ?? t.classId;
    const i = this.parked.findIndex((p) => p.classId === classId);
    const old = this.parked[i];
    if (old === undefined || !this.identityClasses.has(classId)) return this.nextId++;
    this.parked.splice(i, 1);
    this.onEvent?.({
      kind: 'reclaim',
      nowSec: this.nowSec,
      id: old.id,
      classId,
      parkedSec: this.nowSec - old.sinceSec,
    });
    return old.id;
  }

  private emitDeath(t: InternalTrack, reason: 'tentative' | 'missed' | 'dormant'): void {
    if (this.onEvent === undefined) return;
    const v = t.kf.state;
    this.onEvent({
      kind: 'death',
      reason,
      nowSec: this.nowSec,
      id: t.id,
      xPx: v.xPx,
      yPx: v.yPx,
      classId: t.classId,
      speedPxPerS: Math.hypot(v.vxPxPerS, v.vyPxPerS),
      unseenSec: this.nowSec - Math.max(t.lastHitSec, t.lastBlobSec),
      lastXPx: t.lastXPx,
      lastYPx: t.lastYPx,
    });
  }

  private birth(
    xPx: number,
    yPx: number,
    classId: number,
    detTSec: number,
    lagSec: number,
    color: ColorSample | undefined,
    sizePx: number,
  ): void {
    this.onEvent?.({ kind: 'birth', nowSec: this.nowSec, xPx, yPx, classId });
    const kf = new GravityKalman({ ...this.filterOptions, gPxPerS2: this.gPxPerS2 });
    kf.init(xPx, yPx);
    kf.predict(lagSec);
    const learner = new ColorLearner();
    if (color !== undefined) learner.add(color);
    this.tracks_.push({
      id: 0,
      status: 'tentative',
      classId,
      classVotes: new Map(this.identityClasses.has(classId) ? [[classId, 1]] : []),
      kf,
      tSec: this.nowSec,
      lastHitSec: detTSec,
      lastBlobSec: Number.NEGATIVE_INFINITY,
      sizePx,
      hits: 1,
      missedRounds: 0,
      trail: [],
      trailGap: false,
      recent: [],
      history: [],
      color: learner,
      held: false,
      sinceRestart: 0,
      lastMeasSec: detTSec,
      lastMeasXPx: xPx,
      lastMeasYPx: yPx,
      lastXPx: xPx,
      lastYPx: yPx,
      flight: [],
      lastFitSec: Number.NEGATIVE_INFINITY,
    });
  }
}

function toView(t: InternalTrack, nowSec: number): Track {
  const s = t.kf.state;
  return {
    id: t.id,
    status: t.status === 'dead' ? 'dormant' : t.status, // dead tracks are removed before anyone sees them
    classId: t.classId,
    xPx: s.xPx,
    yPx: s.yPx,
    vxPxPerS: s.vxPxPerS,
    vyPxPerS: s.vyPxPerS,
    coastSec: Math.max(0, nowSec - Math.max(t.lastHitSec, t.lastBlobSec)),
    color: t.color.signature,
    sinceRestart: t.sinceRestart,
    hits: t.hits,
    missedRounds: t.missedRounds,
    trail: t.trail,
    sizePx: t.sizePx,
  };
}

/**
 * Options for a frame of the given height. The defaults suit a 720 px high frame; everything
 * measured in pixels scales with the height, and gravity starts at about 10 frame heights per
 * second squared (measured on the fixture clips; step 2.7 replaces it with an estimate).
 */
export function trackerOptionsForFrame(heightPx: number): TrackManagerOptions {
  if (!(heightPx > 0)) throw new RangeError('heightPx must be positive');
  const s = heightPx / 720;
  return {
    gatePx: 60 * s,
    maxSpeedPxPerS: 2200 * s,
    reachSpeedPxPerS: 900 * s,
    maxFlightSpeedPxPerS: 3300 * s,
    maxYPx: 1.3 * heightPx,
    restartVelocitySigmaPxPerS: 400 * s,
    dormantGatePx: 80 * s,
    resetRadiusPx: 12 * s,
    blobResetRadiusPx: 12 * s,
    restartSigmas: 0,
    trailBreakPx: 100 * s,
    roiSigmaPx: 3 * s,
    holdRadiusPx: 5 * s,
    heldSpeedPxPerS: 150 * s,
    minBirthScore: 0.7,
    colorAssociation: false, // measured worse on G3 (SPEC 2.6)
    identityClasses: [0, 1, 2], // the ball-color model's red, green, blue; COCO's ball (32) is not one
    parkSec: 5,
    classGate: true, // measured live 2026-12-03: A1 100/100%, A2 99.3% (94.9% off), G3 99.1% (94.1% off) (SPEC 2.6)
    learnGravity: true,
    gravityFit: { maxRmsPx: 4 * s },
    filter: { gPxPerS2: 10 * heightPx, measurementSigmaPx: 2 * s, accelSigmaPxPerS2: 400 * s },
  };
}
