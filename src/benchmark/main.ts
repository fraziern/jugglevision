/**
 * Detector benchmark (SPEC 1.4), dev only: runs each chosen model on WebGPU (and optionally
 * WASM) over the same frames of one clip and reports model and round-trip times. Frames are
 * decoded once per input size, letterbox-resized like the app does, and copied for each run
 * (the worker takes ownership of each bitmap).
 */
import type { Backend } from '../detect/detector';
import { computeLetterbox } from '../detect/letterbox';
import {
  availableModels,
  ballClassIds,
  isBallClass,
  modelUrl,
  type DetectorModel,
} from '../detect/models';
import { WorkerDetector } from '../detect/workerDetector';
import { clipUrl, listClips } from '../labeler/api';
import { detectionsPerSec, markdownTable, sampleTimes, summarize, type BenchRow } from './bench';

const warmupFrames = 5;
/** The clip's still start (shot list: stand still, then show each ball). */
const skipStartSec = 5;

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`#${id} missing`);
  return el;
}

const el = {
  clip: byId('clip-select', HTMLSelectElement),
  frames: byId('frames-select', HTMLSelectElement),
  wasm: byId('wasm-toggle', HTMLInputElement),
  run: byId('run-button', HTMLButtonElement),
  copy: byId('copy-button', HTMLButtonElement),
  status: byId('status', HTMLSpanElement),
  models: byId('model-list', HTMLFieldSetElement),
  results: byId('results', HTMLTableElement),
  video: byId('video', HTMLVideoElement),
};

const models = availableModels(import.meta.env.DEV);
const modelBoxes = new Map<string, HTMLInputElement>();
for (const model of models) {
  const label = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = true;
  label.append(box, ` ${model.id}`);
  el.models.append(label);
  modelBoxes.set(model.id, box);
}

let rows: BenchRow[] = [];

function setStatus(text: string): void {
  el.status.textContent = text;
}

function waitFor(target: EventTarget, type: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = (): void => {
      cleanup();
      resolve();
    };
    const fail = (): void => {
      cleanup();
      reject(new Error(`video error while waiting for ${type}`));
    };
    const cleanup = (): void => {
      target.removeEventListener(type, ok);
      target.removeEventListener('error', fail);
    };
    target.addEventListener(type, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
  });
}

async function openClip(clip: string): Promise<void> {
  const loaded = waitFor(el.video, 'loadeddata');
  el.video.src = clipUrl(clip);
  await loaded;
}

/** The sampled frames, letterbox-resized for one input size. */
async function decodeFrames(times: readonly number[], inputSizePx: number): Promise<ImageBitmap[]> {
  const { videoWidth: w, videoHeight: h } = el.video;
  const lb = computeLetterbox(w, h, inputSizePx);
  const frames: ImageBitmap[] = [];
  for (const [i, t] of times.entries()) {
    setStatus(
      `Decoding frames for ${String(inputSizePx)}: ${String(i + 1)}/${String(times.length)}`,
    );
    const seeked = waitFor(el.video, 'seeked');
    el.video.currentTime = t;
    await seeked;
    frames.push(
      await createImageBitmap(el.video, {
        resizeWidth: lb.scaledWidthPx,
        resizeHeight: lb.scaledHeightPx,
        resizeQuality: 'medium',
      }),
    );
  }
  return frames;
}

function renderRows(): void {
  const body = el.results.tBodies[0];
  if (body === undefined) return;
  body.replaceChildren(
    ...rows.map((r) => {
      const tr = document.createElement('tr');
      const cells = [
        r.model,
        r.backend,
        r.gpu ?? '–',
        r.initMs.toFixed(0),
        `${r.modelMs.mean.toFixed(1)} / ${r.modelMs.p95.toFixed(1)}`,
        `${r.roundTripMs.mean.toFixed(1)} / ${r.roundTripMs.p95.toFixed(1)}`,
        String(detectionsPerSec(r.roundTripMs.mean)),
        r.ballsPerFrame.toFixed(2),
        r.boxesPerFrame.toFixed(2),
      ];
      for (const text of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
}

async function runOne(
  model: DetectorModel,
  backend: Backend,
  frames: readonly ImageBitmap[],
  times: readonly number[],
): Promise<BenchRow> {
  const detector = new WorkerDetector();
  try {
    const ready = await detector.init({
      modelUrl: modelUrl(import.meta.env.BASE_URL, model),
      inputSizePx: model.inputSizePx,
      backend,
      classIds: ballClassIds(model),
      mergeAcrossClasses: model.classes === 'ballColors',
    });
    const { videoWidth: w, videoHeight: h } = el.video;
    const modelMs: number[] = [];
    const roundTripMs: number[] = [];
    let balls = 0;
    let boxes = 0;
    const total = warmupFrames + frames.length;
    for (let i = 0; i < total; i++) {
      const k = i < warmupFrames ? i % frames.length : i - warmupFrames;
      const frame = frames[k];
      if (frame === undefined) continue;
      setStatus(`${model.id} · ${ready.backend}: frame ${String(i + 1)}/${String(total)}`);
      const copy = await createImageBitmap(frame); // the worker takes ownership
      const t0 = performance.now();
      const result = await detector.detect(copy, times[k] ?? 0, w, h);
      const elapsed = performance.now() - t0;
      if (i < warmupFrames) continue;
      modelMs.push(result.inferMs);
      roundTripMs.push(elapsed);
      boxes += result.detections.length;
      balls += result.detections.filter((d) => isBallClass(model, d.classId)).length;
    }
    return {
      model: model.id,
      backend: ready.backend === backend ? backend : `${ready.backend} (fallback)`,
      gpu: ready.gpu,
      initMs: ready.initMs,
      modelMs: summarize(modelMs),
      roundTripMs: summarize(roundTripMs),
      ballsPerFrame: balls / frames.length,
      boxesPerFrame: boxes / frames.length,
    };
  } finally {
    detector.dispose();
  }
}

async function run(): Promise<void> {
  const clip = el.clip.value;
  const chosen = models.filter((m) => modelBoxes.get(m.id)?.checked === true);
  if (clip === '' || chosen.length === 0) {
    setStatus('Pick a clip and at least one model.');
    return;
  }
  el.run.disabled = true;
  el.copy.disabled = true;
  rows = [];
  renderRows();
  const decoded = new Map<number, ImageBitmap[]>();
  try {
    await openClip(clip);
    const times = sampleTimes(el.video.duration, Number(el.frames.value), skipStartSec);
    if (times.length === 0) throw new Error('The clip is too short.');
    for (const size of new Set(chosen.map((m) => m.inputSizePx))) {
      decoded.set(size, await decodeFrames(times, size));
    }
    const backends: Backend[] = el.wasm.checked ? ['webgpu', 'wasm'] : ['webgpu'];
    for (const backend of backends) {
      for (const model of chosen) {
        const frames = decoded.get(model.inputSizePx) ?? [];
        try {
          rows.push(await runOne(model, backend, frames, times));
        } catch (err) {
          console.error(`${model.id} on ${backend} failed`, err);
          setStatus(
            `${model.id} on ${backend} failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          continue;
        }
        renderRows();
      }
    }
    setStatus(`Done: ${String(rows.length)} runs over ${String(times.length)} frames of ${clip}.`);
    el.copy.disabled = rows.length === 0;
  } catch (err) {
    setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    for (const frames of decoded.values()) for (const f of frames) f.close();
    el.run.disabled = false;
  }
}

el.run.addEventListener('click', () => void run());
el.copy.addEventListener('click', () => {
  void navigator.clipboard.writeText(markdownTable(rows)).then(
    () => {
      setStatus('Copied the results as a Markdown table.');
    },
    () => {
      setStatus('Copy failed; select the table instead.');
    },
  );
});

listClips().then(
  (clips) => {
    for (const clip of clips) {
      const option = document.createElement('option');
      option.value = clip.name;
      option.textContent = clip.name;
      el.clip.append(option);
    }
    const g3 = clips.find((c) => c.name.includes('_G3_'));
    if (g3 !== undefined) el.clip.value = g3.name;
    setStatus(clips.length === 0 ? 'No clips in fixtures-private/.' : 'Ready.');
  },
  (err: unknown) => {
    setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
  },
);
