import { clipUrl, readClipMoov } from '../labeler/api';
import { frameIndexAt, frameTimesFromMoov, seekTimeFor } from '../labeler/mp4Index';

/** Steps of up to this many frames forward play instead of seeking (see `show`). */
const maxPlayStepFrames = 8;

/** Reported and indexed frame times agree to well under this. */
const frameMatchSec = 0.0005;

/**
 * Plays a clip and shows any frame by index, exactly: the frame times come from the MP4's own
 * index (not estimated from a frame rate), and a seek goes to the middle of the frame's display
 * interval and waits for that very frame. `frameT` is the presentation time Chrome reports for
 * the frame on screen, the same clock the app's pipeline uses (rVFC `mediaTime`).
 */
export class FrameStepper {
  readonly video = document.createElement('video');
  /** Presentation time of the frame on screen, or null before the first frame. */
  frameT: number | null = null;
  /** Called on each presented frame (during playback, and after a seek). */
  onFrame: (() => void) | null = null;
  private timesSec: number[] = [];
  private offsetSec = 0;
  private waiters: (() => void)[] = [];
  /** True from `play()` until paused: the Play button's state (stepping plays the video too). */
  private userPlaying = false;

  constructor(parent: HTMLElement) {
    this.video.className = 'labeler-video';
    this.video.muted = true;
    this.video.preload = 'auto';
    // In the page, under the canvas: Chrome only presents (and reports) frames it composites.
    parent.prepend(this.video);
    const onFrame: VideoFrameRequestCallback = (_now, meta) => {
      this.frameT = meta.mediaTime;
      const waiters = this.waiters;
      this.waiters = [];
      for (const w of waiters) w();
      this.onFrame?.();
      this.video.requestVideoFrameCallback(onFrame);
    };
    this.video.requestVideoFrameCallback(onFrame);
  }

  get frameCount(): number {
    return this.timesSec.length;
  }

  get durationSec(): number {
    return this.video.duration;
  }

  /** Index of the frame on screen. */
  get index(): number {
    return frameIndexAt(this.timesSec, (this.frameT ?? 0) - this.offsetSec, frameMatchSec);
  }

  async load(clip: string): Promise<void> {
    this.frameT = null;
    const loaded = new Promise<void>((resolve, reject) => {
      this.video.addEventListener(
        'loadeddata',
        () => {
          resolve();
        },
        { once: true },
      );
      this.video.addEventListener(
        'error',
        () => {
          reject(new Error(`Can't play ${clip}`));
        },
        {
          once: true,
        },
      );
    });
    this.video.src = clipUrl(clip);
    const [moov] = await Promise.all([readClipMoov(clip), loaded]);
    this.timesSec = frameTimesFromMoov(moov);
    this.offsetSec = 0;
    if (this.timesSec.length === 0) throw new Error(`${clip} has no video frames`);
    // Calibrate: the first frame gives the offset between the index and Chrome's times.
    // (The frame callback sets frameT while we wait, so read it through a method.)
    if (this.presented() === null) await this.nextFrame(1000);
    if (this.presented() === null) {
      this.video.currentTime = 0;
      await this.nextFrame(2000);
    }
    const firstT = this.presented();
    if (firstT === null) throw new Error('The video shows no frame');
    this.offsetSec = firstT - (this.timesSec[0] ?? 0);
    if (this.timesSec.length > 1) {
      await this.show(1);
      await this.show(0);
    }
  }

  /**
   * Pauses and lets the last playback frame land, so `frameT` is the frame actually on screen.
   * (A frame can still be presented just after pause(); stepping from a stale `frameT` would
   * seek to a frame the video has already passed.)
   */
  private async settle(): Promise<void> {
    if (this.video.paused) return;
    this.pause();
    await this.nextFrame(150);
  }

  /** Shows the frame `frames` steps from the one on screen (negative: back). */
  async step(frames: number): Promise<void> {
    await this.settle();
    await this.show(this.index + frames);
  }

  /** Shows frame `index` (clamped to the clip). */
  async show(index: number): Promise<void> {
    await this.settle();
    const i = Math.min(Math.max(index, 0), this.timesSec.length - 1);
    const expectSec = (this.timesSec[i] ?? 0) + this.offsetSec;
    if (this.frameT !== null && Math.abs(this.frameT - expectSec) < frameMatchSec) return;
    // A seek decodes from the previous keyframe, which far into a clip costs hundreds of ms a
    // step; playing a frame or two forward just decodes the next one. Try that for small steps.
    const ahead = i - this.index;
    if (ahead >= 1 && ahead <= maxPlayStepFrames && (await this.playTo(expectSec))) return;
    const seekSec =
      seekTimeFor(this.timesSec, i, this.video.duration - this.offsetSec) + this.offsetSec;
    const matches = (): boolean =>
      this.frameT !== null && Math.abs(this.frameT - expectSec) < frameMatchSec;
    // A frame left over from playback can arrive after the seek and replace the wanted one:
    // seek again once before giving up.
    for (let attempt = 0; attempt < 2 && !matches(); attempt++) {
      this.video.currentTime = seekSec;
      const deadlineMs = performance.now() + 3000;
      while (!matches() && performance.now() < deadlineMs) {
        await this.nextFrame(deadlineMs - performance.now());
      }
    }
    if (!matches()) {
      throw new Error(
        `Expected frame ${String(i)} at ${expectSec.toFixed(4)} s, the video shows ${this.frameT?.toFixed(4) ?? 'nothing'}: the frame index doesn't match this clip`,
      );
    }
  }

  /**
   * Plays forward and pauses on the frame at `expectSec`. False if it overshot or timed out (the
   * caller then seeks). Slow playback, so the pause lands before the next frame is presented.
   */
  private async playTo(expectSec: number): Promise<boolean> {
    const matches = (): boolean =>
      this.frameT !== null && Math.abs(this.frameT - expectSec) < frameMatchSec;
    const reached = (): boolean => this.frameT !== null && this.frameT > expectSec - frameMatchSec;
    this.video.playbackRate = 0.25;
    try {
      await this.video.play();
      const deadlineMs = performance.now() + 1500;
      while (!reached() && performance.now() < deadlineMs) {
        await this.nextFrame(deadlineMs - performance.now());
      }
    } finally {
      this.video.pause();
    }
    await this.nextFrame(40); // a frame presented just after the pause
    return matches();
  }

  /** Shows the frame displayed at `tSec` (a time as Chrome reports it). */
  showTime(tSec: number): Promise<void> {
    return this.show(frameIndexAt(this.timesSec, tSec - this.offsetSec, frameMatchSec));
  }

  /** Plays from the frame on screen at `rate` (1 = real time). Frames arrive via `onFrame`. */
  play(rate: number): Promise<void> {
    this.video.playbackRate = rate;
    this.userPlaying = true;
    return this.video.play();
  }

  pause(): void {
    this.userPlaying = false;
    this.video.pause();
  }

  get playing(): boolean {
    return this.userPlaying && !this.video.paused;
  }

  private presented(): number | null {
    return this.frameT;
  }

  private nextFrame(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
