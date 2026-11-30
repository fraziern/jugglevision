import type { Backend, DetectionResult, Detector, DetectorReady } from '../detect/detector';
import { computeLetterbox } from '../detect/letterbox';
import {
  defaultModelId,
  detectorModels,
  findModel,
  modelUrl,
  type DetectorModel,
} from '../detect/models';
import { cocoClass, type Detection } from '../detect/types';
import { DetectorResetError } from '../detect/workerDetector';
import { Ema } from '../util/ema';

export interface DetectionControlsElements {
  /** "Off" plus one option per model. */
  modelSelect: HTMLSelectElement;
  backendSelect: HTMLSelectElement;
}

function isBackend(value: string): value is Backend {
  return value === 'webgpu' || value === 'wasm';
}

/**
 * Runs the detector on presented frames: at most one detection in flight (step 1.5 adds
 * adaptive cadence), the latest result kept for drawing. Frames are resized to the letterbox
 * size on the main thread by createImageBitmap (cheap, GPU-side) and transferred to the worker.
 */
export class DetectionController {
  private model: DetectorModel | null = null;
  private ready: DetectorReady | null = null;
  private status = 'off';
  private inFlight = false;
  /** Bumped on every reconfigure/reset, so late results from before it are ignored. */
  private epoch = 0;
  private latest: DetectionResult | null = null;
  private readonly inferMs = new Ema(0.1);
  private readonly roundTripMs = new Ema(0.1);

  /** Called when a new result arrives (e.g. to redraw a paused frame). */
  onResult: (() => void) | null = null;

  constructor(
    private readonly el: DetectionControlsElements,
    private readonly detector: Detector,
    private readonly baseUrl: string,
  ) {
    for (const model of detectorModels) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.id;
      option.selected = model.id === defaultModelId;
      el.modelSelect.append(option);
    }
    el.modelSelect.addEventListener('change', () => void this.configure());
    el.backendSelect.addEventListener('change', () => void this.configure());
  }

  /** Detections of the latest result, in unmirrored video pixels. */
  get detections(): readonly Detection[] {
    return this.latest?.detections ?? [];
  }

  /** (Re)starts the detector from the current selects. */
  async configure(): Promise<void> {
    const epoch = this.resetResults();
    this.ready = null;
    this.model = findModel(this.el.modelSelect.value) ?? null;
    const backend = this.el.backendSelect.value;
    if (this.model === null || !isBackend(backend)) {
      this.detector.dispose();
      this.status = 'off';
      return;
    }
    this.status = `loading ${this.model.id}…`;
    try {
      const ready = await this.detector.init({
        modelUrl: modelUrl(this.baseUrl, this.model),
        inputSizePx: this.model.inputSizePx,
        backend,
        classIds: [cocoClass.sportsBall],
      });
      if (epoch !== this.epoch) return;
      this.ready = ready;
      this.status = `${ready.backend} · ${this.model.id}`;
      if (ready.fallbackReason !== null) {
        this.status += ' (fallback)';
        console.warn(`Detector fell back to WASM: ${ready.fallbackReason}`);
      }
    } catch (err) {
      if (epoch !== this.epoch || err instanceof DetectorResetError) return;
      this.status = `error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Forgets results (e.g. on a source change or seek) and ignores any still in flight. */
  clearResults(): void {
    this.resetResults();
  }

  /** Starts a detection on the frame now shown in `video`, unless one is already running. */
  detectFrame(video: HTMLVideoElement, mediaTimeSec: number): void {
    const model = this.model;
    if (this.ready === null || model === null || this.inFlight) return;
    const widthPx = video.videoWidth;
    const heightPx = video.videoHeight;
    if (widthPx === 0 || heightPx === 0) return;
    this.inFlight = true;
    const epoch = this.epoch;
    const startMs = performance.now();
    const lb = computeLetterbox(widthPx, heightPx, model.inputSizePx);
    createImageBitmap(video, {
      resizeWidth: lb.scaledWidthPx,
      resizeHeight: lb.scaledHeightPx,
      resizeQuality: 'medium',
    })
      .then((bitmap) => this.detector.detect(bitmap, mediaTimeSec, widthPx, heightPx))
      .then((result) => {
        if (epoch !== this.epoch) return;
        this.latest = result;
        this.inferMs.add(result.inferMs);
        this.roundTripMs.add(performance.now() - startMs);
        this.onResult?.();
      })
      .catch((err: unknown) => {
        if (epoch !== this.epoch || err instanceof DetectorResetError) return;
        this.status = `error: ${err instanceof Error ? err.message : String(err)}`;
        console.error('Detection failed', err);
      })
      .finally(() => {
        // After a reset, inFlight already belongs to the new epoch: leave it alone.
        if (epoch === this.epoch) this.inFlight = false;
      });
  }

  /** Label/value pairs for the HUD. Wall-clock timings: perf display only. */
  hudLines(): [string, string][] {
    const lines: [string, string][] = [['detector', this.status]];
    if (this.ready === null) return lines;
    const ms = (ema: Ema): string => (Number.isNaN(ema.value) ? '–' : ema.value.toFixed(1));
    lines.push(['detect ms', `${ms(this.inferMs)} model / ${ms(this.roundTripMs)} total`]);
    lines.push(['balls', this.latest === null ? '–' : String(this.latest.detections.length)]);
    return lines;
  }

  private resetResults(): number {
    this.epoch++;
    this.latest = null;
    this.inFlight = false;
    this.inferMs.reset();
    this.roundTripMs.reset();
    return this.epoch;
  }
}
