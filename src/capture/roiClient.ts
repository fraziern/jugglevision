/**
 * Main-thread side of the ROI color search worker (SPEC 2.5). Takes a snapshot of the frame on
 * screen (`createImageBitmap`, a GPU-side copy that costs the main thread well under a
 * millisecond), hands it to the worker with the regions to search, and reports the answer when
 * it comes back. One job at a time: while one is running, new frames are skipped, so the color
 * updates arrive at whatever rate the worker sustains and never queue up.
 */
import type { RoiRegion, RoiResult } from '../track/roiSearch';

export type ToRoiWorker = {
  id: number;
  bitmap: ImageBitmap;
  mediaTimeSec: number;
  regions: readonly RoiRegion[];
};

export type FromRoiWorker =
  | { type: 'result'; id: number; mediaTimeSec: number; results: RoiResult[]; ms: number }
  | { type: 'error'; id: number; message: string };

/** The subset of Worker this class uses, so tests can pass a fake. */
export interface RoiWorkerLike {
  postMessage(message: ToRoiWorker, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (e: MessageEvent<FromRoiWorker>) => void): void;
  addEventListener(type: 'error', listener: (e: ErrorEvent) => void): void;
  terminate(): void;
}

const defaultCreateWorker = (): RoiWorkerLike =>
  new Worker(new URL('./roiWorker.ts', import.meta.url), { type: 'module' });

export class RoiClient {
  /** Called with the frame time the search was asked about, its results and the worker's ms. */
  onResult: (mediaTimeSec: number, results: RoiResult[], workerMs: number) => void = () => {
    /* set by the owner */
  };
  private worker: RoiWorkerLike | null = null;
  private nextId = 1;
  /** The job in flight, if any. */
  private inFlight: number | null = null;
  /** Bumped by `cancel`: answers and bitmaps from an older generation are dropped. */
  private generation = 0;

  constructor(private readonly createWorker: () => RoiWorkerLike = defaultCreateWorker) {}

  /** True while a job is running (or its bitmap is being made). */
  get busy(): boolean {
    return this.inFlight !== null;
  }

  /** Starts a search of the frame `video` is showing, unless one is still running. */
  async search(
    video: HTMLVideoElement,
    mediaTimeSec: number,
    regions: readonly RoiRegion[],
  ): Promise<void> {
    if (this.busy || regions.length === 0) return;
    const id = this.nextId++;
    const generation = this.generation;
    this.inFlight = id;
    try {
      const bitmap = await createImageBitmap(video);
      if (generation !== this.generation) {
        bitmap.close(); // cancelled while the bitmap was being made
        return;
      }
      try {
        this.start().postMessage({ id, bitmap, mediaTimeSec, regions }, [bitmap]);
      } catch (err) {
        bitmap.close(); // not transferred if posting failed
        throw err;
      }
    } catch (err) {
      console.warn('ROI search could not start', err);
      if (this.inFlight === id) this.inFlight = null;
    }
  }

  /** Forget the job in flight and ignore its answer (a seek, or another clip). */
  cancel(): void {
    this.generation++;
    this.inFlight = null;
  }

  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  private start(): RoiWorkerLike {
    if (this.worker !== null) return this.worker;
    const worker = this.createWorker();
    worker.addEventListener('message', (e) => {
      const msg = e.data;
      if (msg.id !== this.inFlight) return; // cancelled or stale
      this.inFlight = null;
      if (msg.type === 'error') console.warn('ROI search failed:', msg.message);
      else this.onResult(msg.mediaTimeSec, msg.results, msg.ms);
    });
    worker.addEventListener('error', (e) => {
      // A worker that failed to load or crashed never answers: drop it, so the next search
      // starts a new one instead of waiting forever.
      console.warn('ROI worker failed:', e.message);
      worker.terminate();
      if (this.worker === worker) this.worker = null;
      this.inFlight = null;
    });
    this.worker = worker;
    return worker;
  }
}
