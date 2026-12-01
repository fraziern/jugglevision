/**
 * Ball labeler (SPEC 4.1), a dev-only page: step through a fixture clip, box each ball,
 * accept the frame. Accepted frames are saved as a JPEG plus one labels JSON per clip in
 * fixtures-private/labels/; training/build_dataset.py turns them into a YOLO dataset.
 */
import {
  carryOver,
  dragBox,
  fillMissingColor,
  hitTest,
  isUsableBox,
  mergeDetections,
  type ModelBox,
  nextBallId,
  normalizeBox,
  type Handle,
} from './boxEdit';
import {
  clipUrl,
  deleteFrameImage,
  readClipMoov,
  listClips,
  loadLabels,
  saveFrameImage,
  saveLabels,
  type ClipInfo,
} from './api';
import {
  ballIds,
  clipOptionText,
  emptyLabels,
  findFrame,
  frameKey,
  modelBallIds,
  previousFrames,
  removeFrame,
  totalText,
  upsertFrame,
  type BallId,
  type ClipLabels,
  type LabelBox,
} from './labels';
import { frameIndexAt, frameTimesFromMoov, seekTimeFor } from './mp4Index';
import { fitView, pan, toVideo, zoomAt } from './viewTransform';
import { formatTimeSec } from '../ui/format';
import { computeLetterbox } from '../detect/letterbox';
import { WorkerDetector } from '../detect/workerDetector';

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Missing #${id}`);
  return el;
}

const el = {
  clipSelect: byId('clip-select', HTMLSelectElement),
  prevButton: byId('prev-button', HTMLButtonElement),
  nextButton: byId('next-button', HTMLButtonElement),
  strideSelect: byId('stride-select', HTMLSelectElement),
  seekSlider: byId('seek-slider', HTMLInputElement),
  timeLabel: byId('time-label', HTMLElement),
  frameStatus: byId('frame-status', HTMLElement),
  acceptButton: byId('accept-button', HTMLButtonElement),
  stage: byId('stage', HTMLElement),
  canvas: byId('label-canvas', HTMLCanvasElement),
  message: byId('stage-message', HTMLElement),
  saveStatus: byId('save-status', HTMLElement),
  progress: byId('progress', HTMLElement),
  modelStatus: byId('model-status', HTMLElement),
  modelAuto: byId('model-auto', HTMLInputElement),
  frameList: byId('frame-list', HTMLOListElement),
};

const ctx = el.canvas.getContext('2d');
if (ctx === null) throw new Error('Canvas 2D context unavailable');

const ballColors: Record<BallId, string> = {
  red: '#ff4d4d',
  green: '#4dff6a',
  blue: '#4da3ff',
  unknown: '#ffffff',
};

/**
 * The <video> sits under the canvas (which paints over it), full size and visible to the
 * compositor, so Chrome presents its frames and fires requestVideoFrameCallback.
 */
const video = document.createElement('video');
video.className = 'labeler-video';
video.muted = true;
video.preload = 'auto';
el.stage.prepend(video);

/**
 * The clip's exact frame times from its MP4 index, and the offset from those to the times
 * Chrome reports (players differ on whether a clip's first frame is at 0).
 */
const clipFrames = { timesSec: [] as number[], offsetSec: 0 };
/** Reported and indexed frame times agree to well under this. */
const frameMatchSec = 0.0005;

type FrameStatus = 'none' | 'suggested' | 'draft' | 'accepted';

type Drag =
  | { kind: 'new'; startX: number; startY: number; box: LabelBox }
  | {
      kind: 'edit';
      index: number;
      handle: Handle;
      start: LabelBox;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | { kind: 'pan'; lastX: number; lastY: number };

const state = {
  clip: null as string | null,
  labels: null as ClipLabels | null,
  /** Presentation time of the frame on screen (rVFC mediaTime); null before the first frame. */
  frameT: null as number | null,
  /**
   * Time of the frame whose labels are on screen (set when a frame is entered, null while
   * playing). Edits, drafts and saves use this, never frameT, which moves during playback.
   */
  shownT: null as number | null,
  boxes: [] as LabelBox[],
  status: 'none' as FrameStatus,
  /** Unaccepted edits per frame key, kept in memory only. */
  drafts: new Map<string, LabelBox[]>(),
  selected: null as number | null,
  /** Identity for the next new box when nothing is selected (keys 1-4). */
  pendingBall: null as BallId | null,
  view: { scale: 1, offsetX: 0, offsetY: 0 },
  userZoomed: false,
  drag: null as Drag | null,
  pointer: null as { x: number; y: number } | null,
  busy: false,
  saveChain: Promise.resolve(),
  pendingSaves: 0,
};

// --- frame timing -------------------------------------------------------------------------

let frameWaiters: (() => void)[] = [];

const onVideoFrame: VideoFrameRequestCallback = (_now, meta) => {
  state.frameT = meta.mediaTime;
  const waiters = frameWaiters;
  frameWaiters = [];
  for (const w of waiters) w();
  if (!video.paused) {
    updateTimeUi();
    invalidate();
  } else {
    resyncIfStale();
  }
  video.requestVideoFrameCallback(onVideoFrame);
};

/**
 * If a frame arrived late (e.g. a slow seek) and replaced the one whose labels are shown,
 * re-enter it. Waits for a drag in progress to finish (endDrag calls this again).
 */
function resyncIfStale(): void {
  const t = state.frameT;
  if (!video.paused || state.busy || state.drag !== null) return;
  if (state.shownT === null || t === null || frameKey(t) === frameKey(state.shownT)) return;
  void navigate(() => Promise.resolve());
}
video.requestVideoFrameCallback(onVideoFrame);

/** Resolves when a new frame is presented, or after timeoutMs (a seek to the same frame). */
function nextFrame(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    frameWaiters.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Waits until the presented frame is the one at expectSec (as Chrome reports it). */
async function waitForFrame(expectSec: number, timeoutMs: number): Promise<boolean> {
  const deadlineMs = performance.now() + timeoutMs;
  const matches = (): boolean =>
    state.frameT !== null && Math.abs(state.frameT - expectSec) < frameMatchSec;
  while (!matches() && performance.now() < deadlineMs) {
    await nextFrame(deadlineMs - performance.now());
  }
  return matches();
}

/** Index of the frame on screen in clipFrames.timesSec. */
function currentFrameIndex(): number {
  return frameIndexAt(
    clipFrames.timesSec,
    (state.frameT ?? 0) - clipFrames.offsetSec,
    frameMatchSec,
  );
}

/**
 * Shows frame `index` (clamped): seeks to the middle of its display interval and waits for
 * exactly that frame, so no estimate of frame lengths is involved.
 */
async function showFrame(index: number): Promise<void> {
  const times = clipFrames.timesSec;
  const i = Math.min(Math.max(index, 0), times.length - 1);
  const expectSec = (times[i] ?? 0) + clipFrames.offsetSec;
  if (state.frameT !== null && Math.abs(state.frameT - expectSec) < frameMatchSec) return;
  const indexDurationSec = video.duration - clipFrames.offsetSec;
  video.currentTime = seekTimeFor(times, i, indexDurationSec) + clipFrames.offsetSec;
  if (!(await waitForFrame(expectSec, 3000))) {
    throw new Error(
      `Expected frame ${String(i)} at ${expectSec.toFixed(4)} s, the video shows ${state.frameT?.toFixed(4) ?? 'nothing'}: the frame index doesn't match this clip`,
    );
  }
}

/** Shows the frame `frames` steps from the current one (negative: back). */
async function step(frames: number): Promise<void> {
  await showFrame(currentFrameIndex() + frames);
}

/** Shows the frame displayed at tSec (a time as Chrome reports it). */
async function showTime(tSec: number): Promise<void> {
  await showFrame(frameIndexAt(clipFrames.timesSec, tSec - clipFrames.offsetSec, frameMatchSec));
}

/** Runs one navigation at a time; ignores input while one is running. */
async function navigate(action: () => Promise<unknown>): Promise<void> {
  if (state.busy || state.labels === null) return;
  state.busy = true;
  try {
    leaveFrame();
    if (!video.paused) {
      video.pause();
      // Let the last playback frame's callback land so frameT is the frame actually shown.
      await nextFrame(100);
    }
    await action();
    enterFrame();
  } catch (err) {
    showError(err);
  } finally {
    state.busy = false;
  }
}

// --- frame state --------------------------------------------------------------------------

function videoSize(): { w: number; h: number } {
  return { w: video.videoWidth, h: video.videoHeight };
}

function leaveFrame(): void {
  if (state.shownT !== null && state.status === 'draft') {
    state.drafts.set(frameKey(state.shownT), state.boxes);
  }
  state.shownT = null;
  state.boxes = [];
  state.status = 'none';
  state.selected = null;
  state.drag = null;
}

/** Boxes can be edited only on a paused, entered frame with nothing else running. */
function canEdit(): boolean {
  return video.paused && !state.busy && state.shownT !== null;
}

function enterFrame(): void {
  const labels = state.labels;
  const t = state.frameT;
  state.selected = null;
  state.shownT = t;
  if (labels === null || t === null) return;
  const accepted = findFrame(labels, t);
  const draft = state.drafts.get(frameKey(t));
  if (accepted !== undefined) {
    state.boxes = accepted.boxes.map((b) => ({ ...b }));
    state.status = 'accepted';
  } else if (draft !== undefined) {
    state.boxes = draft.map((b) => ({ ...b }));
    state.status = 'draft';
  } else {
    const { w, h } = videoSize();
    state.boxes = carryOver(previousFrames(labels, t), t, w, h);
    state.status = state.boxes.length > 0 ? 'suggested' : 'none';
    if (el.modelAuto.checked) void suggestFromModel(false);
  }
  updateTimeUi();
  updateFrameUi();
  invalidate();
}

// --- model suggestions (SPEC 4.2: a trial model from training/train.py pre-boxes frames) --

/** Latest trial model and its class names; train.py writes both. Dev server only, like the clips. */
const suggestModel = {
  url: '/fixtures-private/models/ball-416.onnx',
  namesUrl: '/fixtures-private/models/ball-416.json',
  inputSizePx: 416,
};
const detector = new WorkerDetector();
let modelReady = false;
/** The ball each model class id stands for; ids not listed (no names file) are 'unknown'. */
let modelBalls: readonly BallId[] = [];
/** Status line while the model works; a failed run shows its error until the next success. */
let modelStatusText = '';
/** Bumped per request so only the latest model result is applied. */
let suggestSeq = 0;

/** The model's class names file, or null if there's none (an older single-class model). */
async function loadModelBalls(): Promise<BallId[] | null> {
  try {
    const res = await fetch(suggestModel.namesUrl);
    // The dev server answers a missing file with its HTML page (200), so check the type.
    const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
    return res.ok && isJson ? modelBallIds(await res.json()) : null;
  } catch {
    return null;
  }
}

async function initModel(): Promise<void> {
  try {
    const names = await loadModelBalls();
    // Without the names file, keep every class as 'unknown' rather than guess its count.
    modelBalls = names ?? [];
    const ready = await detector.init({
      modelUrl: suggestModel.url,
      inputSizePx: suggestModel.inputSizePx,
      backend: 'webgpu',
      classIds: names === null ? null : names.map((_, i) => i),
    });
    modelReady = true;
    const kind =
      names === null
        ? 'no class names (ball-416.json), all unknown'
        : names.some((ball) => ball !== 'unknown')
          ? 'colors'
          : 'one class';
    modelStatusText = `Model: ball-${String(suggestModel.inputSizePx)}, ${kind} (${ready.backend})`;
    el.modelStatus.textContent = modelStatusText;
    if (el.modelAuto.checked && (state.status === 'suggested' || state.status === 'none')) {
      void suggestFromModel(false);
    }
  } catch (err) {
    detector.dispose();
    el.modelStatus.textContent = 'Model: none (train one with training/train.py, then reload)';
    console.info('No suggestion model', err);
  }
  el.modelAuto.disabled = !modelReady;
}

/** A function, not the property, so TS doesn't keep a narrowing of it across awaits. */
function isPaused(): boolean {
  return video.paused;
}

/** Ball boxes the model finds in the frame on screen, in video pixels, with its colors. */
async function detectBoxes(tSec: number): Promise<ModelBox[]> {
  const { w, h } = videoSize();
  const lb = computeLetterbox(w, h, suggestModel.inputSizePx);
  const bitmap = await createImageBitmap(video, {
    resizeWidth: lb.scaledWidthPx,
    resizeHeight: lb.scaledHeightPx,
    resizeQuality: 'medium',
  });
  const result = await detector.detect(bitmap, tSec, w, h);
  return result.detections.map((d) => ({ ...d.box, ball: modelBalls[d.classId] ?? 'unknown' }));
}

/**
 * Runs the model on the frame on screen and merges its boxes into the current ones
 * (mergeDetections). Automatic runs only touch unedited suggestions and are dropped if the
 * frame changed or the user started editing meanwhile; `force` (key M) applies to any
 * frame as an edit (an accepted frame saves at once).
 */
async function suggestFromModel(force: boolean): Promise<void> {
  const t = state.shownT;
  if (!modelReady || t === null || state.frameT !== t || !isPaused()) return;
  const seq = ++suggestSeq;
  let detected: ModelBox[];
  try {
    detected = await detectBoxes(t);
  } catch (err) {
    if (seq === suggestSeq) {
      el.modelStatus.textContent = `Model failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    console.error('Model suggestion failed', err);
    return;
  }
  if (seq === suggestSeq) el.modelStatus.textContent = modelStatusText; // not an older run's
  // Never while busy: accept() may be saving the boxes on screen. A pan isn't an edit.
  const editing = state.drag !== null && state.drag.kind !== 'pan';
  const stillHere = seq === suggestSeq && state.shownT === t && isPaused() && !state.busy;
  if (!stillHere || editing) return;
  if (!force && state.status !== 'suggested' && state.status !== 'none') return;
  // Existing boxes keep their indices in the merge, so the selection stays valid.
  const usable = detected.filter(isUsableBox);
  const { w, h } = videoSize();
  // Jump cap for leftover boxes: covers most balls in carry-over's window; a faster one
  // falls back to its stale box plus a separate model box, both visible to fix.
  state.boxes = mergeDetections(state.boxes, usable, 0.15 * Math.hypot(w, h));
  if (force) {
    edited();
  } else {
    state.status = state.boxes.length > 0 ? 'suggested' : 'none';
    updateFrameUi();
    invalidate();
  }
}

/**
 * Deletes box i. On a frame not yet accepted, a lone 'unknown' box left beside two colors
 * becomes the missing color (fillMissingColor); accepted frames are left as they are.
 */
function removeBox(i: number): void {
  const rest = state.boxes.filter((_, j) => j !== i);
  state.boxes = state.status === 'accepted' ? rest : fillMissingColor(rest);
  state.selected = null;
}

/** After any box edit: accepted frames save at once; others become drafts until accepted. */
function edited(): void {
  if (state.status === 'accepted' && state.labels !== null && state.shownT !== null) {
    state.labels = upsertFrame(state.labels, { tSec: state.shownT, boxes: state.boxes });
    queueSave();
  } else {
    state.status = 'draft';
  }
  updateFrameUi();
  invalidate();
}

async function captureJpeg(): Promise<Blob> {
  const { w, h } = videoSize();
  const canvas = new OffscreenCanvas(w, h);
  const c = canvas.getContext('2d');
  if (c === null) throw new Error('Canvas 2D context unavailable');
  c.drawImage(video, 0, 0, w, h);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
}

async function accept(): Promise<void> {
  const labels = state.labels;
  const clip = state.clip;
  const t = state.shownT;
  if (!canEdit() || labels === null || clip === null || t === null) return;
  // The JPEG must be the labeled frame: the one presented now.
  if (state.frameT === null || frameKey(state.frameT) !== frameKey(t)) {
    showError(new Error('The frame on screen changed; step to it again before accepting'));
    return;
  }
  state.busy = true;
  const boxes = state.boxes.map((b) => ({ ...b })); // what the user saw when accepting
  try {
    setSaveStatus('saving frame…');
    await saveFrameImage(clip, frameKey(t), await captureJpeg());
    state.labels = upsertFrame(labels, { tSec: t, boxes });
    state.drafts.delete(frameKey(t));
    state.status = 'accepted';
    queueSave();
  } catch (err) {
    showError(err);
    return;
  } finally {
    state.busy = false;
  }
  await navigate(() => step(stride()));
}

async function unaccept(): Promise<void> {
  const labels = state.labels;
  const clip = state.clip;
  const t = state.shownT;
  if (!canEdit() || labels === null || clip === null || t === null) return;
  if (state.status !== 'accepted') return;
  state.labels = removeFrame(labels, t);
  state.status = 'draft';
  queueSave();
  updateFrameUi();
  invalidate();
  // Busy until the image is gone, so a quick re-accept can't be deleted by this request.
  state.busy = true;
  try {
    await deleteFrameImage(clip, frameKey(t));
  } catch (err) {
    showError(err);
  } finally {
    state.busy = false;
  }
}

/** Saves the whole labels file; saves run one after another so the last one wins. */
function queueSave(): void {
  state.pendingSaves++;
  setSaveStatus('saving…');
  state.saveChain = state.saveChain
    .then(async () => {
      const labels = state.labels;
      if (labels !== null) await saveLabels(labels);
      setSaveStatus(`saved ${new Date().toLocaleTimeString()}`);
    })
    .catch((err: unknown) => {
      showError(err);
    })
    .finally(() => {
      state.pendingSaves--;
    });
  updateProgress();
}

function stride(): number {
  return Number(el.strideSelect.value) || 1;
}

// --- loading ------------------------------------------------------------------------------

async function openClip(clip: string): Promise<void> {
  // One load at a time: a second clip's events and index must not mix with this one's. If a
  // step or save is running, ignore the pick and show the loaded clip again in the menu.
  if (state.busy) {
    el.clipSelect.value = state.clip ?? '';
    setSaveStatus('busy: choose the clip again in a moment');
    return;
  }
  state.busy = true;
  el.clipSelect.disabled = true;
  try {
    state.clip = null;
    state.labels = null;
    state.frameT = null;
    state.drafts.clear();
    state.boxes = [];
    el.message.textContent = `Loading ${clip}…`;
    el.message.classList.remove('error');
    el.message.hidden = false;
    const loaded = new Promise<void>((resolve, reject) => {
      video.addEventListener(
        'loadeddata',
        () => {
          resolve();
        },
        { once: true },
      );
      video.addEventListener(
        'error',
        () => {
          reject(new Error(`Can't play ${clip}`));
        },
        {
          once: true,
        },
      );
    });
    video.src = clipUrl(clip);
    const [moov] = await Promise.all([readClipMoov(clip), loaded]);
    clipFrames.timesSec = frameTimesFromMoov(moov);
    clipFrames.offsetSec = 0;
    if (clipFrames.timesSec.length === 0) throw new Error(`${clip} has no video frames`);
    const saved = await loadLabels(clip);
    const { w, h } = videoSize();
    if (saved !== null && (saved.videoWidthPx !== w || saved.videoHeightPx !== h)) {
      throw new Error(
        `Saved labels are for ${String(saved.videoWidthPx)}×${String(saved.videoHeightPx)}, the clip is ${String(w)}×${String(h)}`,
      );
    }
    state.labels = saved ?? emptyLabels(clip, w, h);
    state.clip = clip;
    el.seekSlider.max = String(video.duration);
    const url = new URL(location.href);
    url.searchParams.set('clip', clip);
    history.replaceState(null, '', url);
    el.message.hidden = true;
    state.userZoomed = false;
    resizeCanvas();
    // Calibrate: the first frame (shown on load, or after a seek to 0) gives the offset
    // between the index and Chrome's times; then check it on the next frame.
    // (frameT is set by the frame callback while we wait, so read it through a function.)
    const presented = (): number | null => state.frameT;
    if (presented() === null) await nextFrame(1000);
    if (presented() === null) {
      video.currentTime = 0;
      await nextFrame(2000);
    }
    const firstT = presented();
    if (firstT === null) throw new Error('The video shows no frame');
    clipFrames.offsetSec = firstT - (clipFrames.timesSec[0] ?? 0);
    if (clipFrames.timesSec.length > 1) {
      await showFrame(1);
      await showFrame(0);
    }
    enterFrame();
    setSaveStatus(saved === null ? 'no labels yet' : 'loaded');
    updateProgress();
  } catch (err) {
    showError(err);
  } finally {
    state.busy = false;
    el.clipSelect.disabled = false;
  }
}

function showError(err: unknown): void {
  const text = err instanceof Error ? err.message : String(err);
  setSaveStatus(`error: ${text}`);
  if (state.clip === null) {
    el.message.textContent = text;
    el.message.classList.add('error');
    el.message.hidden = false;
  }
  console.error(err);
}

// --- UI updates ---------------------------------------------------------------------------

function setSaveStatus(text: string): void {
  el.saveStatus.textContent = text;
}

function updateTimeUi(): void {
  const t = state.frameT ?? video.currentTime;
  el.seekSlider.value = String(t);
  el.timeLabel.textContent = `${formatTimeSec(t)} / ${formatTimeSec(video.duration || 0)} · ${(t * 1000).toFixed(1)} ms`;
}

function updateFrameUi(): void {
  const text: Record<FrameStatus, string> = {
    none: 'unlabeled',
    suggested: 'suggested',
    draft: 'draft (not saved)',
    accepted: 'accepted',
  };
  el.frameStatus.textContent = `${text[state.status]} · ${String(state.boxes.length)} box${state.boxes.length === 1 ? '' : 'es'}`;
  el.frameStatus.className = `frame-status ${state.status}`;
  updateProgress();
}

/** Step 4.2's goal for accepted frames across all clips. */
const targetFrames = 300;
/** Accepted frames per clip; the open clip's entry follows its labels as they change. */
const frameCounts = new Map<string, number | null>();

function updateProgress(): void {
  const labels = state.labels;
  if (labels !== null && frameCounts.get(labels.clip) !== labels.frames.length) {
    frameCounts.set(labels.clip, labels.frames.length);
    for (const option of el.clipSelect.options) {
      if (option.value === labels.clip) {
        option.textContent = clipOptionText(labels.clip, frameCounts);
      }
    }
  }
  if (labels === null) {
    el.progress.textContent = totalText(frameCounts, targetFrames);
    el.frameList.replaceChildren();
    return;
  }
  const counts: Record<BallId, number> = { red: 0, green: 0, blue: 0, unknown: 0 };
  let boxes = 0;
  for (const f of labels.frames) {
    for (const b of f.boxes) {
      counts[b.ball]++;
      boxes++;
    }
  }
  el.progress.textContent =
    `${totalText(frameCounts, targetFrames)}\n` +
    `This clip: ${String(labels.frames.length)} frames, ${String(boxes)} boxes\n` +
    ballIds.map((id) => `${id} ${String(counts[id])}`).join(' · ');
  const currentKey = state.shownT === null ? '' : frameKey(state.shownT);
  el.frameList.replaceChildren(
    ...labels.frames.map((f) => {
      const li = document.createElement('li');
      li.textContent = `${formatTimeSec(f.tSec)}  ${String(f.boxes.length)}`;
      if (frameKey(f.tSec) === currentKey) li.className = 'current';
      li.addEventListener('click', () => {
        void navigate(() => showTime(f.tSec));
      });
      return li;
    }),
  );
}

// --- drawing ------------------------------------------------------------------------------

let drawQueued = false;
function invalidate(): void {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const rect = el.stage.getBoundingClientRect();
  el.canvas.width = Math.max(1, Math.round(rect.width * dpr));
  el.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  if (!state.userZoomed) fitToCanvas();
  invalidate();
}

function fitToCanvas(): void {
  const { w, h } = videoSize();
  if (w === 0 || h === 0) return;
  state.view = fitView(w, h, el.canvas.width, el.canvas.height);
}

function draw(): void {
  if (ctx === null) return;
  const { canvas } = el;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (state.clip === null) return;
  const { scale, offsetX, offsetY } = state.view;
  const { w, h } = videoSize();
  ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
  // Crisp pixels when zoomed in, so box edges can be placed exactly.
  ctx.imageSmoothingEnabled = scale < 2;
  ctx.drawImage(video, 0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const dpr = window.devicePixelRatio || 1;
  const toCanvas = (x: number, y: number): [number, number] => [
    x * scale + offsetX,
    y * scale + offsetY,
  ];
  const paused = video.paused;
  const boxes = paused ? state.boxes : [];
  const drawBox = (box: LabelBox, selected: boolean, dashed: boolean): void => {
    const [x1, y1] = toCanvas(box.x1, box.y1);
    const [x2, y2] = toCanvas(box.x2, box.y2);
    ctx.strokeStyle = ballColors[box.ball];
    ctx.lineWidth = (selected ? 2 : 1.5) * dpr;
    ctx.setLineDash(dashed ? [5 * dpr, 4 * dpr] : []);
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.setLineDash([]);
    ctx.fillStyle = ballColors[box.ball];
    ctx.font = `${String(11 * dpr)}px ui-monospace, monospace`;
    ctx.fillText(box.ball, x1, y1 - 3 * dpr);
    if (selected) {
      const s = 4 * dpr;
      for (const [hx, hy] of [
        [x1, y1],
        [x2, y1],
        [x1, y2],
        [x2, y2],
        [(x1 + x2) / 2, y1],
        [(x1 + x2) / 2, y2],
        [x1, (y1 + y2) / 2],
        [x2, (y1 + y2) / 2],
      ] as const) {
        ctx.fillRect(hx - s / 2, hy - s / 2, s, s);
      }
    }
  };
  boxes.forEach((box, i) => {
    drawBox(box, i === state.selected, state.status === 'suggested');
  });
  if (state.drag?.kind === 'new') drawBox(state.drag.box, true, false);

  // Crosshair guides while placing boxes.
  const p = state.pointer;
  if (paused && p !== null && (state.drag === null || state.drag.kind === 'new')) {
    ctx.strokeStyle = 'rgb(255 255 255 / 35%)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x, 0);
    ctx.lineTo(p.x, canvas.height);
    ctx.moveTo(0, p.y);
    ctx.lineTo(canvas.width, p.y);
    ctx.stroke();
  }
}

// --- pointer ------------------------------------------------------------------------------

function canvasPoint(e: MouseEvent): { x: number; y: number } {
  const dpr = window.devicePixelRatio || 1;
  const rect = el.canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left) * dpr, y: (e.clientY - rect.top) * dpr };
}

function tolVideoPx(): number {
  return (6 * (window.devicePixelRatio || 1)) / state.view.scale;
}

const handleCursors: Record<Handle, string> = {
  move: 'move',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

el.canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
});

el.canvas.addEventListener('pointerdown', (e) => {
  if (state.clip === null) return;
  const p = canvasPoint(e);
  if (e.button === 1 || e.button === 2) {
    state.drag = { kind: 'pan', lastX: p.x, lastY: p.y };
    el.canvas.setPointerCapture(e.pointerId);
    return;
  }
  if (e.button !== 0 || !canEdit()) return;
  const v = toVideo(state.view, p.x, p.y);
  const hit = hitTest(state.boxes, v.x, v.y, tolVideoPx(), state.selected);
  if (hit !== null) {
    const box = state.boxes[hit.index];
    if (box === undefined) return;
    state.selected = hit.index;
    state.drag = {
      kind: 'edit',
      index: hit.index,
      handle: hit.handle,
      start: { ...box },
      startX: v.x,
      startY: v.y,
      moved: false,
    };
  } else {
    const ball = state.pendingBall ?? nextBallId(state.boxes);
    state.selected = null;
    state.drag = {
      kind: 'new',
      startX: v.x,
      startY: v.y,
      box: { ball, x1: v.x, y1: v.y, x2: v.x, y2: v.y },
    };
  }
  el.canvas.setPointerCapture(e.pointerId);
  invalidate();
});

el.canvas.addEventListener('pointermove', (e) => {
  const p = canvasPoint(e);
  state.pointer = p;
  const drag = state.drag;
  const { w, h } = videoSize();
  const v = toVideo(state.view, p.x, p.y);
  if (drag === null) {
    const hit = video.paused ? hitTest(state.boxes, v.x, v.y, tolVideoPx(), state.selected) : null;
    el.canvas.style.cursor = hit === null ? 'crosshair' : handleCursors[hit.handle];
  } else if (drag.kind === 'pan') {
    state.view = pan(state.view, p.x - drag.lastX, p.y - drag.lastY);
    state.userZoomed = true;
    drag.lastX = p.x;
    drag.lastY = p.y;
  } else if (drag.kind === 'new') {
    drag.box = normalizeBox(
      { ball: drag.box.ball, x1: drag.startX, y1: drag.startY, x2: v.x, y2: v.y },
      w,
      h,
    );
  } else {
    const box = dragBox(drag.start, drag.handle, v.x - drag.startX, v.y - drag.startY, w, h);
    state.boxes = state.boxes.map((b, i) => (i === drag.index ? box : b));
    drag.moved = true;
  }
  invalidate();
});

function endDrag(): void {
  const drag = state.drag;
  state.drag = null;
  if (drag?.kind === 'new') {
    if (isUsableBox(drag.box)) {
      state.boxes = [...state.boxes, drag.box];
      state.selected = state.boxes.length - 1;
      state.pendingBall = null;
      edited();
    }
  } else if (drag?.kind === 'edit' && drag.moved) {
    const box = state.boxes[drag.index];
    if (box !== undefined && !isUsableBox(box)) {
      // Dragged an edge onto the opposite one: drop the degenerate box.
      removeBox(drag.index);
    }
    edited();
  }
  invalidate();
  resyncIfStale();
}

el.canvas.addEventListener('pointerup', endDrag);
el.canvas.addEventListener('pointercancel', endDrag);
el.canvas.addEventListener('pointerleave', () => {
  state.pointer = null;
  invalidate();
});

el.canvas.addEventListener(
  'wheel',
  (e) => {
    if (state.clip === null) return;
    e.preventDefault();
    const p = canvasPoint(e);
    const { w, h } = videoSize();
    const fit = fitView(w, h, el.canvas.width, el.canvas.height).scale;
    state.view = zoomAt(state.view, Math.exp(-e.deltaY * 0.0015), p.x, p.y, fit, fit * 16);
    state.userZoomed = true;
    invalidate();
  },
  { passive: false },
);

new ResizeObserver(resizeCanvas).observe(el.stage);

// --- keyboard and controls ----------------------------------------------------------------

function setBall(ball: BallId): void {
  const i = state.selected;
  const box = i === null ? undefined : state.boxes[i];
  if (i === null || box === undefined) {
    state.pendingBall = ball;
    setSaveStatus(`next box: ${ball}`);
    return;
  }
  state.boxes = state.boxes.map((b, j) => (j === i ? { ...b, ball } : b));
  edited();
}

window.addEventListener('keydown', (e) => {
  const target = e.target;
  if (target instanceof HTMLInputElement && target.type !== 'range') return;
  if (target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
  if (state.clip === null || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  let handled = true;
  if (key === 'arrowright' || key === 'd') {
    void navigate(() => step(e.shiftKey ? 1 : stride()));
  } else if (key === 'arrowleft' || key === 'a') {
    void navigate(() => step(e.shiftKey ? -1 : -stride()));
  } else if (key === 'enter') {
    void accept();
  } else if (key === 'delete' || key === 'backspace') {
    if (canEdit() && state.selected !== null && state.drag === null) {
      const i = state.selected;
      removeBox(i);
      edited();
    }
  } else if (key >= '1' && key <= '4') {
    const ball = ballIds[Number(key) - 1];
    if (ball !== undefined && canEdit()) setBall(ball);
  } else if (key === 'escape') {
    state.selected = null;
    state.pendingBall = null;
    invalidate();
  } else if (key === 'tab') {
    if (state.boxes.length > 0) {
      const n = state.boxes.length;
      state.selected =
        state.selected === null ? 0 : (state.selected + (e.shiftKey ? n - 1 : 1)) % n;
      invalidate();
    }
  } else if (key === 'x') {
    void unaccept();
  } else if (key === 'm') {
    if (canEdit() && state.drag === null) void suggestFromModel(true);
  } else if (key === 'f') {
    state.userZoomed = false;
    fitToCanvas();
    invalidate();
  } else if (key === ' ') {
    if (video.paused) {
      if (!state.busy) {
        leaveFrame();
        updateFrameUi();
        void video.play();
      }
    } else {
      video.pause(); // the pause listener shows the frame it stopped on
    }
  } else {
    handled = false;
  }
  if (handled) e.preventDefault();
});

el.prevButton.addEventListener('click', () => {
  void navigate(() => step(-stride()));
});
el.nextButton.addEventListener('click', () => {
  void navigate(() => step(stride()));
});
el.acceptButton.addEventListener('click', () => {
  void accept();
});
el.seekSlider.addEventListener('change', () => {
  void navigate(() => showTime(Number(el.seekSlider.value)));
});
el.clipSelect.addEventListener('change', () => {
  void openClip(el.clipSelect.value);
});
// Before a paused frame is labeled it must be shown: a play that ends pauses on a frame.
video.addEventListener('pause', () => {
  if (!state.busy && state.labels !== null) void navigate(() => nextFrame(100));
});

window.addEventListener('beforeunload', (e) => {
  if (state.pendingSaves > 0 || state.status === 'draft' || state.drafts.size > 0) {
    e.preventDefault();
  }
});

// --- start --------------------------------------------------------------------------------

async function start(): Promise<void> {
  void initModel();
  let clips: ClipInfo[];
  try {
    clips = await listClips();
  } catch (err) {
    showError(err);
    return;
  }
  // Count every clip's accepted frames for the total (a few small JSON files).
  await Promise.all(
    clips
      .filter((c) => c.hasLabels)
      .map(async (c) => {
        try {
          frameCounts.set(c.name, (await loadLabels(c.name))?.frames.length ?? 0);
        } catch (err) {
          console.warn(`labels of ${c.name} unreadable`, err);
          frameCounts.set(c.name, null);
        }
      }),
  );
  for (const clip of clips) {
    const option = document.createElement('option');
    option.value = clip.name;
    option.textContent = clipOptionText(clip.name, frameCounts);
    el.clipSelect.append(option);
  }
  el.progress.textContent = totalText(frameCounts, targetFrames);
  if (clips.length === 0) {
    el.message.textContent = 'No clips in fixtures-private/.';
    return;
  }
  const wanted = new URL(location.href).searchParams.get('clip');
  if (wanted !== null && clips.some((c) => c.name === wanted)) {
    el.clipSelect.value = wanted;
    await openClip(wanted);
  }
}

void start();
