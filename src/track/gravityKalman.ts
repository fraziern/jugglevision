/**
 * Constant-gravity Kalman filter for one ball (SPEC 2.2). Pure: no DOM, no clock.
 *
 * State `[x, y, vx, vy]` in unmirrored video pixels, y down, so gravity is a positive `gPxPerS2`
 * applied to y as a known control input (a free-flight ball accelerates by exactly g). The
 * process noise models the unmodeled acceleration (spin, drag, a catch or throw), and is white
 * noise acceleration of `accelSigmaPxPerS2`. The measurement is the ball's center (x, y).
 *
 * x and y share the same dynamics and noise, and the control input only shifts the mean, so
 * the 4×4 covariance stays block diagonal. Each axis keeps a 2×2 covariance of (position,
 * velocity), which is exactly equivalent and cheap. `dtSec` may differ on every call.
 */

export interface GravityKalmanOptions {
  /** Gravity in px/s². Default 2400. */
  gPxPerS2?: number;
  /** Std. dev. of a position measurement, per axis. Default 2 px. */
  measurementSigmaPx?: number;
  /** Std. dev. of the unmodeled acceleration. Default 100 px/s². */
  accelSigmaPxPerS2?: number;
  /** Std. dev. of the initial velocity when it is not given. Default 1500 px/s. */
  initialVelocitySigmaPxPerS?: number;
  /** Std. dev. of a velocity passed to `init`. Default 20 px/s. */
  knownVelocitySigmaPxPerS?: number;
}

export interface KalmanState {
  xPx: number;
  yPx: number;
  vxPxPerS: number;
  vyPxPerS: number;
}

/** Opaque copy of a filter's state. */
export interface KalmanSnapshot {
  readonly x: Readonly<Axis>;
  readonly y: Readonly<Axis>;
}

/** Mean and 2×2 covariance (symmetric: pp, pv, vv) of one axis. */
interface Axis {
  pos: number;
  vel: number;
  pp: number;
  pv: number;
  vv: number;
}

function requireNumber(name: string, value: number, allowZero = false): number {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    throw new RangeError(
      `${name} must be ${allowZero ? 'non-negative' : 'positive'}: ${String(value)}`,
    );
  }
  return value;
}

function predictAxis(a: Axis, dtSec: number, accel: number, q: number): Axis {
  const dt2 = dtSec * dtSec;
  const pp = a.pp + 2 * dtSec * a.pv + dt2 * a.vv + (q * dt2 * dt2) / 4;
  const pv = a.pv + dtSec * a.vv + (q * dt2 * dtSec) / 2;
  const vv = a.vv + q * dt2;
  return {
    pos: a.pos + a.vel * dtSec + 0.5 * accel * dt2,
    vel: a.vel + accel * dtSec,
    pp,
    pv,
    vv,
  };
}

export class GravityKalman {
  private gPxPerS2: number;
  private readonly rPx2: number;
  private readonly q: number;
  private readonly initialVelVar: number;
  private readonly knownVelVar: number;
  private x: Axis | undefined;
  private y: Axis | undefined;

  constructor(opts: GravityKalmanOptions = {}) {
    this.knownVelVar =
      requireNumber('knownVelocitySigmaPxPerS', opts.knownVelocitySigmaPxPerS ?? 20) ** 2;
    this.gPxPerS2 = requireNumber('gPxPerS2', opts.gPxPerS2 ?? 2400, true);
    this.rPx2 = requireNumber('measurementSigmaPx', opts.measurementSigmaPx ?? 2) ** 2;
    this.q = requireNumber('accelSigmaPxPerS2', opts.accelSigmaPxPerS2 ?? 100, true) ** 2;
    this.initialVelVar =
      requireNumber('initialVelocitySigmaPxPerS', opts.initialVelocitySigmaPxPerS ?? 1500) ** 2;
  }

  get initialized(): boolean {
    return this.x !== undefined;
  }

  get gravityPxPerS2(): number {
    return this.gPxPerS2;
  }

  /** Feed back a better gravity estimate (SPEC 2.7). */
  setGravity(gPxPerS2: number): void {
    this.gPxPerS2 = requireNumber('gPxPerS2', gPxPerS2, true);
  }

  /**
   * Start (or restart) at a measured position. Velocity is optional; without it the velocity
   * variance is large so the first updates pull it in quickly.
   */
  init(
    xPx: number,
    yPx: number,
    vxPxPerS?: number,
    vyPxPerS?: number,
    velocitySigmaPxPerS?: number,
  ): void {
    requireNumber('xPx', Math.abs(xPx), true);
    requireNumber('yPx', Math.abs(yPx), true);
    const known = vxPxPerS !== undefined && vyPxPerS !== undefined;
    const vv =
      known && velocitySigmaPxPerS !== undefined
        ? requireNumber('velocitySigmaPxPerS', velocitySigmaPxPerS) ** 2
        : known
          ? this.knownVelVar
          : this.initialVelVar;
    this.x = { pos: xPx, vel: vxPxPerS ?? 0, pp: this.rPx2, pv: 0, vv };
    this.y = { pos: yPx, vel: vyPxPerS ?? 0, pp: this.rPx2, pv: 0, vv };
  }

  /**
   * Advance the state by `dtSec` (>= 0). `gravity: false` is for a ball resting in a hand, where
   * the free-flight model is wrong.
   */
  predict(dtSec: number, gravity = true): void {
    const { x, y } = this.require();
    requireNumber('dtSec', dtSec, true);
    this.x = predictAxis(x, dtSec, 0, this.q);
    this.y = predictAxis(y, dtSec, gravity ? this.gPxPerS2 : 0, this.q);
  }

  /** Correct with a measured center; `sigmaPx` overrides the default measurement noise. */
  update(xPx: number, yPx: number, sigmaPx?: number): void {
    const { x, y } = this.require();
    requireNumber('xPx', Math.abs(xPx), true);
    requireNumber('yPx', Math.abs(yPx), true);
    const r = sigmaPx === undefined ? this.rPx2 : requireNumber('sigmaPx', sigmaPx) ** 2;
    this.x = updateAxis(x, xPx, r);
    this.y = updateAxis(y, yPx, r);
  }

  /** A copy of the filter state, to go back to (see `restore`). */
  snapshot(): KalmanSnapshot {
    const { x, y } = this.require();
    return { x: { ...x }, y: { ...y } };
  }

  /** Go back to a state taken with `snapshot`. */
  restore(snapshot: KalmanSnapshot): void {
    this.x = { ...snapshot.x };
    this.y = { ...snapshot.y };
  }

  get state(): KalmanState {
    const { x, y } = this.require();
    return { xPx: x.pos, yPx: y.pos, vxPxPerS: x.vel, vyPxPerS: y.vel };
  }

  /** Position std. dev. per axis, for gating. */
  get positionSigmaPx(): { x: number; y: number } {
    const { x, y } = this.require();
    return { x: Math.sqrt(x.pp), y: Math.sqrt(y.pp) };
  }

  /** The state `horizonSec` ahead, without changing the filter. */
  predictAt(horizonSec: number): KalmanState {
    const { x, y } = this.require();
    requireNumber('horizonSec', horizonSec, true);
    const px = predictAxis(x, horizonSec, 0, this.q);
    const py = predictAxis(y, horizonSec, this.gPxPerS2, this.q);
    return { xPx: px.pos, yPx: py.pos, vxPxPerS: px.vel, vyPxPerS: py.vel };
  }

  /**
   * Where the ball was (negative `horizonSec`) or will be, mean only, without changing the
   * filter. Free flight is exactly invertible, so this is how a late detection is compared
   * with the track at the time of its frame.
   */
  meanAt(horizonSec: number, gravity = true): { xPx: number; yPx: number } {
    const { x, y } = this.require();
    if (!Number.isFinite(horizonSec)) throw new RangeError('horizonSec must be finite');
    return {
      xPx: x.pos + x.vel * horizonSec,
      yPx: y.pos + y.vel * horizonSec + 0.5 * (gravity ? this.gPxPerS2 : 0) * horizonSec ** 2,
    };
  }

  /**
   * Correct with a measurement of the ball's center `lagSec` ago (a detection result that
   * arrives after its frame). The innovation is taken against the position the filter had then
   * and applied now, with the measurement variance inflated by the velocity uncertainty over
   * the lag. An approximation that is close for small lags (a few frames).
   */
  updateDelayed(xPx: number, yPx: number, lagSec: number, sigmaPx?: number, gravity = true): void {
    const { x, y } = this.require();
    requireNumber('lagSec', lagSec, true);
    requireNumber('xPx', Math.abs(xPx), true);
    requireNumber('yPx', Math.abs(yPx), true);
    const past = this.meanAt(-lagSec, gravity);
    const base = sigmaPx === undefined ? this.rPx2 : requireNumber('sigmaPx', sigmaPx) ** 2;
    const lag2 = lagSec * lagSec;
    // The measurement, moved forward by the model's displacement over the lag.
    this.x = updateAxis(x, xPx + (x.pos - past.xPx), base + lag2 * x.vv);
    this.y = updateAxis(y, yPx + (y.pos - past.yPx), base + lag2 * y.vv);
  }

  private require(): { x: Axis; y: Axis } {
    if (this.x === undefined || this.y === undefined)
      throw new Error('GravityKalman: call init first');
    return { x: this.x, y: this.y };
  }
}

function updateAxis(a: Axis, measured: number, r: number): Axis {
  const s = a.pp + r;
  const kPos = a.pp / s;
  const kVel = a.pv / s;
  const innovation = measured - a.pos;
  // Joseph-free form is fine here: P' = (I - K H) P with H = [1 0].
  return {
    pos: a.pos + kPos * innovation,
    vel: a.vel + kVel * innovation,
    pp: (1 - kPos) * a.pp,
    pv: (1 - kPos) * a.pv,
    vv: a.vv - kVel * a.pv,
  };
}
