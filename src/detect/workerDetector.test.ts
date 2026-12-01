import { describe, expect, it, vi } from 'vitest';
import type { DetectorConfig, FromWorker, ToWorker } from './detector';
import { DetectorResetError, WorkerDetector, type WorkerLike } from './workerDetector';

/** Fake worker: records posted messages; the test replies via `reply`. */
class FakeWorker implements WorkerLike {
  readonly posted: { msg: ToWorker; transfer: Transferable[] }[] = [];
  terminated = false;
  private readonly target = new EventTarget();

  postMessage(msg: ToWorker, transfer: Transferable[]): void {
    this.posted.push({ msg, transfer });
  }

  addEventListener(type: 'message' | 'error', listener: (e: never) => void): void {
    this.target.addEventListener(type, listener as EventListener);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(msg: FromWorker): void {
    this.target.dispatchEvent(new MessageEvent('message', { data: msg }));
  }

  lastId(): number {
    return this.posted.at(-1)?.msg.id ?? -1;
  }
}

const config: DetectorConfig = {
  modelUrl: '/models/yolo26n-320.onnx',
  inputSizePx: 320,
  backend: 'webgpu',
  classIds: [32],
  mergeAcrossClasses: false,
};

function fakeBitmap(): ImageBitmap {
  return { close: vi.fn(), width: 320, height: 180 };
}

async function readyDetector(): Promise<{ detector: WorkerDetector; worker: FakeWorker }> {
  const worker = new FakeWorker();
  const detector = new WorkerDetector(() => worker);
  const pending = detector.init(config);
  worker.reply({
    type: 'ready',
    id: worker.lastId(),
    ready: { backend: 'webgpu', fallbackReason: null, gpu: null, initMs: 5 },
  });
  await pending;
  return { detector, worker };
}

describe('WorkerDetector', () => {
  it('init sends the config and resolves with the ready info', async () => {
    const { worker } = await readyDetector();
    expect(worker.posted[0]?.msg).toMatchObject({ type: 'init', config });
  });

  it('detect transfers the bitmap and resolves with the matching result', async () => {
    const { detector, worker } = await readyDetector();
    const bitmap = fakeBitmap();
    const pending = detector.detect(bitmap, 1.5, 1920, 1080);
    const sent = worker.posted.at(-1);
    expect(sent?.msg).toMatchObject({ type: 'detect', mediaTimeSec: 1.5, sourceWidthPx: 1920 });
    expect(sent?.transfer).toEqual([bitmap]);
    const result = { mediaTimeSec: 1.5, detections: [], preMs: 1, inferMs: 2, postMs: 0.1 };
    worker.reply({ type: 'result', id: worker.lastId(), result });
    await expect(pending).resolves.toEqual(result);
  });

  it('matches replies by id, even out of order', async () => {
    const { detector, worker } = await readyDetector();
    const a = detector.detect(fakeBitmap(), 1, 10, 10);
    const idA = worker.lastId();
    const b = detector.detect(fakeBitmap(), 2, 10, 10);
    const idB = worker.lastId();
    const result = (t: number) => ({
      mediaTimeSec: t,
      detections: [],
      preMs: 0,
      inferMs: 0,
      postMs: 0,
    });
    worker.reply({ type: 'result', id: idB, result: result(2) });
    worker.reply({ type: 'result', id: idA, result: result(1) });
    await expect(a).resolves.toMatchObject({ mediaTimeSec: 1 });
    await expect(b).resolves.toMatchObject({ mediaTimeSec: 2 });
  });

  it('a worker error reply rejects that request with its message', async () => {
    const { detector, worker } = await readyDetector();
    const pending = detector.detect(fakeBitmap(), 1, 10, 10);
    worker.reply({ type: 'error', id: worker.lastId(), message: 'model exploded' });
    await expect(pending).rejects.toThrow('model exploded');
  });

  it('re-init terminates the old worker and rejects its pending requests as reset', async () => {
    const workers: FakeWorker[] = [];
    const detector = new WorkerDetector(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
    const first = detector.init(config);
    const second = detector.init({ ...config, backend: 'wasm' });
    await expect(first).rejects.toBeInstanceOf(DetectorResetError);
    expect(workers[0]?.terminated).toBe(true);
    // A late reply from the old worker is ignored.
    workers[0]?.reply({
      type: 'ready',
      id: 1,
      ready: { backend: 'webgpu', fallbackReason: null, gpu: null, initMs: 0 },
    });
    const w2 = workers[1];
    w2?.reply({
      type: 'ready',
      id: w2.lastId(),
      ready: { backend: 'wasm', fallbackReason: null, gpu: null, initMs: 0 },
    });
    await expect(second).resolves.toMatchObject({ backend: 'wasm' });
  });

  it('detect before init rejects and closes the bitmap', async () => {
    const detector = new WorkerDetector(() => new FakeWorker());
    const close = vi.fn();
    const bitmap: ImageBitmap = { close, width: 320, height: 180 };
    await expect(detector.detect(bitmap, 0, 10, 10)).rejects.toThrow(/not initialized/);
    expect(close).toHaveBeenCalled();
  });
});
