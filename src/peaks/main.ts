/**
 * Peak labeler (SPEC 3.7, dev only): step through a clip frame by frame and click each ball's
 * true apex. Saves ground-truth peaks to fixtures-private/peaks/<clip>.json (see peakLabels.ts).
 */
import { listClips } from '../labeler/api';
import { fitView, pan, toVideo, zoomAt } from '../labeler/viewTransform';
import { loadPeaks, savePeaks } from './api';
import { FrameStepper } from './frameStepper';
import {
  addPeak,
  emptyPeaks,
  neighborPeak,
  peaksNear,
  peaksSummary,
  pickPeak,
  pruneAdded,
  removePeak,
  type ClipPeaks,
  type PeakLabel,
} from './peakLabels';

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`Missing #${id}`);
  return node;
}

const el = {
  stage: byId('stage', HTMLElement),
  canvas: byId('label-canvas', HTMLCanvasElement),
  message: byId('stage-message', HTMLElement),
  clipSelect: byId('clip-select', HTMLSelectElement),
  prev: byId('prev-button', HTMLButtonElement),
  next: byId('next-button', HTMLButtonElement),
  play: byId('play-button', HTMLButtonElement),
  speed: byId('speed-select', HTMLSelectElement),
  slider: byId('seek-slider', HTMLInputElement),
  time: byId('time-label', HTMLElement),
  save: byId('save-status', HTMLElement),
  progress: byId('progress', HTMLElement),
};
const ctx = el.canvas.getContext('2d');
if (ctx === null) throw new Error('Canvas 2D context unavailable');

const stepper = new FrameStepper(el.stage);
/** Marks within this many seconds of the frame on screen are drawn. */
const showWindowSec = 0.5;

const state = {
  clip: null as string | null,
  data: null as ClipPeaks | null,
  /** Labels in the order they were added, for undo. */
  added: [] as PeakLabel[],
  view: { scale: 1, offsetX: 0, offsetY: 0 },
  userZoomed: false,
  busy: false,
  drag: null as { lastX: number; lastY: number; moved: boolean; pan: boolean } | null,
  saveChain: Promise.resolve(),
  pendingSaves: 0,
};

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

function draw(): void {
  const c = el.canvas;
  ctx?.setTransform(1, 0, 0, 1, 0, 0);
  ctx?.clearRect(0, 0, c.width, c.height);
  const w = stepper.video.videoWidth;
  const h = stepper.video.videoHeight;
  if (ctx === null || w === 0 || h === 0) return;
  const v = state.view;
  ctx.setTransform(v.scale, 0, 0, v.scale, v.offsetX, v.offsetY);
  ctx.drawImage(stepper.image, 0, 0, w, h);
  const t = stepper.frameT;
  if (state.data === null || t === null) return;
  const key = (x: number): number => Math.round(x * 1e6);
  for (const p of peaksNear(state.data, t, showWindowSec)) {
    const here = key(p.tSec) === key(t);
    const lineWidth = 2 / v.scale;
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = here ? '#ffe14d' : 'rgb(255 225 77 / 40%)';
    ctx.beginPath();
    ctx.arc(p.xPx, p.yPx, here ? 22 : 12, 0, 2 * Math.PI);
    ctx.stroke();
    if (here) {
      ctx.beginPath();
      ctx.moveTo(p.xPx - 30, p.yPx);
      ctx.lineTo(p.xPx + 30, p.yPx);
      ctx.moveTo(p.xPx, p.yPx - 30);
      ctx.lineTo(p.xPx, p.yPx + 30);
      ctx.stroke();
    }
  }
}

function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const rect = el.stage.getBoundingClientRect();
  el.canvas.width = Math.max(1, Math.round(rect.width * dpr));
  el.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  if (!state.userZoomed) fit();
  invalidate();
}

function fit(): void {
  const w = stepper.video.videoWidth;
  const h = stepper.video.videoHeight;
  if (w > 0 && h > 0) state.view = fitView(w, h, el.canvas.width, el.canvas.height);
}

// --- status -------------------------------------------------------------------------------

function updateUi(): void {
  const t = stepper.frameT;
  el.time.textContent =
    t === null
      ? '–'
      : `${t.toFixed(3)} s / ${stepper.durationSec.toFixed(1)} s · frame ${String(stepper.index)} of ${String(stepper.frameCount)}`;
  if (t !== null && document.activeElement !== el.slider) el.slider.value = String(t);
  el.play.textContent = stepper.playing ? 'Pause' : 'Play';
  el.progress.textContent = state.data === null ? '–' : peaksSummary(state.data);
}

function setSaveStatus(text: string): void {
  el.save.textContent = text;
}

function showError(err: unknown): void {
  el.message.hidden = false;
  el.message.textContent = err instanceof Error ? err.message : String(err);
}

stepper.onFrame = () => {
  updateUi();
  invalidate();
};

// --- saving -------------------------------------------------------------------------------

/** Saves the current data after the saves already running, so writes never overlap. */
function save(): void {
  const data = state.data;
  if (data === null) return;
  state.pendingSaves++;
  setSaveStatus('saving…');
  state.saveChain = state.saveChain.then(async () => {
    try {
      await savePeaks(data);
      state.pendingSaves--;
      if (state.pendingSaves === 0) setSaveStatus(`saved ${new Date().toLocaleTimeString()}`);
    } catch (err) {
      state.pendingSaves--;
      setSaveStatus(`SAVE FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

function commit(next: ClipPeaks): void {
  state.data = next;
  save();
  updateUi();
  invalidate();
}

// --- actions ------------------------------------------------------------------------------

/** One navigation at a time: input during a seek is ignored. */
async function navigate(action: () => Promise<void>): Promise<void> {
  if (state.busy || state.data === null) return;
  state.busy = true;
  try {
    await action();
  } catch (err) {
    showError(err);
  } finally {
    state.busy = false;
    updateUi();
    invalidate();
  }
}

/** Frame steps asked for while one was still seeking: none is dropped, they run together. */
let pendingFrames = 0;
let stepping = false;

async function stepBy(frames: number): Promise<void> {
  pendingFrames += frames;
  if (stepping) return; // the running loop takes it
  stepping = true;
  try {
    while (pendingFrames !== 0) {
      const n = pendingFrames;
      pendingFrames = 0;
      await navigate(() => stepper.step(n));
    }
  } finally {
    stepping = false;
  }
}

/** Speed of the S key: a little faster than the default, to move between peaks. */
const fastRate = 0.5;

/** Plays at `rate` (the Speed menu's when omitted), or pauses if playing. */
function togglePlay(rate: number = Number(el.speed.value)): void {
  if (state.data === null) return;
  if (stepper.playing) stepper.pause();
  else void stepper.play(rate).catch(showError);
  updateUi();
}

function markAt(clientX: number, clientY: number): void {
  const t = stepper.frameT;
  if (state.data === null || t === null || stepper.playing || state.busy) return;
  const rect = el.canvas.getBoundingClientRect();
  const dpr = el.canvas.width / rect.width;
  const { x, y } = toVideo(state.view, (clientX - rect.left) * dpr, (clientY - rect.top) * dpr);
  if (x < 0 || y < 0 || x > stepper.video.videoWidth || y > stepper.video.videoHeight) return;
  const label = { tSec: t, xPx: x, yPx: y };
  // A correction replaces nearby marks on this frame, so undo must forget the replaced ones too.
  const next = addPeak(state.data, label);
  state.added = pruneAdded(state.added, next);
  state.added.push(label);
  commit(next);
}

function deleteAt(clientX: number, clientY: number): void {
  const t = stepper.frameT;
  if (state.data === null || t === null || stepper.playing) return;
  const rect = el.canvas.getBoundingClientRect();
  const dpr = el.canvas.width / rect.width;
  const { x, y } = toVideo(state.view, (clientX - rect.left) * dpr, (clientY - rect.top) * dpr);
  const hit = pickPeak(state.data, t, x, y);
  if (hit === null) return;
  const next = removePeak(state.data, hit);
  state.added = pruneAdded(state.added, next);
  commit(next);
}

function undo(): void {
  const last = state.added.pop();
  if (last === undefined || state.data === null) return;
  commit(removePeak(state.data, last));
  // Show the frame the removed mark was on, so the user sees what went.
  void navigate(() => stepper.showTime(last.tSec));
}

function jumpToMark(direction: 1 | -1): void {
  const data = state.data;
  const t = stepper.frameT;
  if (data === null || t === null) return;
  const target = neighborPeak(data, t, direction);
  if (target !== null) void navigate(() => stepper.showTime(target.tSec));
}

// --- loading ------------------------------------------------------------------------------

async function openClip(clip: string): Promise<void> {
  if (state.busy) return; // one load at a time
  state.busy = true;
  try {
    stepper.pause();
    state.data = null;
    el.message.hidden = false;
    el.message.textContent = `Loading ${clip}…`;
    await stepper.load(clip);
    const w = stepper.video.videoWidth;
    const h = stepper.video.videoHeight;
    const saved = await loadPeaks(clip);
    if (saved !== null && (saved.videoWidthPx !== w || saved.videoHeightPx !== h)) {
      throw new Error(
        `Saved peaks are for ${String(saved.videoWidthPx)}×${String(saved.videoHeightPx)}, the clip is ${String(w)}×${String(h)}`,
      );
    }
    state.data = saved ?? emptyPeaks(clip, w, h);
    state.added = [];
    state.clip = clip;
    el.slider.max = String(stepper.durationSec);
    const url = new URL(location.href);
    url.searchParams.set('clip', clip);
    history.replaceState(null, '', url);
    el.message.hidden = true;
    state.userZoomed = false;
    resizeCanvas();
    setSaveStatus(saved === null ? 'no peaks yet' : 'loaded');
  } catch (err) {
    showError(err);
  } finally {
    state.busy = false;
    updateUi();
    invalidate();
  }
}

// --- input --------------------------------------------------------------------------------

el.canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  deleteAt(e.clientX, e.clientY);
});
el.canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  el.canvas.setPointerCapture(e.pointerId);
  state.drag = { lastX: e.clientX, lastY: e.clientY, moved: false, pan: e.shiftKey };
});
el.canvas.addEventListener('pointermove', (e) => {
  const drag = state.drag;
  if (drag === null) return;
  const dx = e.clientX - drag.lastX;
  const dy = e.clientY - drag.lastY;
  if (Math.hypot(dx, dy) > 3) drag.moved = true;
  if (drag.pan) {
    const dpr = el.canvas.width / el.canvas.getBoundingClientRect().width;
    state.view = pan(state.view, dx * dpr, dy * dpr);
    state.userZoomed = true;
    invalidate();
  }
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
});
el.canvas.addEventListener('pointerup', (e) => {
  const drag = state.drag;
  state.drag = null;
  // A click (no drag, not a pan) marks; a drag that moved is not a click.
  if (drag !== null && !drag.moved && !drag.pan && e.button === 0) markAt(e.clientX, e.clientY);
});
el.canvas.addEventListener('pointercancel', () => {
  state.drag = null;
});
el.canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const rect = el.canvas.getBoundingClientRect();
    const dpr = el.canvas.width / rect.width;
    state.view = zoomAt(
      state.view,
      e.deltaY < 0 ? 1.15 : 1 / 1.15,
      (e.clientX - rect.left) * dpr,
      (e.clientY - rect.top) * dpr,
      0.2,
      40,
    );
    state.userZoomed = true;
    invalidate();
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  const frames = e.shiftKey ? 5 : 1;
  if (key === 'd' || key === 'arrowright') void stepBy(frames);
  else if (key === 'a' || key === 'arrowleft') void stepBy(-frames);
  else if (key === ' ') togglePlay();
  else if (key === 's') togglePlay(fastRate);
  else if (key === 'z' || key === 'backspace') undo();
  else if (key === ']') jumpToMark(1);
  else if (key === '[') jumpToMark(-1);
  else if (key === 'f') {
    state.userZoomed = false;
    fit();
    invalidate();
  } else return;
  e.preventDefault();
});
el.prev.addEventListener('click', () => void stepBy(-1));
el.next.addEventListener('click', () => void stepBy(1));
el.play.addEventListener('click', () => {
  togglePlay();
});
el.speed.addEventListener('change', () => {
  stepper.video.playbackRate = Number(el.speed.value);
  el.speed.blur();
});
el.slider.addEventListener('change', () => {
  const t = Number(el.slider.value);
  stepper.pause();
  void navigate(() => stepper.showTime(t));
  el.slider.blur();
});
el.clipSelect.addEventListener('change', () => {
  if (state.busy) el.clipSelect.value = state.clip ?? '';
  else if (el.clipSelect.value !== '') void openClip(el.clipSelect.value);
  el.clipSelect.blur();
});
window.addEventListener('resize', resizeCanvas);
window.addEventListener('beforeunload', (e) => {
  if (state.pendingSaves > 0) e.preventDefault();
});

async function start(): Promise<void> {
  try {
    const clips = await listClips();
    for (const c of clips) {
      const option = document.createElement('option');
      option.value = c.name;
      option.textContent = c.name;
      el.clipSelect.append(option);
    }
    const wanted = new URL(location.href).searchParams.get('clip');
    if (wanted !== null && clips.some((c) => c.name === wanted)) {
      el.clipSelect.value = wanted;
      await openClip(wanted);
    }
  } catch (err) {
    showError(err);
  }
}
void start();
