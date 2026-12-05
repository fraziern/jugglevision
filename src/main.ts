import { CameraSource } from './capture/cameraSource';
import { FrameScheduler } from './capture/frameScheduler';
import { LoadSupersededError, type FrameSource, type VideoInfo } from './capture/frameSource';
import { FrameStats } from './capture/frameStats';
import { RoiClient } from './capture/roiClient';
import { VideoFileSource } from './capture/videoFileSource';
import { WorkerDetector } from './detect/workerDetector';
import { DetectionController } from './ui/detectionController';
import { detectorModels } from './detect/models';
import { drawDetections } from './ui/detectionOverlay';
import { drawTracks } from './ui/trackOverlay';
import { drawFeedbackTrails } from './ui/feedbackTrail';
import { trailStyleLabels, trailStyles, type TrailStyle } from './game/trailShape';
import { PatternBoxEditor } from './game/patternBox';
import { settingsVersion, type Settings, type SourceKind } from './game/settings';
import { loadSettings, saveSettings } from './ui/settingsStore';
import { PatternBoxInput } from './ui/patternBoxInput';
import { drawPatternBox } from './ui/patternBoxOverlay';
import { TargetEditor, maxRadiusFrac, minRadiusFrac } from './game/targets';
import { TargetInput } from './ui/targetInput';
import { drawTargets } from './ui/targetOverlay';
import { PeakDetector, peakOptionsForFrame } from './track/peakDetector';
import { evaluatePeak } from './game/hits';
import { FeedbackLog } from './game/feedback';
import {
  ApexMarks,
  Countdown,
  clampFadeSec,
  minMarksForSuggestion,
  autoBox,
  suggestSetup,
} from './game/practice';
import {
  formatRadiusPercent,
  isPresetId,
  presetIds,
  presetLabels,
  type PresetId,
} from './game/presets';
import { drillLabel, drillLengthsSec, formatClock, parseDrillSec } from './game/drill';
import { addRecord, type RoundRecord } from './game/history';
import { RoundTimeline, roundThrow, type RoundThrow } from './game/roundLog';
import { Dashboard } from './ui/dashboard/dashboardView';
import { captureStill, type Still } from './ui/stillCapture';
import { ChromeReveal } from './ui/chromeReveal';
import { Toast } from './ui/toast';
import { drawApexMarks, drawCountdown } from './ui/practiceOverlay';
import { AudioFeedback } from './ui/audioFeedback';
import { drawFeedback } from './ui/feedbackOverlay';
import { loadHistory, saveHistory } from './ui/historyStore';
import { registerOfflineSupport } from './ui/offline';
import { renderHistory } from './ui/historyView';
import {
  addResult,
  emptyStats,
  isScoreMode,
  summarize,
  type ScoreMode,
  type StatsSummary,
} from './game/stats';
import { formatRows, scoreboardText, screenSide, statsRows } from './ui/statsPanel';
import { downloadTextFile } from './ui/downloadFile';
import { TrackLog } from './track/trackLog';
import { LiveErrorMeter } from './track/liveError';
import {
  TrackManager,
  trackerOptionsForFrame,
  type TrackManagerOptions,
} from './track/trackManager';
import appVersion from 'virtual:git-version';
import { Hud } from './ui/hud';
import { Ema } from './util/ema';
import { PlaybackControls } from './ui/playbackControls';
import { VideoCanvas } from './ui/videoCanvas';

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Missing #${id}`);
  return el;
}

const stage = byId('stage', HTMLElement);
const stageMessage = byId('stage-message', HTMLElement);
const stageMessageText = byId('stage-message-text', HTMLParagraphElement);
const transport = byId('transport', HTMLElement);
transport.hidden = true; // only a clip has a playback bar
const canvas = byId('video-canvas', HTMLCanvasElement);
const fileInput = byId('file-input', HTMLInputElement);
const sourceSelect = byId('source-select', HTMLSelectElement);
const mirrorToggle = byId('mirror-toggle', HTMLInputElement);
const idleMessage = stageMessageText.textContent.trim();
/** The setup saved by the last session (SPEC 5.1). */
const saved = loadSettings();
mirrorToggle.checked = saved.mirror;
/** The source of the last activation, or the saved one until something is chosen. */
let lastSourceKind: SourceKind | null = saved.source;
/** The difficulty presets (SPEC 5.3): each keeps the radius the slider last gave it. */
const presetRadii = { ...saved.presetRadii };
let difficulty: PresetId = saved.difficulty;
/** Declared here, before anything that can call `persistSoon` (enabling an editor fires `onChange`). */
let persistTimer: ReturnType<typeof setTimeout> | null = null;

const fileSource = new VideoFileSource();
const cameraSource = new CameraSource();
const videoCanvas = new VideoCanvas(canvas);
const controls = new PlaybackControls({
  playButton: byId('play-button', HTMLButtonElement),
  seekSlider: byId('seek-slider', HTMLInputElement),
  timeLabel: byId('time-label', HTMLSpanElement),
  rateSelect: byId('rate-select', HTMLSelectElement),
});
const scheduler = new FrameScheduler();
controls.onScrubChange = (scrubbing) => {
  if (scrubbing) scheduler.beginSeekGesture();
  else scheduler.endSeekGesture();
};
const frameStats = new FrameStats();
/** What the tracker saw and decided, for the "Save track log" button (SPEC 2.8). */
const trackLog = new TrackLog();
/** The frame on screen, so detector and color-search results can say when they arrived. */
let lastFrameSec = 0;

/**
 * Stalls of the main thread go in the track log as notes, with what Chrome says ran (long
 * animation frames name the scripts), so a stutter in a saved log can be traced to its cause.
 */
if (typeof PerformanceObserver !== 'undefined') {
  interface LoafEntry extends PerformanceEntry {
    blockingDuration?: number;
    scripts?: { sourceFunctionName?: string; sourceURL?: string; duration: number }[];
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as LoafEntry[]) {
        const top = [...(entry.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
        const where =
          top === undefined
            ? ''
            : ` ${top.sourceFunctionName ?? ''} ${(top.sourceURL ?? '').split('/').pop() ?? ''}`;
        trackLog.note(lastFrameSec, `long frame ${entry.duration.toFixed(0)} ms${where}`);
      }
    }).observe({ type: 'long-animation-frame', buffered: false });
  } catch {
    // An older Chrome without long animation frames: no notes.
  }
}
let tracker = new TrackManager({
  onEvent: (e) => {
    trackLog.event(e);
  },
});
let trackerHeightPx = 0;
/** Peaks (SPEC 3.1) are scored against the targets and shown as feedback (3.5). */
let peakDetector = new PeakDetector();
const feedback = new FeedbackLog();
const audio = new AudioFeedback();
const peakLatencyMs = new Ema(0.2);
/** The last scored peak, for the HUD. */
let lastResultText = '–';
/** Peaks in this pass of the clip (reset by a seek, a loop or a new source), by what scoring did with them (HUD `peaks`). */
const peakCounts = { hit: 0, miss: 0, low: 0, off: 0 };
/** Session stats (SPEC 3.6): reset by the button, a new source, and a clip's seek or loop. */
let stats = emptyStats();
/** The scored throws behind `stats`, for the round dashboard (SPEC 5.8); cleared with them. */
let roundThrows: RoundThrow[] = [];
const roundTimeline = new RoundTimeline();
const statsPanel = byId('stats-panel', HTMLElement);
const statsText = byId('stats-text', HTMLPreElement);
const scoreValue = byId('score-value', HTMLElement);
const scoreSub = byId('score-sub', HTMLElement);
const scoreBreakout = byId('score-breakout', HTMLElement);
let shownScore = 0;
let trailStyle: TrailStyle = saved.trailStyle;
const trailSelect = byId('trail-select', HTMLSelectElement);
for (const s of trailStyles) trailSelect.add(new Option(trailStyleLabels[s], String(s)));
trailSelect.value = String(trailStyle);
trailSelect.addEventListener('change', () => {
  const v = Number(trailSelect.value);
  trailStyle = trailStyles.find((s) => s === v) ?? 0;
  videoCanvas.draw();
  persistSoon();
});
const scoreModeSelect = byId('score-mode-select', HTMLSelectElement);
scoreModeSelect.value = saved.scoreMode;
const scoreModeNow = (): ScoreMode =>
  isScoreMode(scoreModeSelect.value) ? scoreModeSelect.value : 'points';
scoreModeSelect.addEventListener('change', () => {
  renderStats();
  persistSoon();
});

/** Writes the panel: shown while the targets are, with the sides as they are drawn. */
function renderStats(): void {
  statsPanel.hidden = !targetsToggle.checked;
  const summary = summarize(stats);
  statsText.textContent = formatRows(statsRows(summary, videoCanvas.mirrored));
  // The big score in the corner (SPEC 6.2, 6.4): by the chosen mode, the left/right breakout, then hits and streak.
  const board = scoreboardText(summary, scoreModeNow(), videoCanvas.mirrored);
  scoreValue.textContent = String(board.value);
  scoreBreakout.textContent = board.breakout;
  scoreSub.textContent = board.detail;
  if (board.value > shownScore) {
    scoreValue.classList.remove('pop');
    scoreValue.getBoundingClientRect(); // a layout read, so the animation restarts
    scoreValue.classList.add('pop');
  }
  shownScore = board.value;
}
function resetStats(): void {
  stats = emptyStats();
  roundThrows = [];
  renderStats();
}
byId('stats-reset', HTMLButtonElement).addEventListener('click', resetStats);
const historyDialog = byId('history-dialog', HTMLElement);
const historyButton = byId('history-button', HTMLButtonElement);
function closeHistory(): void {
  historyDialog.hidden = true;
  historyButton.focus();
}
historyButton.addEventListener('click', () => {
  renderHistory(byId('history-body', HTMLElement), history);
  historyDialog.hidden = false;
  byId('history-close', HTMLButtonElement).focus(); // so the keyboard can reach the card
});
byId('history-close', HTMLButtonElement).addEventListener('click', closeHistory);
byId('history-clear', HTMLButtonElement).addEventListener('click', () => {
  if (history.length === 0 || !window.confirm('Delete all saved rounds?')) return;
  history = [];
  saveHistory(history);
  syncHistoryButton();
  closeHistory(); // nothing left to show
  renderHistory(byId('history-body', HTMLElement), history);
});
historyDialog.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeHistory();
});

function resetPeakCounts(): void {
  peakCounts.hit = peakCounts.miss = peakCounts.low = peakCounts.off = 0;
}
const roiClient = new RoiClient();
/** Dev only: `?opts={"resetRadiusPx":30}` overrides tracker options, to try values on a clip. */
const devTrackerOptions: TrackManagerOptions = import.meta.env.DEV
  ? (JSON.parse(new URLSearchParams(location.search).get('opts') ?? '{}') as TrackManagerOptions)
  : {};
/** Dev only: `?noroi` switches the color search off, to compare the ring error without it. */
const roiEnabled = !(import.meta.env.DEV && new URLSearchParams(location.search).has('noroi'));
/** How far the rings drawn were from the detector's balls, a few frames later (SPEC 2.5). */
let ringError = new LiveErrorMeter(50);
/** Main-thread ms per frame spent on tracking: advance, the ROI step and the detector results. */
const trackerMs = new Ema(0.1);
/** Share of the ROI searches that found their ball, and the worker's ms per search. */
const roiHitRate = new Ema(0.1);
const roiWorkerMs = new Ema(0.1);
/** Time spent in `tracker.ingest` since the last frame, added to that frame's tracker ms. */
let ingestMs = 0;
const hud = new Hud(byId('hud', HTMLPreElement));
const toast = new Toast(byId('toast', HTMLElement));
// The tracker HUD is off until switched on (SPEC 6.2): the switch, or the H key.
const hudToggle = byId('hud-toggle', HTMLInputElement);
hudToggle.checked = saved.hudVisible;
hud.setVisible(hudToggle.checked);
hudToggle.addEventListener('change', () => {
  hud.setVisible(hudToggle.checked);
  videoCanvas.draw(); // the tracker trails follow it
  persistSoon();
});
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'h' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  // Not while typing or choosing in a menu (type-ahead "h" picks "Hard").
  const t = e.target;
  if (t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
  if (t instanceof HTMLInputElement && t.type === 'text') return;
  if (t instanceof HTMLElement && t.isContentEditable) return;
  hudToggle.checked = !hudToggle.checked;
  hud.setVisible(hudToggle.checked);
  videoCanvas.draw();
  persistSoon();
});
new ChromeReveal({
  stage: byId('stage', HTMLElement),
  drawer: byId('settings', HTMLElement),
  transport,
}).start();
const detection = new DetectionController(
  {
    modelSelect: byId('model-select', HTMLSelectElement),
    backendSelect: byId('backend-select', HTMLSelectElement),
    classSelect: byId('class-select', HTMLSelectElement),
  },
  new WorkerDetector(),
  import.meta.env.BASE_URL,
  detectorModels,
);

// Main-thread (JS) time spent per frame, incl. HUD writes. GPU work from drawImage is
// asynchronous and not included. Wall clock: perf HUD only, never physics.
const frameCpuMs = new Ema(0.1);

/** The source whose frames are shown (or are being started); null when nothing is. */
let activeSource: FrameSource | null = null;
/** The last clip that finished loading, so switching back from the camera can resume it. */
let loadedClip: VideoInfo | null = null;
/** Listeners on the active source's <video>; aborted when it changes. */
let videoListeners: AbortController | null = null;

/** What the track log is of: the camera, or the clip being played. */
function logName(): string {
  return activeSource === cameraSource ? 'camera' : (loadedClip?.name ?? 'camera');
}

byId('save-log-button', HTMLButtonElement).addEventListener('click', () => {
  const heightPx = trackerHeightPx;
  trackLog.note(lastFrameSec, 'saved'); // marks the moment you pressed the button
  const log = trackLog.toJSON({
    clip: logName(),
    widthPx: activeSource?.video.videoWidth ?? 0,
    heightPx,
    options: heightPx > 0 ? { ...trackerOptionsForFrame(heightPx), ...devTrackerOptions } : {},
  });
  const base = logName()
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w-]+/g, '_');
  downloadTextFile(`track-log-${base}-${lastFrameSec.toFixed(1)}s.json`, JSON.stringify(log));
});
videoCanvas.mirrored = mirrorToggle.checked;
mirrorToggle.addEventListener('change', () => {
  videoCanvas.mirrored = mirrorToggle.checked;
  persistSoon();
  renderStats(); // the circles swap sides on screen
});
/** The detector boxes and the tracker's trails and rings are debug drawing: only with the tracker HUD. */
function showTrackerAids(): boolean {
  return hudToggle.checked;
}
videoCanvas.addOverlay((ctx, view) => {
  if (showTrackerAids()) drawDetections(ctx, view, detection.detections, detection.currentModel);
});
// The feedback trails (SPEC 5.5): their own overlay, for the player; the look is the Trails menu.
videoCanvas.addOverlay((ctx, view) => {
  drawFeedbackTrails(ctx, view, tracker.tracks, trailStyle);
});
videoCanvas.addOverlay((ctx, view) => {
  if (showTrackerAids()) drawTracks(ctx, view, tracker.tracks);
});
// The pattern box (SPEC 3.2) lives in unmirrored video pixels and outlasts a source switch: a
// frame of another size scales it, and hiding it (the toggle) does not clear it.
const patternBox = new PatternBoxEditor();
const boxToggle = byId('box-toggle', HTMLInputElement);
const boxInput = new PatternBoxInput(canvas, patternBox, () => videoCanvas.mirrored);
boxInput.onChange = () => {
  videoCanvas.draw(); // a paused frame is not redrawn by the frame loop
  persistSoon();
};
// The targets (SPEC 3.3) are derived from the box. One editor owns the pointer at a time: the box
// while "Pattern box" is on, otherwise the targets.
const targets = new TargetEditor(
  () => patternBox.box,
  (box) => {
    patternBox.setBox(box); // a shift-drag moves both targets by moving the box they hang on
  },
);
const targetsToggle = byId('targets-toggle', HTMLInputElement);
const radiusSlider = byId('radius-slider', HTMLInputElement);
const targetInput = new TargetInput(canvas, targets, () => videoCanvas.mirrored);
targetInput.onChange = () => {
  // An edge drag changed the radius: it edits the selected preset, like the slider.
  if (Math.abs(targets.radiusFrac - presetRadii[difficulty]) > 1e-9) {
    presetRadii[difficulty] = targets.radiusFrac;
    radiusSlider.value = String(targets.radiusFrac * 100);
    showDifficulty(false);
  }
  videoCanvas.draw();
  persistSoon();
};
function updateEditing(): void {
  // Turn the one that is going off first, so it cannot reset the cursor the other one just set.
  const boxOn = boxToggle.checked;
  const targetsOn = targetsToggle.checked && !boxOn;
  if (!boxOn) boxInput.setEnabled(false);
  if (!targetsOn) targetInput.setEnabled(false);
  if (boxOn) boxInput.setEnabled(true);
  if (targetsOn) targetInput.setEnabled(true);
}
boxToggle.addEventListener('change', () => {
  updateEditing();
  persistSoon();
});
targetsToggle.addEventListener('change', () => {
  updateEditing();
  persistSoon();
  renderStats();
  videoCanvas.draw();
});
// Restore the saved setup. The box is set in the frame it was drawn on, so the first real frame
// scales it if the source is another size.
if (saved.box !== null) {
  patternBox.setFrame(saved.box.frameWidthPx, saved.box.frameHeightPx);
  patternBox.setBox(saved.box);
}
boxToggle.checked = saved.boxVisible;
targetsToggle.checked = saved.targetsVisible;
targets.setRadiusFrac(presetRadii[difficulty]);
if (saved.target !== null) targets.setTarget(saved.target);
updateEditing();

function currentSettings(): Settings {
  const box = patternBox.box;
  const frame = patternBox.frameSize;
  return {
    version: settingsVersion,
    mirror: mirrorToggle.checked,
    trailStyle,
    drillSec: drillSec(),
    scoreMode: scoreModeNow(),
    hudVisible: hudToggle.checked,
    source: lastSourceKind,
    boxVisible: boxToggle.checked,
    targetsVisible: targetsToggle.checked,
    box:
      box === null || !(frame.widthPx > 0)
        ? null
        : { ...box, frameWidthPx: frame.widthPx, frameHeightPx: frame.heightPx },
    target: targets.place,
    difficulty,
    presetRadii: { ...presetRadii },
    trailFadeSec,
  };
}
/** Saves the setup shortly after the last change: a drag changes it every pointer move. */
function persistSoon(): void {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 250);
}
function persistNow(): void {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = null;
  saveSettings(currentSettings());
}
addEventListener('pagehide', persistNow);
addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistNow(); // a mobile tab may be killed without pagehide
});

radiusSlider.min = String(minRadiusFrac * 100);
radiusSlider.value = String(targets.radiusFrac * 100); // a reload may have restored an old value
radiusSlider.max = String(maxRadiusFrac * 100);
// Difficulty presets (SPEC 5.3): the menu picks a preset and the slider sets that preset's radius,
// which is remembered. The options show each radius.
const difficultySelect = byId('difficulty-select', HTMLSelectElement);
for (const id of presetIds) difficultySelect.add(new Option(presetLabels[id], id));
function showDifficulty(moveSlider = true): void {
  for (const option of difficultySelect.options) {
    if (!isPresetId(option.value)) continue;
    option.text = `${presetLabels[option.value]} (${formatRadiusPercent(presetRadii[option.value])})`;
  }
  difficultySelect.value = difficulty;
  if (moveSlider) radiusSlider.value = String(presetRadii[difficulty] * 100); // not mid-drag
}
showDifficulty();
difficultySelect.addEventListener('change', () => {
  if (!isPresetId(difficultySelect.value)) return;
  difficulty = difficultySelect.value;
  targets.setRadiusFrac(presetRadii[difficulty]);
  showDifficulty();
  videoCanvas.draw();
  persistSoon();
});
radiusSlider.addEventListener('input', () => {
  targets.setRadiusFrac(Number(radiusSlider.value) / 100);
  presetRadii[difficulty] = targets.radiusFrac; // the slider sets the selected preset
  showDifficulty(false);
  videoCanvas.draw();
  persistSoon();
});
byId('targets-reset-button', HTMLButtonElement).addEventListener('click', () => {
  targets.reset();
  videoCanvas.draw();
  persistSoon();
});
byId('box-clear-button', HTMLButtonElement).addEventListener('click', () => {
  patternBox.clear();
  videoCanvas.draw();
  persistSoon();
});
videoCanvas.addOverlay((ctx, view) => {
  patternBox.setFrame(view.widthPx, view.heightPx);
  const box = patternBox.displayBox;
  if (boxToggle.checked && box !== null) drawPatternBox(ctx, view, box, true);
  targets.setFrame(view.widthPx, view.heightPx);
  const pair = targets.circles;
  if (targetsToggle.checked && pair !== null) {
    drawTargets(ctx, view, pair, !boxToggle.checked, ringAlphaNow());
  }
});
// The outlines fade out while a timed round runs (the fill and center dots stay), and back in after it.
const ringFadeMs = 800;
let ringFrom = 1;
let ringTo = 1;
let ringStartMs = 0;
let ringRedrawPending = false;
function ringAlphaNow(): number {
  const k = Math.min(1, (performance.now() - ringStartMs) / ringFadeMs);
  // A paused frame has no loop to redraw during the fade. One redraw at a time: this is called by
  // two overlays per draw, so scheduling one each would double the redraws every frame.
  if (k < 1 && !ringRedrawPending) {
    ringRedrawPending = true;
    requestAnimationFrame(() => {
      ringRedrawPending = false;
      videoCanvas.draw();
    });
  }
  return ringFrom + (ringTo - ringFrom) * k;
}
function fadeRingsTo(alpha: number): void {
  if (alpha === ringTo) return;
  ringFrom = ringAlphaNow();
  ringTo = alpha;
  ringStartMs = performance.now();
  videoCanvas.draw();
}
// Practice mode (SPEC 5.2): apex dots that fade, and the countdown to scoring.
const practiceToggle = byId('practice-toggle', HTMLInputElement);
const fadeSlider = byId('fade-slider', HTMLInputElement);
const fadeLabel = byId('fade-label', HTMLSpanElement);
const practiceStatus = byId('practice-status', HTMLParagraphElement);
const startButton = byId('start-button', HTMLButtonElement);
const practiceMarks = new ApexMarks();
const countdown = new Countdown();
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let countdownLeft = 0;
let trailFadeSec = clampFadeSec(saved.trailFadeSec);
fadeSlider.value = String(trailFadeSec);
fadeLabel.textContent = `${String(trailFadeSec)} s`;
fadeSlider.addEventListener('input', () => {
  trailFadeSec = clampFadeSec(Number(fadeSlider.value));
  fadeLabel.textContent = `${String(trailFadeSec)} s`;
  videoCanvas.draw();
  persistSoon();
});
videoCanvas.addOverlay((ctx, view) => {
  if (practiceToggle.checked) {
    drawApexMarks(ctx, view, practiceMarks.active(lastFrameSec, trailFadeSec));
  }
  if (countdown.running && countdownLeft > 0) drawCountdown(ctx, view, countdownLeft);
});
/** A practice message: in the drawer, and as a toast since the drawer is gone by the time it is read. */
function say(text: string): void {
  practiceStatus.textContent = text;
  toast.show(text);
}
function stopCountdown(): void {
  countdown.cancel();
  countdownLeft = 0;
  if (countdownTimer !== null) clearInterval(countdownTimer);
  countdownTimer = null;
  startButton.disabled = false;
}
// The timed drill (SPEC 5.4): after the Start countdown, a round of the chosen length.
const drillSelect = byId('drill-select', HTMLSelectElement);
for (const s of drillLengthsSec) drillSelect.add(new Option(drillLabel(s), String(s)));
drillSelect.value = String(saved.drillSec);
const drillSec = (): number => parseDrillSec(Number(drillSelect.value));
drillSelect.addEventListener('change', persistSoon);
const drillClock = new Countdown();
let drillTimerId: ReturnType<typeof setInterval> | null = null;
/** The round is over and its dashboard is up: throws are not scored until it is closed. */
let drillOver = false;
let drillEndTimer: ReturnType<typeof setTimeout> | null = null;
let drillLastStepMs = 0;
/** Throws are scored this long after the clock hits zero: a peak is found a little after its apex. */
const drillGraceMs = 400;
/** One beep a second from this many seconds left (3, 2, 1), then a longer one at zero. */
const drillBeepFromSec = 3;
/** An untimed run is on: a click on the video stops it (and shows the dashboard). */
let untimedRun = false;
const timerEl = byId('timer', HTMLElement);
const drillSummaryEl = byId('drill-summary', HTMLElement);
const dashboard = new Dashboard(byId('dashboard-body', HTMLElement));
/** The frame at the start of the round, behind the dashboard's peaks. */
let roundStill: Still | null = null;
/** Seconds of footage the round covered when it ended. */
let roundEndSec = 0;
/** Ends the clock and clears the timer and the summary, without scoring. */
function cancelDrill(): void {
  drillClock.cancel();
  if (drillEndTimer !== null) clearTimeout(drillEndTimer);
  drillEndTimer = null;
  if (drillTimerId !== null) clearInterval(drillTimerId);
  drillTimerId = null;
  drillOver = false;
  untimedRun = false;
  timerEl.hidden = true;
  timerEl.classList.remove('low');
  drillSummaryEl.hidden = true;
  dashboard.clear();
  fadeRingsTo(1);
}
/** The clock hit zero: a final tone now, and the dashboard once the last throws have been scored. */
function endDrill(fullSec?: number): void {
  // The round's length when its clock ran out, else how long it ran before a click ended it.
  roundTotalSec = fullSec ?? (performance.now() - roundStartMs) / 1000;
  roundEndSec = roundTimeline.elapsedSec;
  cancelDrill();
  audio.playEnd();
  drillEndTimer = setTimeout(showDrillSummary, drillGraceMs);
}
/** When the round (or untimed run) began, and how long it lasted: the dashboard's time. */
let roundStartMs = 0;
let roundTotalSec = 0;
/** The length the round was set to, 0 for an untimed run. */
let roundPlannedSec = 0;
/** The level the round began at (the setting may change before the dashboard shows). */
let roundDifficulty: PresetId = difficulty;
/** The saved rounds (SPEC 5.6), oldest first. */
let history = loadHistory();
/** The history button works once there is a round to show. */
function syncHistoryButton(): void {
  historyButton.disabled = history.length === 0;
}
syncHistoryButton();
function recordRound(summary: StatsSummary): void {
  if (summary.scored === 0) return; // nothing was thrown: nothing to keep
  const record: RoundRecord = {
    endedAtMs: Date.now(), // labels the record only; no physics uses it
    durationSec: roundTotalSec,
    plannedSec: roundPlannedSec,
    difficulty: roundDifficulty,
    points: summary.totalScore,
    hits: summary.hits,
    throws: summary.scored,
    bestStreak: summary.bestStreak,
  };
  history = addRecord(history, record);
  saveHistory(history);
  syncHistoryButton();
}
function showDrillSummary(): void {
  drillEndTimer = null;
  drillOver = true;
  const summary = summarize(stats);
  const earlier = history; // before this round joins it
  recordRound(summary);
  const video = activeSource?.video;
  drillSummaryEl.hidden = false; // first: the charts are drawn at their size on screen
  dashboard.show({
    throws: roundThrows,
    endSec: roundEndSec,
    durationSec: roundTotalSec,
    plannedSec: roundPlannedSec,
    difficulty: roundDifficulty,
    history: earlier,
    summary,
    mode: scoreModeNow(),
    mirrored: videoCanvas.mirrored,
    targets: targets.circles,
    frame: roundStill ?? {
      widthPx: video?.videoWidth || canvas.width,
      heightPx: video?.videoHeight || canvas.height,
    },
    stillUrl: roundStill?.canvas.toDataURL('image/jpeg', 0.85) ?? null,
  });
  roundStill = null; // the dashboard holds its own copy
  byId('drill-again', HTMLButtonElement).focus(); // so the keyboard can reach the dashboard
  videoCanvas.draw();
}
function beginDrill(): void {
  const seconds = drillSec();
  roundStartMs = performance.now();
  roundPlannedSec = seconds;
  roundDifficulty = difficulty;
  roundTimeline.reset();
  roundStill = activeSource === null ? null : captureStill(activeSource.video);
  if (seconds === 0) {
    untimedRun = true;
    return;
  }
  drillClock.start(performance.now(), seconds);
  fadeRingsTo(0);
  drillLastStepMs = performance.now();
  const step = (): void => {
    const nowMs = performance.now();
    // A paused clip does not play, so the round waits for it.
    if (activeSource?.kind === 'file' && activeSource.video.paused) {
      drillClock.extend(nowMs - drillLastStepMs);
    }
    drillLastStepMs = nowMs;
    const state = drillClock.tick(nowMs);
    if (state === null) return;
    if (state.finished) {
      endDrill(seconds);
      return;
    }
    timerEl.textContent = formatClock(state.secondsLeft);
    timerEl.hidden = false;
    timerEl.classList.toggle('low', state.secondsLeft <= 10);
    if (state.changed && state.secondsLeft <= drillBeepFromSec) {
      audio.playCountdownBeep();
    }
  };
  step();
  drillTimerId = setInterval(step, 100);
}
byId('drill-again', HTMLButtonElement).addEventListener('click', () => {
  cancelDrill();
  startScoring();
});
function closeDrill(): void {
  cancelDrill();
  resetStats();
}
byId('drill-close', HTMLButtonElement).addEventListener('click', closeDrill);
// The dashboard is modal. On the window, in the capture phase: a click on a chart leaves the focus
// on the page, and nothing behind (the drawer, the playback keys) may get Escape, Tab or Space.
window.addEventListener(
  'keydown',
  (e) => {
    if (drillSummaryEl.hidden) return;
    if (e.key === 'Escape') {
      closeDrill();
    } else if (e.key === 'Tab') {
      const again = byId('drill-again', HTMLButtonElement);
      (document.activeElement === again ? byId('drill-close', HTMLButtonElement) : again).focus();
    } else if (e.code !== 'Space' || e.target instanceof HTMLButtonElement) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  },
  true,
);
const practiceLabel = byId('practice-label', HTMLElement);
/** The large "Practice Mode" label on the stage, shown while practice is on. */
function showPracticeLabel(): void {
  practiceLabel.hidden = !practiceToggle.checked;
}
practiceToggle.addEventListener('change', () => {
  showPracticeLabel();
  if (practiceToggle.checked) cancelDrill(); // moving the setup ends a round
  if (!practiceToggle.checked) {
    stopCountdown();
    practiceMarks.clear();
  }
  practiceStatus.textContent = practiceToggle.checked ? 'Throw a few, then Suggest targets' : '';
  videoCanvas.draw();
});
byId('suggest-button', HTMLButtonElement).addEventListener('click', () => {
  const marks = practiceMarks.active(lastFrameSec, trailFadeSec);
  // No box drawn (the usual start): one implied by the throws serves as the targets' frame.
  const box = patternBox.box ?? autoBox(marks, patternBox.frameSize);
  const setup = box === null ? null : suggestSetup(box, marks);
  if (setup === null) {
    say(`Need ${String(minMarksForSuggestion)}+ practice throws (${String(marks.length)} so far)`);
    return;
  }
  // The targets mirror about the box's center line, so it has to be the middle of the throws.
  if (patternBox.box === null || setup.boxMoved) patternBox.setBox(setup.box);
  targets.setTarget(setup.target);
  targetsToggle.checked = true;
  updateEditing();
  renderStats(); // the stats panel shows only while the targets do
  say(
    `Targets set from ${String(marks.length)} throws${setup.boxMoved ? ', box centered on them' : ''}`,
  );
  persistSoon();
  videoCanvas.draw();
});
/** Stops practice and counts down to scoring (the Start button, or a click on the video). */
function startScoring(): void {
  if (countdown.running) return;
  if (patternBox.box === null) {
    say('Turn on Practice, throw a few, then Suggest targets');
    return;
  }
  cancelDrill(); // a new start replaces a round in progress
  audio.unlock();
  // Scoring needs the targets shown and the box not being edited.
  boxToggle.checked = false;
  targetsToggle.checked = true;
  updateEditing();
  renderStats();
  persistSoon();
  startButton.disabled = true;
  countdown.start(performance.now());
  const step = (): void => {
    const state = countdown.tick(performance.now());
    if (state === null) return;
    if (state.finished) {
      stopCountdown();
      practiceToggle.checked = false;
      showPracticeLabel();
      practiceMarks.clear();
      resetStats();
      resetPeakCounts();
      say('Scoring');
      audio.playTick(true);
      beginDrill();
    } else {
      countdownLeft = state.secondsLeft;
      practiceStatus.textContent = `Starting in ${String(state.secondsLeft)}…`;
      if (state.changed) audio.playTick(false);
    }
    videoCanvas.draw(); // a paused frame is not redrawn by the frame loop
  };
  step();
  countdownTimer = setInterval(step, 100);
}
startButton.addEventListener('click', startScoring);

// On the video (SPEC 6.5): dragging a target turns practice on (you are moving the setup), and a
// click starts scoring while practice is on. A press that moves more than a few px is a drag.
const clickSlopPx = 5;
let press: { x: number; y: number; moved: boolean; onTarget: boolean } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  press =
    e.button === 0
      ? {
          x: e.clientX,
          y: e.clientY,
          moved: false,
          onTarget: targetInput.enabled && targets.dragging,
        }
      : null;
});
canvas.addEventListener('pointermove', (e) => {
  if (press === null || press.moved) return;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= clickSlopPx) return;
  press.moved = true;
  if (!press.onTarget) return;
  if (countdown.running) {
    stopCountdown(); // moving the setup cancels a start in progress
    practiceStatus.textContent = '';
  }
  if (practiceToggle.checked) return;
  practiceToggle.checked = true;
  practiceToggle.dispatchEvent(new Event('change'));
});
/** What a click on the video does (and Space with the camera): start, cancel a start, or end a run. */
function runAction(): void {
  if (drillEndTimer !== null) return; // the round just ended: the dashboard is about to show
  if (countdown.running) {
    // A click during the Start countdown cancels it, and the round that would follow.
    stopCountdown();
    say('Start canceled');
    videoCanvas.draw();
    return;
  }
  // Practice or not: a click starts a run, unless one is starting.
  if (boxToggle.checked) return;
  if (untimedRun || drillClock.running)
    endDrill(); // a run or a timed round in progress: the click ends it (and shows the dashboard)
  else startScoring();
}
canvas.addEventListener('pointerup', (e) => {
  const click = press !== null && !press.moved && e.button === 0;
  press = null;
  if (click) runAction();
});
// Space does the same with the camera (a clip keeps Space for play/pause). Capture phase, so it
// comes before the playback controls; not on a button, menu or text field, which use Space.
window.addEventListener(
  'keydown',
  (e) => {
    if (
      e.code !== 'Space' ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      activeSource?.kind !== 'camera'
    ) {
      return;
    }
    if (!historyDialog.hidden || !drillSummaryEl.hidden) return; // a dialog is up: not behind it
    const t = e.target;
    if (t instanceof HTMLButtonElement || t instanceof HTMLSelectElement) return;
    if (t instanceof HTMLTextAreaElement) return;
    if (t instanceof HTMLInputElement && t.type !== 'range') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) runAction();
  },
  true,
);
canvas.addEventListener('pointercancel', () => {
  press = null;
});
// Last, so the feedback is drawn over the targets.
videoCanvas.addOverlay((ctx, view) => {
  drawFeedback(ctx, view, feedback.active(lastFrameSec), ringAlphaNow());
});

audio.enabled = byId('sound-toggle', HTMLInputElement).checked;
byId('sound-toggle', HTMLInputElement).addEventListener('change', (e) => {
  if (e.target instanceof HTMLInputElement) audio.enabled = e.target.checked;
});
// Browsers keep audio off until a user gesture: any click or key press turns it on.
for (const type of ['pointerdown', 'keydown'] as const) {
  window.addEventListener(type, () => {
    audio.unlock();
  });
}
detection.onResult = () => {
  const tSec = detection.latestMediaTimeSec;
  if (tSec !== null) {
    const startMs = performance.now();
    tracker.ingest(tSec, detection.ballDetections);
    trackLog.detections(
      lastFrameSec,
      tSec,
      detection.ballDetections.map((d) => ({
        ...d.box,
        score: d.score,
        classId: d.classId,
        ...(d.color === undefined
          ? {}
          : { hueDeg: d.color.hueDeg, saturation: d.color.saturation }),
      })),
    );
    ringError.compare(
      tSec,
      detection.ballDetections.map((d) => ({
        xPx: (d.box.x1 + d.box.x2) / 2,
        yPx: (d.box.y1 + d.box.y2) / 2,
      })),
    );
    ingestMs += performance.now() - startMs;
  }
  // A paused frame isn't redrawn by the frame loop, so show its boxes now.
  if (activeSource?.video.paused === true) videoCanvas.draw();
};
roiClient.onResult = (tSec, results, workerMs) => {
  const startMs = performance.now();
  for (const r of results) {
    trackLog.blob(lastFrameSec, tSec, r.id, r.blob);
    if (r.blob !== null) tracker.applyBlob(r.id, r.blob.xPx, r.blob.yPx, tSec);
  }
  if (results.length > 0) {
    roiHitRate.add(results.filter((r) => r.blob !== null).length / results.length);
  }
  roiWorkerMs.add(workerMs);
  ingestMs += performance.now() - startMs;
};
detection.onStatusChange = () => {
  // Only once a frame has filled the HUD, so the detector lines stay below the others.
  if (hud.has('capture')) {
    showDetectionHud();
  }
  videoCanvas.draw(); // boxes may have been cleared
  // A paused clip presents no new frame, so detect the one on screen once the model is ready.
  const video = activeSource?.video;
  if (detection.isReady && video?.paused === true) {
    detection.detectFrame(video, video.currentTime);
  }
};
void detection.configure();

scheduler.onFrame((frame) => {
  const startMs = performance.now();
  // Boxes from before a seek/loop belong to another moment: drop them.
  if (frame.discontinuity) {
    detection.clearResults();
    tracker.reset();
    peakDetector.reset();
    feedback.clear();
    practiceMarks.clear();
    lastResultText = '–';
    resetPeakCounts(); // the HUD counts are for this pass of the clip
    // A clip's seek or loop starts a new pass; a camera has no such thing, so its session goes on.
    // (not mid-round: a clip shorter than the round loops, and the round counts all of it)
    const inRound = drillClock.running || untimedRun || drillEndTimer !== null;
    if (activeSource?.kind === 'file' && !inRound) resetStats();
    trackLog.note(frame.mediaTimeSec, 'discontinuity');
    roiClient.cancel(); // its answer is about the old moment
    ringError.reset();
  }
  const heightPx = activeSource?.video.videoHeight ?? 0;
  if (heightPx > 0 && heightPx !== trackerHeightPx) {
    trackerHeightPx = heightPx; // pixel gates and gravity scale with the frame
    ringError = new LiveErrorMeter(0.05 * heightPx, { maxPairPx: 0.15 * heightPx });
    peakDetector = new PeakDetector(peakOptionsForFrame(heightPx));
    tracker = new TrackManager({
      ...trackerOptionsForFrame(heightPx),
      ...devTrackerOptions,
      firstId: tracker.nextTrackId,
      onEvent: (e) => {
        trackLog.event(e);
      },
    });
  }
  const trackStartMs = performance.now();
  lastFrameSec = frame.mediaTimeSec;
  roundTimeline.advance(frame.mediaTimeSec, frame.discontinuity);
  tracker.advance(frame.mediaTimeSec);
  trackLog.frame(frame.mediaTimeSec, tracker.tracks);
  const scored = scorePeaks(frame.mediaTimeSec);
  if (roiEnabled && activeSource !== null && !roiClient.busy) {
    const regions = tracker.roiRequests();
    if (regions.length > 0) void roiClient.search(activeSource.video, frame.mediaTimeSec, regions);
  }
  ringError.record(
    frame.mediaTimeSec,
    tracker.tracks.filter((t) => t.status === 'active'),
  );
  trackerMs.add(performance.now() - trackStartMs + ingestMs);
  ingestMs = 0;
  if (activeSource !== null) {
    detection.onFrame(activeSource.video, frame.mediaTimeSec, frame.discontinuity);
  }
  videoCanvas.draw();
  // From the apex to the feedback being drawn: the detection lag (media time) plus this frame's
  // processing (wall clock). It leaves out the frame's delivery to the page, camera exposure and
  // the display, so it is a lower bound on what the player sees, not an end-to-end figure.
  for (const peak of scored) {
    peakLatencyMs.add((frame.mediaTimeSec - peak.tSec) * 1000 + (performance.now() - startMs));
  }
  controls.updateTime(frame.mediaTimeSec);
  frameStats.add(frame);
  updateHud(frame.mediaTimeSec, frame.frameIndex);
  frameCpuMs.add(performance.now() - startMs); // shown on the next HUD update
});

/**
 * Finds this frame's peaks and scores them against the targets, adding feedback (and a tone for a
 * hit). Scores only while the targets are shown and the pattern box is not being edited. Returns
 * the peaks that were scored.
 */
function scorePeaks(tSec: number): { tSec: number }[] {
  const peaks = peakDetector.update(tSec, tracker.tracks, tracker.gravityPxPerS2);
  const pair = targets.circles;
  // Not during the Start countdown (a round's Again), and not once the round's dashboard is up.
  const scoring =
    pair !== null &&
    targetsToggle.checked &&
    !boxToggle.checked &&
    !drillOver &&
    !countdown.running;
  const scored: { tSec: number }[] = [];
  for (const peak of peaks) {
    if (practiceToggle.checked) {
      // Practice (SPEC 5.2): the apex leaves a fading dot and is not scored.
      practiceMarks.add({ xPx: peak.xPx, yPx: peak.yPx, tSec: peak.detectedSec });
      peakCounts.off++;
      trackLog.peak(peak, 'off');
      continue;
    }
    if (!scoring) {
      peakCounts.off++;
      trackLog.peak(peak, 'off');
      continue;
    }
    const result = evaluatePeak(peak, pair);
    if (result === null) {
      peakCounts.low++; // a low pass
      trackLog.peak(peak, 'low');
      continue;
    }
    peakCounts[result.hit ? 'hit' : 'miss']++;
    trackLog.peak(peak, result.hit ? 'hit' : 'miss', {
      xPx: peak.xPx - result.dxPx,
      yPx: peak.yPx - result.dyPx,
      radiusPx: result.radiusPx,
      distPx: result.distPx,
    });
    feedback.add(result);
    stats = addResult(stats, result);
    roundThrows.push(roundThrow(result, roundTimeline));
    renderStats();
    if (result.hit) audio.playHit(result.score);
    // The side as drawn: the mirrored display swaps the video-space sides.
    const shownSide = screenSide(result.side, videoCanvas.mirrored);
    lastResultText = result.hit
      ? `hit ${shownSide} ${String(result.score)} (dx ${result.dxPx.toFixed(0)}, dy ${result.dyPx.toFixed(0)} px)`
      : `miss ${shownSide} (${result.distPx.toFixed(0)} px out of ${result.radiusPx.toFixed(0)})`;
    scored.push(peak);
  }
  return scored;
}

/** frameIndex is null when filling the HUD without a frame callback (e.g. a paused clip). */
function updateHud(mediaTimeSec: number, frameIndex: number | null): void {
  const video = activeSource?.video;
  if (video === undefined) return;
  const frame = frameStats.snapshot();
  hud.set('version', appVersion); // first, so it stays on top
  hud.set('capture', video.paused ? 'paused' : `${frame.captureFps.toFixed(1)} fps`);
  hud.set('clip', frame.clipFps > 0 ? `${frame.clipFps.toFixed(2)} fps` : '–');
  hud.set('missed', `${String(frame.missedFrames)} frames`);
  hud.set('decoder drops', String(video.getVideoPlaybackQuality().droppedVideoFrames));
  hud.set('seeks/jumps', String(scheduler.discontinuityCount));
  hud.set('frame cpu', Number.isNaN(frameCpuMs.value) ? '–' : `${frameCpuMs.value.toFixed(2)} ms`);
  hud.set('t', `${mediaTimeSec.toFixed(3)} s`);
  hud.set('frame', frameIndex === null ? '–' : `#${String(frameIndex)}`);
  const all = tracker.tracks;
  const live = all.filter((t) => t.status === 'active');
  const held = all.filter((t) => t.status === 'dormant');
  hud.set(
    'tracks',
    `${String(live.length)} active, ${String(held.length)} held, ${String(tracker.nextTrackId - 1)} IDs issued`,
  );
  hud.set(
    'gravity',
    trackerHeightPx > 0
      ? `${tracker.gravityPxPerS2.toFixed(0)} px/s² (${(tracker.gravityPxPerS2 / trackerHeightPx).toFixed(2)} H/s², ${String(tracker.gravityFitCount)} fits)`
      : '–',
  );
  hud.set('last peak (screen side)', lastResultText);
  hud.set(
    'peaks',
    `${String(peakCounts.hit)} hit, ${String(peakCounts.miss)} miss, ${String(peakCounts.low)} low pass, ${String(peakCounts.off)} not scored`,
  );
  hud.set(
    'peak lag (detect + frame)',
    Number.isNaN(peakLatencyMs.value) ? '–' : `${peakLatencyMs.value.toFixed(0)} ms`,
  );
  hud.set('tracker', Number.isNaN(trackerMs.value) ? '–' : `${trackerMs.value.toFixed(2)} ms`);
  hud.set(
    'color search',
    Number.isNaN(roiHitRate.value)
      ? '–'
      : `${(100 * roiHitRate.value).toFixed(0)}% found, ${roiWorkerMs.value.toFixed(1)} ms (worker)`,
  );
  hud.set(
    'ring error',
    Number.isNaN(ringError.meanPx)
      ? '–'
      : `${ringError.meanPx.toFixed(0)} px, ${(100 * ringError.farFraction).toFixed(0)}% over 0.05 H`,
  );
  showDetectionHud();
}

/** The detector's lines, and a warning below them while it is too slow to track with. */
function showDetectionHud(): void {
  for (const [label, value] of detection.hudLines()) hud.set(label, value);
  const warning = detection.slowWarning();
  if (warning === null) hud.delete('warning');
  else hud.set('warning', warning);
}

function listenToVideo(video: HTMLVideoElement): void {
  videoListeners = new AbortController();
  const opts = { signal: videoListeners.signal };
  video.addEventListener(
    'pause',
    () => {
      hud.set('capture', 'paused');
    },
    opts,
  );
  video.addEventListener(
    'play',
    () => {
      frameStats.restartCaptureWindow();
    },
    opts,
  );
  // The time label must follow seeks while paused, even if no frame callback fires.
  // No frame callback fires if a paused seek lands on the frame already shown, so refresh here.
  video.addEventListener(
    'seeked',
    () => {
      controls.updateTime(video.currentTime);
      // Only once the first frame has filled the HUD, so the line order stays stable.
      if (hud.has('seeks/jumps')) hud.set('seeks/jumps', String(scheduler.discontinuityCount));
    },
    opts,
  );
}

function showMessage(text: string, isError: boolean): void {
  stageMessageText.textContent = text;
  stageMessage.classList.toggle('error', isError);
  stageMessage.hidden = false;
  canvas.hidden = true;
}

/** Stops the pipeline and the current source, and clears the stats and HUD. */
function deactivate(): void {
  transport.hidden = true;
  scheduler.stop();
  videoCanvas.detach();
  controls.detach();
  videoListeners?.abort();
  videoListeners = null;
  activeSource?.stop();
  activeSource = null;
  frameStats.reset();
  frameCpuMs.reset();
  trackerMs.reset();
  roiHitRate.reset();
  roiWorkerMs.reset();
  roiClient.cancel();
  ringError.reset();
  peakDetector.reset();
  feedback.clear();
  practiceMarks.clear(); // another source has its own media-time base
  stopCountdown();
  cancelDrill();
  practiceStatus.textContent = '';
  peakLatencyMs.reset();
  lastResultText = '–';
  resetPeakCounts();
  resetStats();
  detection.clearResults();
  tracker.reset();
  tracker.resetGravity(); // another source, another camera setup
  hud.clear();
}

/** Makes `source` the shown source once `start` resolves; any older start is superseded. */
async function activate(source: FrameSource, start: () => Promise<VideoInfo>): Promise<void> {
  deactivate();
  activeSource = source;
  sourceSelect.value = source.kind;
  showMessage(source.kind === 'camera' ? 'Starting camera…' : 'Loading…', false);
  try {
    const info = await start();
    if (activeSource !== source) return; // switched away while starting
    lastSourceKind = source.kind;
    persistSoon();
    if (source.kind === 'file') controls.attach(source.video); // a camera can't seek or pause
    videoCanvas.attach(source.video);
    listenToVideo(source.video);
    scheduler.start(source.video);
    // A paused clip presents no new frame, so fill the HUD now rather than on the next play.
    if (source.video.paused) updateHud(source.video.currentTime, null);
    stageMessage.hidden = true;
    transport.hidden = source.kind !== 'file'; // a camera has nothing to play or seek
    canvas.hidden = false;
    canvas.title = `${info.name} — ${String(info.widthPx)}×${String(info.heightPx)}`;
  } catch (err) {
    if (err instanceof LoadSupersededError) return; // a newer start owns the UI now
    if (activeSource !== source) return;
    activeSource = null;
    showSourceError(err instanceof Error ? err.message : String(err));
  }
}

function openClip(load: () => Promise<VideoInfo>): Promise<void> {
  return activate(fileSource, async () => {
    loadedClip = null; // the element's previous clip is being replaced
    trackLog.clear();
    const info = await load();
    loadedClip = info;
    return info;
  });
}

cameraSource.onEnded = () => {
  if (activeSource !== cameraSource) return;
  deactivate();
  showSourceError('The camera stopped (unplugged, or permission revoked). Choose Camera to retry.');
};

/**
 * Shows an error with no source active. The select shows the blank option, so choosing
 * Camera (retry) or Clip (resume the last clip) is a real change and fires `change`.
 */
function showSourceError(text: string): void {
  lastSourceKind = null; // do not retry a source that just failed on every reload
  persistSoon();
  sourceSelect.value = '';
  showMessage(text, true);
}

sourceSelect.addEventListener('change', () => {
  if (sourceSelect.value === 'camera') {
    trackLog.clear(); // the log would otherwise still hold the clip's records
    void activate(cameraSource, () => cameraSource.start());
  } else if (loadedClip !== null) {
    const clip = loadedClip;
    void activate(fileSource, () => Promise.resolve(clip));
  } else {
    deactivate();
    showMessage(idleMessage, false);
  }
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file !== undefined) void openClip(() => fileSource.loadFile(file));
  fileInput.value = '';
});

// Stop a file dropped anywhere else (e.g. the settings drawer) from navigating the tab to it.
for (const type of ['dragover', 'drop'] as const) {
  document.addEventListener(type, (e) => {
    e.preventDefault();
  });
}
stage.addEventListener('dragover', () => {
  stage.classList.add('drag-over');
});
stage.addEventListener('dragleave', (e) => {
  // dragleave also fires when moving onto a child element; only clear when leaving the stage.
  if (!(e.relatedTarget instanceof Node && stage.contains(e.relatedTarget))) {
    stage.classList.remove('drag-over');
  }
});
stage.addEventListener('drop', (e) => {
  stage.classList.remove('drag-over');
  const file = e.dataTransfer?.files[0];
  if (file !== undefined) void openClip(() => fileSource.loadFile(file));
});

// Dev only: ?clip=/fixtures-private/name.mp4 loads a clip served by the Vite dev server (same origin).
if (import.meta.env.DEV) {
  const clipUrl = new URLSearchParams(location.search).get('clip');
  if (clipUrl !== null) {
    const url = new URL(clipUrl, location.origin);
    if (url.origin === location.origin) void openClip(() => fileSource.loadUrl(url.href));
    else showMessage('?clip= must be a same-origin path (no external URLs).', true);
  }
}

// A reload goes back to the camera if that was the source (a clip cannot be reopened by itself).
// ?clip= in dev wins.
if (
  saved.source === 'camera' &&
  !(import.meta.env.DEV && new URLSearchParams(location.search).has('clip'))
) {
  trackLog.clear();
  void activate(cameraSource, () => cameraSource.start());
}

// A first run (no saved setup, so no box for the targets to hang on) starts in practice mode: the
// next step is to throw a few and click Suggest targets.
if (saved.box === null) {
  practiceToggle.checked = true;
  practiceToggle.dispatchEvent(new Event('change'));
}

registerOfflineSupport(() => {
  toast.show('Ready to work offline');
});
