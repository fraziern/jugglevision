import type { Detection } from './types';

/** Inference backend. WebGPU is the target (D6); WASM is the always-available fallback. */
export type Backend = 'webgpu' | 'wasm';

export interface DetectorConfig {
  /** Same-origin URL of the .onnx file. */
  modelUrl: string;
  /** Square model input size S (320 or 416 for our exports). */
  inputSizePx: number;
  backend: Backend;
  /** COCO classes to keep, e.g. [32] for sports ball; null keeps every class (debug). */
  classIds: readonly number[] | null;
  /** Merge overlapping boxes across classes (ball-color models: one box per ball). */
  mergeAcrossClasses: boolean;
}

export interface DetectorReady {
  /** Backend actually in use: WebGPU falls back to WASM if it is unavailable or fails. */
  backend: Backend;
  /** Why WebGPU wasn't used, when it was requested but fell back. */
  fallbackReason: string | null;
  /** The GPU WebGPU runs on (e.g. "nvidia ampere"), when the browser reports it. */
  gpu: string | null;
  initMs: number;
}

export interface DetectionResult {
  /** The frame these detections belong to (they arrive later than that frame). */
  mediaTimeSec: number;
  /** Boxes in unmirrored source-video pixels. */
  detections: Detection[];
  /** Worker-side timings: letterbox + tensor, model run, decode/NMS. Perf HUD only. */
  preMs: number;
  inferMs: number;
  postMs: number;
}

/**
 * Swappable detector backend (CLAUDE.md): pretrained vs fine-tuned model, WebGPU vs WASM.
 * Implementations must keep inference off the main thread.
 */
export interface Detector {
  init(config: DetectorConfig): Promise<DetectorReady>;
  /**
   * Detects in one frame. The bitmap is transferred (it becomes unusable here). It may
   * already be resized to the letterbox's scaled size; source sizes give the true frame.
   */
  detect(
    bitmap: ImageBitmap,
    mediaTimeSec: number,
    sourceWidthPx: number,
    sourceHeightPx: number,
  ): Promise<DetectionResult>;
  dispose(): void;
}

/** Messages between WorkerDetector and detector.worker.ts. */
export type ToWorker =
  | { type: 'init'; id: number; config: DetectorConfig }
  | {
      type: 'detect';
      id: number;
      bitmap: ImageBitmap;
      mediaTimeSec: number;
      sourceWidthPx: number;
      sourceHeightPx: number;
    };

export type FromWorker =
  | { type: 'ready'; id: number; ready: DetectorReady }
  | { type: 'result'; id: number; result: DetectionResult }
  | { type: 'error'; id: number; message: string };
