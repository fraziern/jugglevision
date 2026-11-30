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
import type { Backend, DetectorConfig, FromWorker, ToWorker } from './detector';
import { computeLetterbox, letterboxPadValue, rgbaToChw } from './letterbox';
import { defaultPostprocess, postprocess } from './postprocess';

ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };
// Multithreaded WASM needs cross-origin isolation (COOP/COEP headers); without it, use one
// thread rather than letting ORT warn and fall back on its own.
if (!crossOriginIsolated) ort.env.wasm.numThreads = 1;

interface State {
  session: ort.InferenceSession;
  config: DetectorConfig;
  classIds: ReadonlySet<number>;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  chw: Float32Array;
}

let state: State | null = null;

function post(msg: FromWorker): void {
  postMessage(msg);
}

async function loadModel(url: string): Promise<Uint8Array> {
  const missing = `Model ${url} not found. Run training/export.py first.`;
  const response = await fetch(url);
  // The Vite dev server answers a missing file with index.html and status 200.
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || contentType.includes('text/html')) throw new Error(missing);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // An ONNX model is a protobuf whose first field is ir_version (field 1, varint): 0x08.
  if (bytes[0] !== 0x08) throw new Error(`${missing} (the file is not an ONNX model)`);
  return bytes;
}

async function init(config: DetectorConfig): Promise<FromWorker> {
  const startMs = performance.now();
  await state?.session.release();
  state = null;
  const model = await loadModel(config.modelUrl);
  const created = await createWithFallback(config.backend, 'gpu' in navigator, (backend: Backend) =>
    ort.InferenceSession.create(model, {
      executionProviders: [backend],
      graphOptimizationLevel: 'all',
    }),
  );
  const size = config.inputSizePx;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx === null) throw new Error('OffscreenCanvas 2D context unavailable');
  state = {
    session: created.value,
    config,
    classIds: new Set(config.classIds),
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
      initMs: performance.now() - startMs,
    },
  };
}

async function detect(msg: Extract<ToWorker, { type: 'detect' }>): Promise<FromWorker> {
  const { bitmap } = msg;
  try {
    if (state === null) throw new Error('Detector not initialised');
    const { session, config, ctx, chw } = state;
    const size = config.inputSizePx;

    const t0 = performance.now();
    const lb = computeLetterbox(msg.sourceWidthPx, msg.sourceHeightPx, size);
    const pad = letterboxPadValue;
    ctx.fillStyle = `rgb(${String(pad)}, ${String(pad)}, ${String(pad)})`;
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(bitmap, lb.padXPx, lb.padYPx, lb.scaledWidthPx, lb.scaledHeightPx);
    rgbaToChw(ctx.getImageData(0, 0, size, size).data, size, chw);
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
      { ...defaultPostprocess, classIds: state.classIds },
    );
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
