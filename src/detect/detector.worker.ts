/**
 * Detector worker: ONNX Runtime Web (WebGPU, falling back to WASM) off the main thread.
 * Receives frames as transferred ImageBitmaps; returns boxes in source-video pixels.
 * Everything stays in this browser: the model and the ORT .wasm are same-origin files.
 */
import * as ort from 'onnxruntime-web/webgpu';
// Self-hosted runtime (no CDN): Vite emits this file with the build. This build of ORT
// runs both the WebGPU and the WASM (CPU) execution providers.
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { createWithFallback } from './backendFallback';
import { allLimits, gpuLabel } from './gpuInfo';
import type { Backend, DetectorConfig, FromWorker, ToWorker } from './detector';
import { computeLetterbox, letterboxPadValue, rgbaToChw, sourceToInput } from './letterbox';
import { sampleBoxColor } from '../track/color';
import { loadModel } from './modelLoader';
import { defaultPostprocess, postprocess } from './postprocess';

ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };
// Multithreaded WASM needs cross-origin isolation (COOP/COEP headers); without it, use one
// thread rather than letting ORT warn and fall back on its own.
if (!crossOriginIsolated) ort.env.wasm.numThreads = 1;
/**
 * Hands ORT a device on the high-performance GPU: laptops with two GPUs otherwise often get
 * the integrated one. Requests everything the adapter supports, as ORT itself would need.
 * Only possible before this worker's first WebGPU session; on failure ORT picks its own.
 */
let webgpuDeviceChosen = false;
async function chooseWebgpuDevice(): Promise<void> {
  if (webgpuDeviceChosen) return;
  webgpuDeviceChosen = true;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (adapter === null) return;
    ort.env.webgpu.device = await adapter.requestDevice({
      requiredFeatures: [...adapter.features] as GPUFeatureName[],
      requiredLimits: allLimits(adapter.limits),
    });
  } catch (err) {
    console.warn('High-performance WebGPU device unavailable; ORT picks the GPU', err);
  }
}

/** "vendor architecture" of the GPU behind ORT's WebGPU device, if the browser says. */
async function gpuName(): Promise<string | null> {
  try {
    return gpuLabel((await ort.env.webgpu.device).adapterInfo);
  } catch {
    return null; // no adapterInfo in this browser
  }
}

interface State {
  session: ort.InferenceSession;
  config: DetectorConfig;
  classIds: ReadonlySet<number> | undefined;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  chw: Float32Array;
}

let state: State | null = null;

function post(msg: FromWorker): void {
  postMessage(msg);
}

/**
 * A few throwaway runs before the detector reports ready. The first runs on WebGPU compile shaders
 * and allocate buffers and take far longer than later ones; in a live A1 log the detector ran at
 * 6 rounds/s in the first second and 9 in the second, against 18-19 from then on, which left the
 * first throws without enough detections to find their apexes (SPEC 3.9).
 */
async function warmUp(session: ort.InferenceSession, size: number): Promise<void> {
  const input = new ort.Tensor('float32', new Float32Array(3 * size * size), [1, 3, size, size]);
  const inputName = session.inputNames[0] ?? 'images';
  try {
    for (let i = 0; i < warmUpRuns; i++) await session.run({ [inputName]: input });
  } catch {
    // A failed warm-up only means the first real runs are slow; detection reports its own errors.
  }
}

const warmUpRuns = 3;

async function init(config: DetectorConfig): Promise<FromWorker> {
  const startMs = performance.now();
  await state?.session.release();
  state = null;
  const model = await loadModel(config.modelUrl);
  const created = await createWithFallback(
    config.backend,
    'gpu' in navigator,
    async (backend: Backend) => {
      if (backend === 'webgpu') await chooseWebgpuDevice();
      return ort.InferenceSession.create(model, {
        executionProviders: [backend],
        graphOptimizationLevel: 'all',
      });
    },
  );
  const size = config.inputSizePx;
  await warmUp(created.value, size);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx === null) throw new Error('OffscreenCanvas 2D context unavailable');
  state = {
    session: created.value,
    config,
    classIds: config.classIds === null ? undefined : new Set(config.classIds),
    canvas,
    ctx,
    chw: new Float32Array(3 * size * size),
  };
  return {
    type: 'ready',
    id: 0,
    ready: {
      backend: created.backend,
      fallbackReason: created.fallbackReason,
      gpu: created.backend === 'webgpu' ? await gpuName() : null,
      initMs: performance.now() - startMs,
    },
  };
}

async function detect(msg: Extract<ToWorker, { type: 'detect' }>): Promise<FromWorker> {
  const { bitmap } = msg;
  try {
    if (state === null) throw new Error('Detector not initialized');
    const { session, config, ctx, chw } = state;
    const size = config.inputSizePx;

    const t0 = performance.now();
    const lb = computeLetterbox(msg.sourceWidthPx, msg.sourceHeightPx, size);
    const pad = letterboxPadValue;
    ctx.fillStyle = `rgb(${String(pad)}, ${String(pad)}, ${String(pad)})`;
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(bitmap, lb.padXPx, lb.padYPx, lb.scaledWidthPx, lb.scaledHeightPx);
    const rgba = ctx.getImageData(0, 0, size, size).data;
    rgbaToChw(rgba, size, chw);
    const input = new ort.Tensor('float32', chw, [1, 3, size, size]);

    const t1 = performance.now();
    const inputName = session.inputNames[0] ?? 'images';
    const outputName = session.outputNames[0] ?? 'output0';
    const outputs = await session.run({ [inputName]: input });
    const output = outputs[outputName];
    if (output === undefined || !(output.data instanceof Float32Array)) {
      throw new Error(`Model output ${outputName} is missing or not float32`);
    }

    const t2 = performance.now();
    const detections = postprocess(
      output.data,
      output.dims,
      lb,
      msg.sourceWidthPx,
      msg.sourceHeightPx,
      {
        ...defaultPostprocess,
        ...(state.classIds === undefined ? {} : { classIds: state.classIds }),
        mergeAcrossClasses: config.mergeAcrossClasses,
      },
    );
    // The pixels are already here: read each box's LED color (SPEC 2.4) without a second copy.
    for (const d of detections) {
      const inBox = sourceToInput(d.box, lb);
      // A ball is a few percent of the input; skip big boxes (a person in the debug "all
      // classes" mode): per-pixel color work on them would be wasted.
      if (inBox.x2 - inBox.x1 > 0.2 * size || inBox.y2 - inBox.y1 > 0.2 * size) continue;
      const color = sampleBoxColor(rgba, size, size, inBox);
      if (color !== null) d.color = color;
    }
    const t3 = performance.now();
    return {
      type: 'result',
      id: msg.id,
      result: {
        mediaTimeSec: msg.mediaTimeSec,
        detections,
        preMs: t1 - t0,
        inferMs: t2 - t1,
        postMs: t3 - t2,
      },
    };
  } finally {
    bitmap.close();
  }
}

// Messages are handled one at a time, in order, so a detect never overlaps an init.
let queue: Promise<void> = Promise.resolve();

onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  queue = queue.then(async () => {
    try {
      const reply = msg.type === 'init' ? await init(msg.config) : await detect(msg);
      post({ ...reply, id: msg.id });
    } catch (err) {
      post({
        type: 'error',
        id: msg.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
};
