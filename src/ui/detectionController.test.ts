// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DetectionResult, Detector, DetectorConfig, DetectorReady } from '../detect/detector';
import { DetectorResetError } from '../detect/workerDetector';
import { DetectionController } from './detectionController';
import { availableModels } from '../detect/models';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (err: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Detector whose init/detect calls the test settles by hand. */
class FakeDetector implements Detector {
  readonly inits: Deferred<DetectorReady>[] = [];
  readonly detects: { mediaTimeSec: number; done: Deferred<DetectionResult> }[] = [];
  disposed = 0;

  readonly configs: DetectorConfig[] = [];

  init(config: DetectorConfig): Promise<DetectorReady> {
    this.configs.push(config);
    const d = deferred<DetectorReady>();
    this.inits.push(d);
    return d.promise;
  }

  detect(bitmap: ImageBitmap, mediaTimeSec: number): Promise<DetectionResult> {
    bitmap.close();
    const done = deferred<DetectionResult>();
    this.detects.push({ mediaTimeSec, done });
    return done.promise;
  }

  dispose(): void {
    this.disposed++;
    for (const d of this.inits) d.reject(new DetectorResetError());
    for (const d of this.detects) d.done.reject(new DetectorResetError());
  }
}

const readyInfo: DetectorReady = { backend: 'webgpu', fallbackReason: null, gpu: null, initMs: 1 };
const result = (t: number, n = 3): DetectionResult => ({
  mediaTimeSec: t,
  detections: Array.from({ length: n }, () => ({
    box: { x1: 0, y1: 0, x2: 10, y2: 10 },
    score: 0.9,
    classId: 32,
  })),
  preMs: 1,
  inferMs: 5,
  postMs: 0.1,
});

/** Lets queued promise callbacks (createImageBitmap → detect → then) run. */
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

let bitmapCloses = 0;
let pendingBitmap: Deferred<ImageBitmap> | null = null;

beforeEach(() => {
  bitmapCloses = 0;
  pendingBitmap = null;
  vi.stubGlobal('createImageBitmap', () => {
    const bitmap = {
      width: 10,
      height: 10,
      close: () => {
        bitmapCloses++;
      },
    };
    if (pendingBitmap !== null) return pendingBitmap.promise.then(() => bitmap);
    return Promise.resolve(bitmap);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Starts on yolo26n-320 (the dev default is ball-416) unless told otherwise. */
function setup(
  models = availableModels(true),
  startModel = 'yolo26n-320',
): {
  controller: DetectionController;
  detector: FakeDetector;
  video: HTMLVideoElement;
  modelSelect: HTMLSelectElement;
  backendSelect: HTMLSelectElement;
  classSelect: HTMLSelectElement;
} {
  const modelSelect = document.createElement('select');
  const off = document.createElement('option');
  off.value = 'off';
  modelSelect.append(off);
  const backendSelect = document.createElement('select');
  for (const value of ['webgpu', 'wasm']) {
    const o = document.createElement('option');
    o.value = value;
    backendSelect.append(o);
  }
  const classSelect = document.createElement('select');
  for (const value of ['balls', 'all']) {
    const o = document.createElement('option');
    o.value = value;
    classSelect.append(o);
  }
  const detector = new FakeDetector();
  const controller = new DetectionController(
    { modelSelect, backendSelect, classSelect },
    detector,
    '/',
    models,
  );
  modelSelect.value = startModel;
  const video = document.createElement('video');
  Object.defineProperty(video, 'videoWidth', { value: 1920 });
  Object.defineProperty(video, 'videoHeight', { value: 1080 });
  return { controller, detector, video, modelSelect, backendSelect, classSelect };
}

async function readyController(): Promise<ReturnType<typeof setup>> {
  const s = setup();
  const configuring = s.controller.configure();
  s.detector.inits[0]?.resolve(readyInfo);
  await configuring;
  return s;
}

describe('DetectionController', () => {
  it('keeps only sports balls by default; "All (debug)" re-inits keeping every class', async () => {
    const { detector, classSelect } = await readyController();
    expect(detector.configs[0]?.classIds).toEqual([32]);
    classSelect.value = 'all';
    classSelect.dispatchEvent(new Event('change'));
    expect(detector.configs).toHaveLength(2);
    expect(detector.configs[1]?.classIds).toBeNull();
  });

  it('the HUD balls line counts only sports balls when other classes are shown', async () => {
    const { controller, detector, video } = await readyController();
    controller.detectFrame(video, 1);
    await flush();
    const mixed = result(1, 2);
    mixed.detections.push({ box: { x1: 0, y1: 0, x2: 5, y2: 5 }, score: 0.9, classId: 0 });
    detector.detects[0]?.done.resolve(mixed);
    await flush();
    expect(controller.detections).toHaveLength(3);
    expect(controller.hudLines().find(([label]) => label === 'balls')?.[1]).toBe('2');
  });

  it('the fine-tuned ball model loads from fixtures-private and counts every class as a ball', async () => {
    const { controller, detector, video, modelSelect } = await readyController();
    modelSelect.value = 'ball-416';
    modelSelect.dispatchEvent(new Event('change'));
    expect(detector.configs[1]).toMatchObject({
      modelUrl: '/fixtures-private/models/ball-416.onnx',
      inputSizePx: 416,
      classIds: null,
      mergeAcrossClasses: true,
    });
    detector.inits[1]?.resolve(readyInfo);
    await flush();
    controller.detectFrame(video, 1);
    await flush();
    const colors = result(1, 0);
    for (const classId of [0, 1, 2, 3]) {
      colors.detections.push({ box: { x1: 0, y1: 0, x2: 5, y2: 5 }, score: 0.9, classId });
    }
    detector.detects[0]?.done.resolve(colors);
    await flush();
    expect(controller.currentModel?.id).toBe('ball-416');
    expect(controller.hudLines().find(([label]) => label === 'balls')?.[1]).toBe('4');
  });

  it('a production build offers only the public models', () => {
    const { modelSelect } = setup(availableModels(false));
    const ids = [...modelSelect.options].map((o) => o.value);
    expect(ids).toEqual(['off', 'yolo26n-320', 'yolo26n-416', 'yolo11n-320', 'yolo11n-416']);
  });

  it('the class menu filters a COCO model but not the ball model (every class is a ball)', async () => {
    const { detector, modelSelect, classSelect } = await readyController();
    const classIdsFor = (
      model: string,
      classes: string,
    ): DetectorConfig['classIds'] | undefined => {
      const before = detector.configs.length;
      modelSelect.value = model;
      classSelect.value = classes;
      modelSelect.dispatchEvent(new Event('change'));
      // A fresh config for the model just chosen, not one left over from the last change.
      expect(detector.configs).toHaveLength(before + 1);
      expect(detector.configs.at(-1)?.modelUrl).toMatch(new RegExp(`/${model}\\.onnx$`));
      return detector.configs.at(-1)?.classIds;
    };
    expect(classIdsFor('yolo26n-320', 'balls')).toEqual([32]);
    expect(classIdsFor('yolo26n-320', 'all')).toBeNull();
    expect(classIdsFor('ball-416', 'balls')).toBeNull();
    expect(classIdsFor('ball-416', 'all')).toBeNull();
  });

  it('a seek or source switch during model loading does not leave it stuck loading', async () => {
    const { controller, detector } = setup();
    const configuring = controller.configure();
    controller.clearResults(); // e.g. ?clip= opens a clip, or a seek, while the model loads
    detector.inits[0]?.resolve(readyInfo);
    await configuring;
    expect(controller.isReady).toBe(true);
    expect(controller.hudLines()[0]).toEqual(['detector', 'webgpu · yolo26n-320']);
  });

  it('shows the GPU WebGPU runs on, and merges across classes only for the ball model', async () => {
    const { controller, detector } = setup();
    const configuring = controller.configure();
    expect(detector.configs[0]?.mergeAcrossClasses).toBe(false);
    detector.inits[0]?.resolve({ ...readyInfo, gpu: 'nvidia ampere' });
    await configuring;
    expect(controller.hudLines()[0]).toEqual(['detector', 'webgpu (nvidia ampere) · yolo26n-320']);
  });

  it('adds a hint to the detector line when WebGPU likely runs on an integrated GPU', async () => {
    const ua = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Windows NT 10.0)');
    const { controller, detector } = setup();
    const configuring = controller.configure();
    try {
      detector.inits[0]?.resolve({ ...readyInfo, gpu: 'amd gcn-5' });
      await configuring;
      expect(controller.hudLines()[0]?.[1]).toMatch(
        /^webgpu \(amd gcn-5\) · yolo26n-320 · likely integrated GPU/,
      );
    } finally {
      ua.mockRestore();
    }
  });

  it('keeps one detection in flight even across seeks, and drops pre-seek results', async () => {
    const { controller, detector, video } = await readyController();
    controller.detectFrame(video, 1);
    await flush();
    controller.clearResults(); // seek
    controller.detectFrame(video, 5); // must not queue a second detection
    await flush();
    expect(detector.detects).toHaveLength(1);
    detector.detects[0]?.done.resolve(result(1));
    await flush();
    expect(controller.detections).toHaveLength(0); // pre-seek result dropped
    controller.detectFrame(video, 5);
    await flush();
    expect(detector.detects).toHaveLength(2);
    detector.detects[1]?.done.resolve(result(5, 2));
    await flush();
    expect(controller.detections).toHaveLength(2);
  });

  it('a paused seek during a detection still gets the new frame detected', async () => {
    const { controller, detector, video } = await readyController();
    Object.defineProperty(video, 'paused', { value: true });
    Object.defineProperty(video, 'currentTime', { value: 7, writable: true });
    controller.detectFrame(video, 1);
    await flush();
    controller.clearResults(); // paused seek
    controller.detectFrame(video, 7); // in flight: remembered, not dropped
    await flush();
    expect(detector.detects).toHaveLength(1);
    detector.detects[0]?.done.resolve(result(1));
    await flush();
    expect(detector.detects.map((d) => d.mediaTimeSec)).toEqual([1, 7]);
    detector.detects[1]?.done.resolve(result(7, 2));
    await flush();
    expect(controller.detections).toHaveLength(2);
  });

  it('a source switch forgets a remembered paused frame of the old source', async () => {
    const { controller, detector, video } = await readyController();
    Object.defineProperty(video, 'paused', { value: true });
    controller.detectFrame(video, 1);
    await flush();
    controller.detectFrame(video, 2); // remembered while in flight
    controller.clearResults(); // source switch (deactivate)
    detector.detects[0]?.done.resolve(result(1));
    await flush();
    expect(detector.detects).toHaveLength(1);
  });

  it('a reconfigure while a frame is being captured closes that frame instead of sending it', async () => {
    const { controller, detector, video } = await readyController();
    pendingBitmap = deferred<ImageBitmap>();
    controller.detectFrame(video, 1);
    const reconfiguring = controller.configure(); // e.g. backend switched to WASM
    pendingBitmap.resolve({} as ImageBitmap);
    await flush();
    expect(detector.detects).toHaveLength(0);
    expect(bitmapCloses).toBe(1);
    detector.inits[1]?.resolve({ ...readyInfo, backend: 'wasm' });
    await reconfiguring;
    pendingBitmap = null;
    controller.detectFrame(video, 2);
    await flush();
    expect(detector.detects).toHaveLength(1);
  });

  it('a failing detection stops detecting and reports the error', async () => {
    const { controller, detector, video, modelSelect } = await readyController();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    controller.detectFrame(video, 1);
    await flush();
    detector.detects[0]?.done.reject(new Error('device lost'));
    await flush();
    expect(controller.isReady).toBe(false);
    expect(controller.hudLines()[0]?.[1]).toMatch(/device lost/);
    expect(detector.disposed).toBeGreaterThan(0);
    expect(modelSelect.value).toBe('off'); // re-choosing the model is a change: it retries
    controller.detectFrame(video, 2);
    await flush();
    expect(detector.detects).toHaveLength(1);
  });

  it('a failed model load sets the menu to Off so choosing the model retries', async () => {
    const { controller, detector, modelSelect } = setup();
    const configuring = controller.configure();
    detector.inits[0]?.reject(new Error('Model not found'));
    await configuring;
    expect(modelSelect.value).toBe('off');
    expect(detector.disposed).toBeGreaterThan(0);
    expect(controller.hudLines()[0]?.[1]).toMatch(/Model not found.*choose a model to retry/);
    // Choosing the model again is a real change and starts a new init.
    modelSelect.value = 'yolo26n-320';
    modelSelect.dispatchEvent(new Event('change'));
    expect(detector.inits).toHaveLength(2);
    detector.inits[1]?.resolve(readyInfo);
    await flush();
    expect(controller.isReady).toBe(true);
  });

  it('a failure while a paused frame waits does not detect it afterwards', async () => {
    const { controller, detector, video } = await readyController();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    Object.defineProperty(video, 'paused', { value: true });
    controller.detectFrame(video, 1);
    await flush();
    controller.detectFrame(video, 2); // remembered
    detector.detects[0]?.done.reject(new Error('device lost'));
    await flush();
    expect(detector.detects).toHaveLength(1);
    expect(controller.isReady).toBe(false);
    expect(controller.hudLines()[0]?.[1]).toMatch(/device lost/);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('reports status changes (loading, ready) so the HUD and a paused frame can react', async () => {
    const { controller, detector } = setup();
    const onStatusChange = vi.fn();
    controller.onStatusChange = onStatusChange;
    const configuring = controller.configure();
    expect(onStatusChange).toHaveBeenCalledTimes(1); // loading
    detector.inits[0]?.resolve(readyInfo);
    await configuring;
    expect(onStatusChange).toHaveBeenCalledTimes(2); // ready
  });

  it('Off disposes the detector and shows placeholders', async () => {
    const { controller, detector, modelSelect } = await readyController();
    modelSelect.value = 'off';
    await controller.configure();
    expect(detector.disposed).toBeGreaterThan(0);
    expect(controller.hudLines()).toEqual([
      ['detector', 'off'],
      ['detect ms', '–'],
      ['cadence', '–'],
      ['balls', '–'],
    ]);
  });

  it('starts on ball-416 in dev, and runs ball-320 on WASM, chosen or fallen back to', async () => {
    const menu = document.createElement('select');
    new DetectionController(
      {
        modelSelect: menu,
        backendSelect: document.createElement('select'),
        classSelect: document.createElement('select'),
      },
      new FakeDetector(),
      '/',
      availableModels(true),
    );
    expect(menu.value).toBe('ball-416');
    const { controller, detector } = setup(availableModels(true), 'ball-416');

    // Fallback: WebGPU was asked for, WASM came up, so ball-320 replaces ball-416.
    const configuring = controller.configure();
    expect(detector.configs[0]?.modelUrl).toMatch(/ball-416\.onnx$/);
    detector.inits[0]?.resolve({ ...readyInfo, backend: 'wasm', fallbackReason: 'no adapter' });
    await flush();
    expect(detector.configs[1]).toMatchObject({ backend: 'wasm', inputSizePx: 320 });
    expect(detector.configs[1]?.modelUrl).toMatch(/ball-320\.onnx$/);
    detector.inits[1]?.resolve({ ...readyInfo, backend: 'wasm' });
    await configuring;
    expect(controller.currentModel?.id).toBe('ball-320');
    expect(controller.hudLines()[0]?.[1]).toBe('wasm · ball-320 (for ball-416) (fallback)');
  });

  it('WASM chosen in the menu loads the WASM variant directly', async () => {
    const { controller, detector, backendSelect } = setup(availableModels(true), 'ball-416');
    backendSelect.value = 'wasm';
    const configuring = controller.configure();
    expect(detector.configs[0]?.modelUrl).toMatch(/ball-320\.onnx$/);
    detector.inits[0]?.resolve({ ...readyInfo, backend: 'wasm' });
    await configuring;
    expect(detector.configs).toHaveLength(1);
    expect(controller.hudLines()[0]?.[1]).toBe('wasm · ball-320 (for ball-416)');
  });

  it('keeps ball-416 when its WASM variant fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { controller, detector, modelSelect } = setup(availableModels(true), 'ball-416');
      const configuring = controller.configure();
      detector.inits[0]?.resolve({ ...readyInfo, backend: 'wasm', fallbackReason: 'no adapter' });
      await flush();
      expect(controller.currentModel).toBeNull(); // still loading
      detector.inits[1]?.reject(new Error('404 ball-320.onnx'));
      await flush();
      expect(detector.configs[2]?.modelUrl).toMatch(/ball-416\.onnx$/);
      detector.inits[2]?.resolve({ ...readyInfo, backend: 'wasm' });
      await configuring;
      expect(controller.currentModel?.id).toBe('ball-416');
      expect(controller.isReady).toBe(true);
      expect(modelSelect.value).toBe('ball-416');
      expect(controller.hudLines()[0]?.[1]).toBe('wasm · ball-416 (fallback)');
    } finally {
      warn.mockRestore();
    }
  });

  it('a new configuration during the WASM variant load wins', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { controller, detector, modelSelect } = setup(availableModels(true), 'ball-416');
      const first = controller.configure();
      detector.inits[0]?.resolve({ ...readyInfo, backend: 'wasm', fallbackReason: 'no adapter' });
      await flush();
      expect(detector.configs[1]?.modelUrl).toMatch(/ball-320\.onnx$/);
      modelSelect.value = 'yolo26n-320';
      const second = controller.configure();
      // The old ball-320 load fails after the new configuration started (a plain error, not
      // a reset): the stale configuration must not retry ball-416 over the new one.
      detector.inits[1]?.reject(new Error('404 ball-320.onnx'));
      await first;
      expect(detector.configs).toHaveLength(3); // no retry of ball-416 for the old config
      detector.inits[2]?.resolve(readyInfo);
      await second;
      expect(controller.currentModel?.id).toBe('yolo26n-320');
      expect(controller.hudLines()[0]?.[1]).toBe('webgpu · yolo26n-320');
    } finally {
      warn.mockRestore();
    }
  });

  describe('cadence while playing', () => {
    const frameSec = 1 / 60;

    /** A ready controller on a playing video; `present` shows frame n at wall-clock `nowMs`. */
    async function playing(): Promise<{
      controller: DetectionController;
      detector: FakeDetector;
      video: HTMLVideoElement;
      setNow: (ms: number) => void;
      present: (frame: number, nowMs: number, discontinuity?: boolean) => Promise<void>;
      cadenceLine: () => string | undefined;
    }> {
      let nowMs = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
      const { controller, detector, video } = await readyController();
      Object.defineProperty(video, 'paused', { value: false });
      const setNow = (ms: number): void => {
        nowMs = ms;
      };
      return {
        controller,
        detector,
        video,
        setNow,
        present: async (frame, ms, discontinuity = false) => {
          setNow(ms);
          controller.onFrame(video, frame * frameSec, discontinuity);
          await flush();
        },
        cadenceLine: () => controller.hudLines().find(([label]) => label === 'cadence')?.[1],
      };
    }

    it('detects every Nth frame once a round trip is measured, and shows it in the HUD', async () => {
      const { controller, detector, setNow, present, cadenceLine } = await playing();
      await present(0, 0);
      expect(detector.detects).toHaveLength(1); // nothing measured yet: detect now
      await present(1, 16.7); // in flight: ignored, but its time teaches the frame interval
      await present(2, 33.3);
      expect(detector.detects).toHaveLength(1);
      setNow(27); // the first detection took 27 ms: 2 frame intervals
      detector.detects[0]?.done.resolve(result(0));
      await flush();
      expect(cadenceLine()).toBe('every 2 frames (30/s)');
      await present(3, 50); // due (3 frames since the start) and free
      expect(detector.detects).toHaveLength(2);
      setNow(77);
      detector.detects[1]?.done.resolve(result(3 * frameSec));
      await flush();
      await present(4, 66.7); // one frame after a start: not due
      expect(detector.detects).toHaveLength(2);
      await present(5, 83.3);
      expect(detector.detects).toHaveLength(3);
      expect(controller.latestMediaTimeSec).toBeCloseTo(3 * frameSec); // tagged with its frame
    });

    it('requestDetection() detects the next frame whatever the cadence', async () => {
      const { controller, detector, setNow, present } = await playing();
      await present(0, 0);
      await present(1, 16.7);
      await present(2, 33.3);
      setNow(40); // 3 frame intervals
      detector.detects[0]?.done.resolve(result(0));
      await flush();
      await present(3, 50); // starts the second detection
      setNow(90);
      detector.detects[1]?.done.resolve(result(3 * frameSec));
      await flush();
      await present(4, 66.7);
      expect(detector.detects).toHaveLength(2); // not due
      controller.requestDetection();
      await present(5, 83.3);
      expect(detector.detects).toHaveLength(3);
    });

    it('a seek or loop while playing detects its frame at once', async () => {
      const { detector, setNow, present } = await playing();
      await present(0, 0);
      await present(1, 16.7);
      await present(2, 33.3);
      setNow(40);
      detector.detects[0]?.done.resolve(result(0));
      await flush();
      await present(3, 50);
      setNow(90);
      detector.detects[1]?.done.resolve(result(3 * frameSec));
      await flush();
      await present(0, 66.7, true); // looped back: the old boxes are stale, N is 3
      expect(detector.detects).toHaveLength(3);
    });

    it('a stale result after reconfiguring does not feed the new cadence', async () => {
      const { controller, detector, setNow, present, cadenceLine } = await playing();
      await present(0, 0);
      await present(1, 16.7);
      await present(2, 33.3);
      const configuring = controller.configure(); // the new model starts from a clean cadence
      detector.inits[1]?.resolve(readyInfo);
      await configuring;
      await present(3, 100); // the new model learns the 60 fps interval
      await present(4, 116.7);
      await present(5, 133.3);
      setNow(200); // the old model's result, 200 ms after it started, arrives late
      detector.detects[0]?.done.resolve(result(0));
      await flush();
      expect(cadenceLine()).toBe('every frame (60/s)'); // not 'every 8 frames'
    });

    it('a paused frame is detected whatever the cadence', async () => {
      const { controller, detector, video } = await readyController(); // paused by default
      controller.onFrame(video, 1, true);
      await flush();
      detector.detects[0]?.done.resolve(result(1));
      await flush();
      controller.onFrame(video, 2, true);
      await flush();
      expect(detector.detects).toHaveLength(2);
    });
  });
});
