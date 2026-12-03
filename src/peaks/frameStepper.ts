import { clipUrl, readClipMoov } from '../labeler/api';
import { frameIndexAt, frameTimesFromMoov, seekTimeFor } from '../labeler/mp4Index';

/** Forward steps of up to this many frames play to the frame instead of seeking (see `moveVideoTo`). */
const maxPlayStepFrames = 8;
/** Backward steps up to this far re-decode a short run ending on the target (see `moveVideoTo`). */
const maxBackStepFrames = 24;
/** Frames decoded before the target on a backward step, kept so the next steps back are free. */
const backPrefetchFrames = 16;
/** Decoded frames kept for stepping back (full-size bitmaps, ~8 MB each at 1080p). */
const cacheFrames = 28;

/** Reported and indexed frame times agree to well under this. */
const frameMatchSec = 0.0005;

interface Shown {
  index: number;
  bitmap: ImageBitmap;
}

/**
 * Plays a clip and shows any frame by index, exactly: the frame times come from the MP4's own
 * index (not estimated from a frame rate), and a seek goes to the middle of the frame's display
 * interval and waits for that very frame. `frameT` is the presentation time Chrome reports for
 * the frame on screen, the same clock the app's pipeline uses (rVFC `mediaTime`).
 *
 * A seek decodes from the previous keyframe, hundreds of ms far into a clip. So stepping forward
 * plays a frame at a time (cheap), and the frames the video moves past are kept as bitmaps:
 * stepping back shows them without touching the video. A backward step that isn't cached seeks
 * a few frames earlier and plays forward, keeping those frames for the next steps back.
 */
export class FrameStepper {
  readonly video = document.createElement('video');
  /** Called when the frame on screen changes (playback, a step, a seek). */
  onFrame: (() => void) | null = null;
  private timesSec: number[] = [];
  private offsetSec = 0;
  private waiters: (() => void)[] = [];
  /** Presentation time of the frame the video itself is on (rVFC mediaTime). */
  private videoT: number | null = null;
  /** A cached frame shown instead of the video's own, or null when the video is on screen. */
  private shown: Shown | null = null;
  private readonly cache = new Map<number, ImageBitmap>();
  private pending: Promise<void>[] = [];
  /** Bumped by `load`, so a bitmap finishing for a previous clip is dropped. */
  private epoch = 0;
  /** True while a step moves the video: presented frames are cached, not announced. */
  private capturing = false;
  private quiet = false;
  /** True from `play()` until paused: the Play button's state, not the video's. */
  private userPlaying = false;

  constructor(parent: HTMLElement) {
    this.video.className = 'labeler-video';
    this.video.muted = true;
    this.video.preload = 'auto';
    // In the page, under the canvas: Chrome only presents (and reports) frames it composites.
    parent.prepend(this.video);
    const onVideoFrame: VideoFrameRequestCallback = (_now, meta) => {
      this.videoT = meta.mediaTime;
      if (this.capturing) this.capture(this.indexAt(meta.mediaTime));
      const waiters = this.waiters;
      this.waiters = [];
      for (const w of waiters) w();
      if (!this.quiet) this.onFrame?.();
      this.video.requestVideoFrameCallback(onVideoFrame);
    };
    this.video.requestVideoFrameCallback(onVideoFrame);
  }

  get frameCount(): number {
    return this.timesSec.length;
  }

  get durationSec(): number {
    return this.video.duration;
  }

  /** What to draw: the cached frame being shown, else the video. */
  get image(): CanvasImageSource {
    return this.shown?.bitmap ?? this.video;
  }

  /** Presentation time of the frame on screen, or null before the first frame. */
  get frameT(): number | null {
    if (this.shown !== null) return this.timeOf(this.shown.index);
    return this.videoT;
  }

  /** Index of the frame on screen. */
  get index(): number {
    return this.shown?.index ?? this.videoIndex();
  }

  /** True while the user's playback runs (stepping plays the video internally without this). */
  get playing(): boolean {
    return this.userPlaying && !this.video.paused;
  }

  private timeOf(i: number): number {
    return (this.timesSec[i] ?? 0) + this.offsetSec;
  }

  private indexAt(mediaTime: number): number {
    return frameIndexAt(this.timesSec, mediaTime - this.offsetSec, frameMatchSec);
  }

  private videoIndex(): number {
    return this.indexAt(this.videoT ?? 0);
  }

  private videoAt(i: number): boolean {
    return this.videoT !== null && Math.abs(this.videoT - this.timeOf(i)) < frameMatchSec;
  }

  async load(clip: string): Promise<void> {
    this.epoch++;
    this.clearCache();
    this.shown = null;
    this.videoT = null;
    this.userPlaying = false;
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
    // (The frame callback sets videoT while we wait, so read it through a method.)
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

  /** Shows the frame `frames` steps from the one on screen (negative: back). */
  async step(frames: number): Promise<void> {
    await this.settle();
    await this.show(this.index + frames);
  }

  /** Shows frame `index` (clamped to the clip). */
  async show(index: number): Promise<void> {
    await this.settle();
    const i = Math.min(Math.max(index, 0), this.timesSec.length - 1);
    if (this.shown !== null ? this.shown.index === i : this.videoAt(i)) return;
    const cached = this.cache.get(i);
    if (cached !== undefined) {
      this.shown = { index: i, bitmap: cached };
      this.onFrame?.();
      return;
    }
    // The video is about to leave the frame it is on: keep it for stepping back.
    await this.captureVideoFrame();
    await this.moveVideoTo(i);
  }

  /** Shows the frame displayed at `tSec` (a time as Chrome reports it). */
  showTime(tSec: number): Promise<void> {
    return this.show(this.indexAt(tSec));
  }

  /** Plays from the frame on screen at `rate` (1 = real time). Frames arrive via `onFrame`. */
  async play(rate: number): Promise<void> {
    if (this.shown !== null) await this.moveVideoTo(this.shown.index);
    this.video.playbackRate = rate;
    this.userPlaying = true;
    await this.video.play();
  }

  pause(): void {
    this.userPlaying = false;
    this.video.pause();
  }

  /**
   * Pauses playback and lets the last playback frame land, so the frame on screen is the one
   * the video is on. (A frame can still be presented just after pause().)
   */
  private async settle(): Promise<void> {
    if (this.video.paused) return;
    this.pause();
    await this.nextFrame(150);
  }

  /**
   * Makes the video show frame `i` (then `shown` is null). Cheapest way first: a short forward
   * step plays; a short backward step seeks a few frames earlier and plays up to `i`, caching
   * the frames on the way; anything else seeks. If playing overshoots, `i` was cached on the way.
   */
  private async moveVideoTo(i: number): Promise<void> {
    this.quiet = true;
    try {
      const ahead = i - this.videoIndex();
      if (ahead >= 1 && ahead <= maxPlayStepFrames) {
        this.capturing = true;
        await this.playTo(this.timeOf(i), 0.25);
      } else if (ahead < 0 && ahead >= -maxBackStepFrames) {
        this.capturing = true;
        const start = Math.max(0, i - backPrefetchFrames);
        await this.seekExact(start);
        if (start < i) await this.playTo(this.timeOf(i), 1);
      }
      this.capturing = false;
      await Promise.all(this.pending);
      this.pending = [];
      const cached = this.cache.get(i);
      if (this.videoAt(i)) this.shown = null;
      else if (cached !== undefined) this.shown = { index: i, bitmap: cached };
      else {
        await this.seekExact(i);
        this.shown = null;
      }
    } finally {
      this.capturing = false;
      this.quiet = false;
    }
    this.onFrame?.();
  }

  /** Plays forward and pauses at the frame at `expectSec` (or after a timeout). */
  private async playTo(expectSec: number, rate: number): Promise<void> {
    this.video.playbackRate = rate;
    try {
      await this.video.play();
      const deadlineMs = performance.now() + 2000;
      while (!this.reached(expectSec) && performance.now() < deadlineMs) {
        await this.nextFrame(deadlineMs - performance.now());
      }
    } finally {
      this.video.pause();
    }
    await this.nextFrame(40); // a frame presented just after the pause
  }

  private reached(expectSec: number): boolean {
    return this.videoT !== null && this.videoT > expectSec - frameMatchSec;
  }

  /** Seeks to the middle of frame `i`'s display interval and waits for exactly that frame. */
  private async seekExact(i: number): Promise<void> {
    if (this.videoAt(i)) return;
    const seekSec =
      seekTimeFor(this.timesSec, i, this.video.duration - this.offsetSec) + this.offsetSec;
    // A frame left over from playback can arrive after the seek and replace the wanted one:
    // seek again once before giving up.
    for (let attempt = 0; attempt < 2 && !this.videoAt(i); attempt++) {
      this.video.currentTime = seekSec;
      const deadlineMs = performance.now() + 3000;
      while (!this.videoAt(i) && performance.now() < deadlineMs) {
        await this.nextFrame(deadlineMs - performance.now());
      }
    }
    if (!this.videoAt(i)) {
      throw new Error(
        `Expected frame ${String(i)} at ${this.timeOf(i).toFixed(4)} s, the video shows ${this.videoT?.toFixed(4) ?? 'nothing'}: the frame index doesn't match this clip`,
      );
    }
  }

  // --- frame cache -------------------------------------------------------------------------

  /** Keeps the frame the video is on, if the video is what is on screen. */
  private async captureVideoFrame(): Promise<void> {
    if (this.shown !== null || this.videoT === null) return;
    const i = this.videoIndex();
    if (this.cache.has(i)) return;
    const epoch = this.epoch;
    const bitmap = await createImageBitmap(this.video);
    this.store(i, bitmap, epoch);
  }

  /** Starts keeping the frame the video presents now (called from the frame callback). */
  private capture(i: number): void {
    if (this.cache.has(i)) return;
    const epoch = this.epoch;
    this.pending.push(
      createImageBitmap(this.video).then((bitmap) => {
        this.store(i, bitmap, epoch);
      }),
    );
  }

  private store(i: number, bitmap: ImageBitmap, epoch: number): void {
    if (epoch !== this.epoch || this.cache.has(i)) {
      bitmap.close();
      return;
    }
    this.cache.set(i, bitmap);
    // Over the limit: drop the frames farthest from this one (never the one on screen).
    while (this.cache.size > cacheFrames) {
      let farthest = -1;
      let farthestDistance = -1;
      for (const k of this.cache.keys()) {
        if (k === this.shown?.index) continue;
        const d = Math.abs(k - i);
        if (d > farthestDistance) {
          farthest = k;
          farthestDistance = d;
        }
      }
      if (farthest < 0) break;
      this.cache.get(farthest)?.close();
      this.cache.delete(farthest);
    }
  }

  private clearCache(): void {
    for (const bitmap of this.cache.values()) bitmap.close();
    this.cache.clear();
    this.pending = [];
  }

  private presented(): number | null {
    return this.videoT;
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
