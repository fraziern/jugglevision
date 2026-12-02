import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoiClient, type FromRoiWorker, type RoiWorkerLike, type ToRoiWorker } from './roiClient';

class FakeWorker implements RoiWorkerLike {
  sent: ToRoiWorker[] = [];
  private onMessage: ((e: MessageEvent<FromRoiWorker>) => void) | null = null;
  private onError: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  failPosts = false;
  postMessage(message: ToRoiWorker): void {
    if (this.failPosts) throw new Error('DataCloneError');
    this.sent.push(message);
  }
  addEventListener(type: 'message' | 'error', listener: never): void {
    if (type === 'message') this.onMessage = listener;
    else this.onError = listener;
  }
  crash(): void {
    this.onError?.({ message: 'script failed' } as ErrorEvent);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(msg: FromRoiWorker): void {
    this.onMessage?.({ data: msg } as MessageEvent<FromRoiWorker>);
  }
}

const region = { id: 1, xPx: 10, yPx: 10, halfPx: 20, windowRadiusPx: 10, hueDeg: 120 };
const video = {} as HTMLVideoElement;
/** Lets the awaited createImageBitmap continue. */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(): { client: RoiClient; worker: FakeWorker; closed: number[] } {
  const closed: number[] = [];
  let n = 0;
  vi.stubGlobal('createImageBitmap', () => {
    const id = ++n;
    return Promise.resolve({ close: () => closed.push(id) });
  });
  const worker = new FakeWorker();
  return { client: new RoiClient(() => worker), worker, closed };
}

describe('RoiClient', () => {
  it('sends one job at a time and reports the answer', async () => {
    const { client, worker } = setup();
    const results: number[] = [];
    client.onResult = (t) => results.push(t);
    await client.search(video, 1.5, [region]);
    expect(client.busy).toBe(true);
    await client.search(video, 1.6, [region]); // skipped: one is in flight
    expect(worker.sent).toHaveLength(1);
    worker.reply({
      type: 'result',
      id: worker.sent[0]?.id ?? -1,
      mediaTimeSec: 1.5,
      results: [],
      ms: 5,
    });
    expect(results).toEqual([1.5]);
    expect(client.busy).toBe(false);
    await client.search(video, 1.7, [region]);
    expect(worker.sent).toHaveLength(2);
  });

  it('does not start without regions', async () => {
    const { client, worker } = setup();
    await client.search(video, 1, []);
    expect(worker.sent).toHaveLength(0);
    expect(client.busy).toBe(false);
  });

  it('ignores the answer of a job that was cancelled', async () => {
    const { client, worker } = setup();
    const results: number[] = [];
    client.onResult = (t) => results.push(t);
    await client.search(video, 2, [region]);
    client.cancel();
    expect(client.busy).toBe(false);
    worker.reply({
      type: 'result',
      id: worker.sent[0]?.id ?? -1,
      mediaTimeSec: 2,
      results: [],
      ms: 1,
    });
    expect(results).toEqual([]);
  });

  it('closes a bitmap that was made for a search cancelled meanwhile', async () => {
    const { client, worker, closed } = setup();
    const pending = client.search(video, 3, [region]);
    client.cancel();
    await pending;
    await tick();
    expect(worker.sent).toHaveLength(0);
    expect(closed).toEqual([1]);
  });

  it('is free again after the worker reports an error', async () => {
    const { client, worker } = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await client.search(video, 4, [region]);
    worker.reply({ type: 'error', id: worker.sent[0]?.id ?? -1, message: 'boom' });
    expect(client.busy).toBe(false);
  });

  it('drops a crashed worker and starts a new one for the next search', async () => {
    const closed: number[] = [];
    let n = 0;
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ close: () => closed.push(++n) }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const workers: FakeWorker[] = [];
    const client = new RoiClient(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
    await client.search(video, 1, [region]);
    expect(client.busy).toBe(true);
    workers[0]?.crash();
    expect(workers[0]?.terminated).toBe(true);
    expect(client.busy).toBe(false);
    await client.search(video, 2, [region]);
    expect(workers).toHaveLength(2);
    expect(workers[1]?.sent).toHaveLength(1);
  });

  it('closes the bitmap and is free again when posting to the worker throws', async () => {
    const { client, worker, closed } = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    worker.failPosts = true;
    await client.search(video, 5, [region]);
    expect(closed).toEqual([1]);
    expect(client.busy).toBe(false);
  });
});
