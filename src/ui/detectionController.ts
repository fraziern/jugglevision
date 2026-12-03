import type {
  Backend,
  DetectionResult,
  Detector,
  DetectorConfig,
  DetectorReady,
} from '../detect/detector';
import { Cadence } from '../detect/cadence';
import { slowDetectorWarning } from '../detect/slowWarning';
import { integratedGpuHint } from '../detect/gpuInfo';
import { computeLetterbox } from '../detect/letterbox';
import {
  ballClassIds,
  defaultModelId,
  findModel,
  isBallClass,
  modelForBackend,
  modelUrl,
  type DetectorModel,
} from '../detect/models';
import type { Detection } from '../detect/types';
import { DetectorResetError } from '../detect/workerDetector';
import { Ema } from '../util/ema';

export interface DetectionControlsElements {
  /** "Off" plus one option per model. */
  modelSelect: HTMLSelectElement;
  backendSelect: HTMLSelectElement;
  /** "balls" (the model's ball classes) or "all" (every class, to check the pipeline). */
  classSelect: HTMLSelectElement;
}

function isBackend(value: string): value is Backend {
  return value === 'webgpu' || value === 'wasm';
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Runs the detector on presented frames: one detection in flight at most, on every Nth
 * frame with N adapting to the measured round trip (Cadence, step 1.5), the latest result
 * kept for drawing and tagged with its frame's mediaTimeSec. Frames are resized to the letterbox
 * size on the main thread by createImageBitmap (cheap, GPU-side) and transferred to the worker.
 *
 * Two counters keep stale work out:
 * - `configGen` changes only when the model/backend is reconfigured; an init or detection
 *   from an older configuration is ignored (its worker is terminated anyway).
 * - `resultsEpoch` also changes on seeks and source switches; a result from before it is
 *   dropped, but the detection still counts as in flight until it settles, so seeking can
 *   never queue a backlog of work in the worker.
 */
export class DetectionController {
  private model: DetectorModel | null = null;
  private ready: DetectorReady | null = null;
  private status = 'off';
  private configGen = 0;
  private resultsEpoch = 0;
  private inFlight = false;
  /** A paused frame that asked for detection while one was in flight (e.g. a paused seek). */
  private waitingVideo: HTMLVideoElement | null = null;
  private latest: DetectionResult | null = null;
  private readonly inferMs = new Ema(0.1);
  private readonly roundTripMs = new Ema(0.1);
  /** Rounds in `roundTripMs`, to know when the average has left the cold first rounds behind. */
  private rounds = 0;
  private readonly cadence = new Cadence();

  /** A new result arrived (e.g. redraw a paused frame). */
  onResult: (() => void) | null = null;
  /** Status changed (ready, error, off): refresh the HUD; if ready, a paused frame can run. */
  onStatusChange: (() => void) | null = null;

  constructor(
    private readonly el: DetectionControlsElements,
    private readonly detector: Detector,
    private readonly baseUrl: string,
    /** The models to offer (availableModels: private ones only in dev). */
    private readonly models: readonly DetectorModel[],
  ) {
    for (const model of models) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.id;
      el.modelSelect.append(option);
    }
    el.modelSelect.value = defaultModelId(models);
    el.modelSelect.addEventListener('change', () => void this.configure());
    el.backendSelect.addEventListener('change', () => void this.configure());
    el.classSelect.addEventListener('change', () => void this.configure());
  }

  /** Detections of the latest result, in unmirrored video pixels. */
  get detections(): readonly Detection[] {
    return this.latest?.detections ?? [];
  }

  /** The model running (whose class ids the detections use; on WASM it may be the selected
   * model's WASM variant), or null when off. */
  get currentModel(): DetectorModel | null {
    return this.model;
  }

  /** The latest detections that are balls (what the tracker takes, even in the debug "all classes" mode). */
  get ballDetections(): readonly Detection[] {
    const model = this.model;
    if (model === null) return [];
    return this.detections.filter((d) => isBallClass(model, d.classId));
  }

  /** The mediaTimeSec of the frame the latest result was computed on (it trails the frame on screen), or null. */
  get latestMediaTimeSec(): number | null {
    return this.latest?.mediaTimeSec ?? null;
  }

  /** Detect the next presented frame whatever the cadence (e.g. M2's tracker lost a ball). */
  requestDetection(): void {
    this.cadence.request();
  }

  get isReady(): boolean {
    return this.ready !== null;
  }

  /** (Re)starts the detector from the current selects. */
  async configure(): Promise<void> {
    const gen = ++this.configGen;
    this.clearResults();
    this.ready = null;
    this.inFlight = false; // the old worker is disposed below, rejecting its request
    this.waitingVideo = null;
    this.model = null;
    this.cadence.reset();
    const selected = findModel(this.el.modelSelect.value, this.models) ?? null;
    const backend = this.el.backendSelect.value;
    if (selected === null || !isBackend(backend)) {
      this.detector.dispose();
      this.setStatus('off');
      return;
    }
    try {
      let { model, ready } = await this.initPreferring(
        modelForBackend(selected, backend, this.models),
        selected,
        backend,
        gen,
      );
      if (gen !== this.configGen) return;
      const wasmModel = modelForBackend(model, ready.backend, this.models);
      if (wasmModel !== model) {
        // WebGPU fell back to WASM: run the model meant for WASM instead (SPEC 1.4). This
        // loads twice (the model, then its variant), only on fallback.
        const { fallbackReason } = ready;
        ({ model, ready } = await this.initPreferring(wasmModel, model, 'wasm', gen));
        ready = { ...ready, fallbackReason };
        if (gen !== this.configGen) return;
      }
      this.model = model;
      this.ready = ready;
      let status = `${ready.backend}${ready.gpu === null ? '' : ` (${ready.gpu})`} · ${model.id}`;
      if (model !== selected) status += ` (for ${selected.id})`;
      if (ready.fallbackReason !== null) {
        status += ' (fallback)';
        console.warn(`Detector fell back to WASM: ${ready.fallbackReason}`);
      }
      const hint = integratedGpuHint(ready.gpu, navigator.userAgent);
      if (hint !== null) status += ` · ${hint}`;
      this.setStatus(status);
    } catch (err) {
      if (gen !== this.configGen || err instanceof DetectorResetError) return;
      this.failed(err);
    }
  }

  /**
   * Inits `preferred`; if it fails to load (e.g. ball-320.onnx was never trained), inits
   * `original` instead, so a missing WASM variant never costs a model that works.
   */
  private async initPreferring(
    preferred: DetectorModel,
    original: DetectorModel,
    backend: Backend,
    gen: number,
  ): Promise<{ model: DetectorModel; ready: DetectorReady }> {
    this.setStatus(`loading ${preferred.id}…`);
    try {
      return {
        model: preferred,
        ready: await this.detector.init(this.configFor(preferred, backend)),
      };
    } catch (err) {
      if (preferred === original || gen !== this.configGen || err instanceof DetectorResetError) {
        throw err;
      }
      console.warn(`${preferred.id} failed to load; running ${original.id} instead`, err);
      this.setStatus(`loading ${original.id}…`);
      return {
        model: original,
        ready: await this.detector.init(this.configFor(original, backend)),
      };
    }
  }

  private configFor(model: DetectorModel, backend: Backend): DetectorConfig {
    return {
      modelUrl: modelUrl(this.baseUrl, model),
      inputSizePx: model.inputSizePx,
      backend,
      classIds: this.el.classSelect.value === 'all' ? null : ballClassIds(model),
      mergeAcrossClasses: model.classes === 'ballColors',
    };
  }

  /** Forgets results (e.g. on a source change or seek); late ones are dropped. */
  clearResults(): void {
    this.resultsEpoch++;
    this.latest = null;
    // A frame remembered before a source switch must not be detected afterwards. (A paused
    // seek calls this first and then detectFrame, which remembers the new frame.)
    this.waitingVideo = null;
    this.inferMs.reset();
    this.roundTripMs.reset();
    this.rounds = 0;
  }

  /**
   * A frame was presented. While playing, detects on every Nth frame (see Cadence; a due frame
   * that finds a detection running stays due). A paused frame (a seek) is always detected.
   */
  onFrame(video: HTMLVideoElement, mediaTimeSec: number, discontinuity: boolean): void {
    const due = this.cadence.onFrame(performance.now(), discontinuity);
    if (due || video.paused) this.detectFrame(video, mediaTimeSec);
  }

  /** Starts a detection on the frame now shown in `video`, unless one is already running. */
  detectFrame(video: HTMLVideoElement, mediaTimeSec: number): void {
    const model = this.model;
    if (this.ready === null || model === null) return;
    if (this.inFlight) {
      // While playing, the next presented frame asks again. A paused frame never will, so
      // remember it and detect it when the current detection settles.
      this.waitingVideo = video.paused ? video : null;
      return;
    }
    const widthPx = video.videoWidth;
    const heightPx = video.videoHeight;
    if (widthPx === 0 || heightPx === 0) return;
    this.inFlight = true;
    this.cadence.started();
    const gen = this.configGen;
    const epoch = this.resultsEpoch;
    const startMs = performance.now();
    const lb = computeLetterbox(widthPx, heightPx, model.inputSizePx);
    createImageBitmap(video, {
      resizeWidth: lb.scaledWidthPx,
      resizeHeight: lb.scaledHeightPx,
      resizeQuality: 'medium',
    })
      .then((bitmap) => {
        if (gen !== this.configGen) {
          bitmap.close(); // reconfigured meanwhile: don't feed the new model a stale frame
          return null;
        }
        return this.detector.detect(bitmap, mediaTimeSec, widthPx, heightPx);
      })
      .then((result) => {
        if (result === null || gen !== this.configGen) return;
        const tripMs = performance.now() - startMs;
        this.cadence.recordRoundTrip(tripMs); // a seek's stale result still timed the detector
        if (epoch !== this.resultsEpoch) return;
        this.latest = result;
        this.inferMs.add(result.inferMs);
        this.roundTripMs.add(tripMs);
        this.rounds++;
        this.onResult?.();
      })
      .catch((err: unknown) => {
        if (gen !== this.configGen || err instanceof DetectorResetError) return;
        // e.g. WebGPU device lost: stop rather than failing (and logging) every frame. The
        // menu goes to Off, so choosing the model again is a change that retries.
        this.failed(err);
        console.error('Detection failed', err);
      })
      .finally(() => {
        if (gen !== this.configGen) return;
        this.inFlight = false;
        const waiting = this.waitingVideo;
        this.waitingVideo = null;
        // currentTime: a paused frame has no rVFC callback to give its mediaTime, and while
        // paused currentTime is that frame's time. Only tags the result; no physics uses it.
        if (waiting?.paused === true) this.detectFrame(waiting, waiting.currentTime);
      });
  }

  /** Label/value pairs for the HUD (always the same labels). Wall clock: perf display only. */
  hudLines(): [string, string][] {
    const ms = (ema: Ema): string => (Number.isNaN(ema.value) ? '–' : ema.value.toFixed(1));
    const ready = this.ready !== null;
    return [
      ['detector', this.status],
      ['detect ms', ready ? `${ms(this.inferMs)} model / ${ms(this.roundTripMs)} total` : '–'],
      ['cadence', ready ? this.cadenceText() : '–'],
      ['balls', ready && this.latest !== null ? String(this.countBalls(this.latest)) : '–'],
    ];
  }

  /** A warning for the HUD when the detector is too slow to track with, else null. */
  slowWarning(): string | null {
    return this.ready === null ? null : slowDetectorWarning(this.roundTripMs.value, this.rounds);
  }

  /** "every 2 frames (30/s)": the detector's current spacing and rate. */
  private cadenceText(): string {
    const n = this.cadence.everyFrames;
    const rate = this.cadence.perSecond;
    const perSecond = Number.isNaN(rate) ? '' : ` (${rate.toFixed(0)}/s)`;
    return `every ${n === 1 ? 'frame' : `${String(n)} frames`}${perSecond}`;
  }

  private countBalls(result: DetectionResult): number {
    const model = this.model;
    if (model === null) return 0;
    return result.detections.filter((d) => isBallClass(model, d.classId)).length;
  }

  /**
   * Stops after a failed init or detection. The menu goes to Off, so choosing a model again
   * is a real `change` that retries (re-selecting the selected option fires nothing).
   */
  private failed(err: unknown): void {
    this.ready = null;
    this.waitingVideo = null;
    this.detector.dispose();
    this.el.modelSelect.value = 'off';
    this.setStatus(`error: ${message(err)} (choose a model to retry)`);
  }

  private setStatus(status: string): void {
    this.status = status;
    this.onStatusChange?.();
  }
}
