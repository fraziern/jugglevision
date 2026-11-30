import type {
  DetectionResult,
  Detector,
  DetectorConfig,
  DetectorReady,
  FromWorker,
  ToWorker,
} from './detector';

/** Rejection reason for requests cut off by init()/dispose() before they completed. */
export class DetectorResetError extends Error {
  constructor() {
    super('Detector was reset before the request completed');
    this.name = 'DetectorResetError';
  }
}

/** The subset of Worker this class uses, so tests can pass a fake. */
export interface WorkerLike {
  postMessage(message: ToWorker, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (e: MessageEvent<FromWorker>) => void): void;
  addEventListener(type: 'error', listener: (e: ErrorEvent) => void): void;
  terminate(): void;
}

interface Pending {
  resolve: (msg: FromWorker) => void;
  reject: (err: Error) => void;
}

const defaultCreateWorker = (): WorkerLike =>
  new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' });

/**
 * Detector running ORT in a Web Worker (detector.worker.ts). init() starts a fresh worker,
 * so switching model or backend never mixes state; requests still pending on the old
 * worker reject with DetectorResetError.
 */
export class WorkerDetector implements Detector {
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(private readonly createWorker: () => WorkerLike = defaultCreateWorker) {}

  async init(config: DetectorConfig): Promise<DetectorReady> {
    this.dispose();
    const worker = this.createWorker();
    this.worker = worker;
    worker.addEventListener('message', (e) => {
      if (this.worker === worker) this.settle(e.data);
    });
    worker.addEventListener('error', (e) => {
      if (this.worker === worker) this.rejectAll(new Error(e.message || 'Detector worker failed'));
    });
    const reply = await this.request({ type: 'init', id: this.nextId++, config }, []);
    if (reply.type !== 'ready') throw new Error(`Unexpected reply ${reply.type} to init`);
    return reply.ready;
  }

  async detect(
    bitmap: ImageBitmap,
    mediaTimeSec: number,
    sourceWidthPx: number,
    sourceHeightPx: number,
  ): Promise<DetectionResult> {
    const msg: ToWorker = {
      type: 'detect',
      id: this.nextId++,
      bitmap,
      mediaTimeSec,
      sourceWidthPx,
      sourceHeightPx,
    };
    const reply = await this.request(msg, [bitmap]);
    if (reply.type !== 'result') throw new Error(`Unexpected reply ${reply.type} to detect`);
    return reply.result;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.rejectAll(new DetectorResetError());
  }

  private request(msg: ToWorker, transfer: Transferable[]): Promise<FromWorker> {
    const worker = this.worker;
    if (worker === null) {
      if (msg.type === 'detect') msg.bitmap.close();
      return Promise.reject(new Error('Detector not initialised'));
    }
    return new Promise<FromWorker>((resolve, reject) => {
      this.pending.set(msg.id, { resolve, reject });
      worker.postMessage(msg, transfer);
    });
  }

  private settle(msg: FromWorker): void {
    const pending = this.pending.get(msg.id);
    if (pending === undefined) return;
    this.pending.delete(msg.id);
    if (msg.type === 'error') pending.reject(new Error(msg.message));
    else pending.resolve(msg);
  }

  private rejectAll(err: Error): void {
    for (const pending of this.pending.values()) pending.reject(err);
    this.pending.clear();
  }
}
