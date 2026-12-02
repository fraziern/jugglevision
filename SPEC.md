# Juggle Targets — Product & Technical Spec

A browser web app that watches a person juggling LED balls through a camera, tracks every ball in real time, and lets the juggler set two symmetrical virtual **targets** at the top of the pattern and try to hit them with each throw's peak.

## 1. Decisions locked in

| # | Decision | Rationale |
|---|----------|-----------|
| D1 | **Must work with normal room lighting on** (dim room is a bonus, not a requirement) | Real-world practice happens with lights on |
| D2 | **ML-based detection**, no special hardware (no Kinect) | Keeps it a true zero-install web app |
| D3 | **Hybrid tracking**: periodic ML detection + per-frame cheap tracker (LED color + gravity-model motion prediction) | ML robustness with high frame rate; parabolic flight is highly predictable |
| D4 | **Pose-based auto target placement is a later feature** (MediaPipe Pose) | Nice-to-have; manual placement first |
| D5 | **Open source under AGPL-3.0; detector is Ultralytics YOLO** | Project is public, so AGPL obligations are met; Ultralytics gives the best training + ONNX export tooling |
| D6 | **Baseline machine: the dev Windows PC with a discrete GPU.** WebGPU is the primary inference path; WASM is a fallback that only needs to work, not hit 50 fps | Benchmark on the hardware actually used for practice |
| D7 | **3 balls at MVP**; 4–5 later. Tracker code stays N-generic, but tests and acceptance cover only 3 | Keeps M2/M3 scope tight |
| D8 | **LED mode: each ball a distinct fixed color** for MVP. Same-color and color-cycling/flashing modes come later | Color gives ball identity cheaply; the balls are configurable, so this is a practice setting, not a limitation |
| D9 | **Hit = peak inside the target circle, plus a graded 0–100 score** (see §4) | Binary hit for streaks, score for finer feedback |
| D10 | **Front-facing camera only** (roughly perpendicular to the throwing plane) | Symmetrical L/R targets only make sense in this view |
| D11 | **Practice stats + timed drills** in M5; a full game layer later, designed when we get there and built on existing capabilities | Ship the useful core first |
| D12 | **Recorded footage stays private**: clips and their ground-truth logs live in gitignored `fixtures-private/`. Public unit tests use synthetic trajectories. Fine-tuned weights are published (AGPL), the footage they were trained on is not | Privacy, while still meeting AGPL obligations |

## 2. Defaults chosen

- **Platform:** desktop Chrome or Edge with a webcam first; phone browsers as a stretch goal.
- **Balls:** 3-ball cascade first; support up to 5 later (D7).
- **Camera:** fixed (tripod/desk), facing the juggler, whole pattern in frame (D10).
- **Display:** mirrored "selfie" view by default (toggle).

## 3. Core user flow

1. Open app → grant camera → live mirrored preview.
2. **Calibrate:** stand in position; drag a rectangle to set the **pattern box** (later: auto from pose).
3. **Targets:** two circles appear at the top corners of the pattern box, mirrored around the box's vertical center line. Dragging one moves both symmetrically; a slider sets radius (difficulty).
4. **Juggle:** each ball's throw peak is evaluated against the targets. Hit → flash + sound + score; miss → subtle marker where the peak actually landed.
5. **Session stats:** hits, accuracy %, mean score, current/best streak, left vs right accuracy, peak-height consistency.

## 4. Hit definition

- A **peak** is the apex of a ball's flight: where predicted vertical velocity crosses zero, interpolated between frames using the tracker's fitted parabola (sub-frame precision; don't rely on the raw frame).
- A **hit** = peak position falls inside a target circle.
- Each peak is attributed to the **left or right** target by which side of the center line it's on.
- A peak outside both targets counts as a miss for the target on its side.
- Only peaks above a configurable minimum height (default: bottom of target − 1 radius) count, so low passes/carries are ignored.
- **Score** (D9): `score = round(100 × (1 − dPx / radiusPx))` for a hit, where `dPx` is the distance from the peak to the target center; a miss scores 0. *(Default chosen: linear falloff. Revisit if it feels wrong in practice.)* Each peak also records its signed offset `(dxPx, dyPx)` from the target center for consistency stats.

## 5. Tracking architecture

```
camera frame ──► Frame scheduler (requestVideoFrameCallback)
                    │
       every N frames / on track loss
                    ▼
              ML detector (worker) ──► detections
                    │
every frame         ▼
   ─────────► Tracker: per-ball Kalman filter, gravity motion model
              + color/brightness blob refinement in a small ROI
                    │
                    ▼
              Track manager (assoc., birth/death, ID stability)
                    │
                    ▼
              Peak detector ─► Hit evaluator ─► UI / audio / stats
```

### 5.1 Detector
- Small object detector with one class per ball color (red, green, blue, unknown; *decided 2026-12-01*, see 4.3) exported to **ONNX**, run with **ONNX Runtime Web** (WebGPU backend, WASM fallback) inside a **Web Worker**.
- Model: **Ultralytics YOLO nano** (benchmark YOLO26n vs YOLO11n; pick the faster one at acceptable recall). Export with `yolo export format=onnx`.
- Start from the COCO-pretrained weights (has a "sports ball" class) to benchmark; **fine-tune on own footage** of LED balls (lit and unlit, lights on/off, motion blur at peak) with the ball colors as classes (lit balls by color; unlit or other colors as `unknown`).
- License: Ultralytics code and all trained weights are AGPL-3.0, so the whole project is AGPL-3.0 and its source (including fine-tuned weights) must stay publicly available.
- Input resolution: benchmark 320 vs 416px (the dGPU baseline makes 416 realistic); run every N frames (start N=3, adaptive to measured inference time) and immediately when a track is lost.

### 5.2 Per-frame tracker
- State per ball: position, velocity; motion model = constant gravity in screen space (estimate g in px/s² during calibration from observed parabolas).
- Each frame: predict → search a small ROI around the prediction for the ball using HSV color/brightness thresholding of that ball's learned LED color → update.
- Association: Hungarian matching on predicted position + color similarity (distinct colors per D8 make color a strong ID cue).
- Track lifecycle: born from detector hits, killed after M frames unmatched; caught/held balls (in hand) are allowed to go "dormant" rather than die.

### 5.3 Performance budget
- Target ≥ 50 fps processing on the baseline PC (D6); never block the main thread on inference.
- Measure and display: capture fps, tracker ms/frame, detector ms/inference, detector backend, detector cadence.

## 6. Milestones & steps

Each step is small, self-contained, and ends with a **Done when** check that can be verified before moving on. Work in order; don't start a step until the previous one passes.

### M0 — Skeleton

*Status: done 2026-11-30 (steps 0.1–0.5 verified in Chrome; fixtures A1–E1 recorded and checked, F1 pending for M4).*

- **0.1 Scaffold.** `git init`, Vite + TypeScript (strict), ESLint + Prettier, Vitest, `LICENSE` (AGPL-3.0), `.gitignore` (incl. `fixtures-private/`, `node_modules/`, `dist/`). npm scripts: `dev`, `build`, `test`, `lint`.
  *Done when:* `npm run build`, `npm run test` (one trivial test) and `npm run lint` all pass; the dev server shows a blank page with a title.
- **0.2 Video-file source.** File picker loads a local clip into a hidden `<video>`; a canvas draws it at native resolution, scaled to fit. Play/pause, seek, playback-rate controls.
  *Done when:* any `.mp4`/`.webm` clip plays on the canvas and can be paused and scrubbed.
- **0.3 Frame scheduler + HUD.** A `requestVideoFrameCallback` loop emits `{ frameIndex, mediaTimeSec, width, height }` per presented frame. The HUD shows capture fps, clip fps, missed frames, decoder drops, seeks/jumps and frame cpu ms.
  *Done when:* the HUD fps matches the clip's frame rate (±1) and `mediaTimeSec` increases steadily (also checked while paused/seeking).
  *Decisions (2026-11-30):* a frame is a **discontinuity** (don't diff across it) from `seeking` until the first frame after `seeked`, or when media time goes backwards or jumps forward by > 0.5 s (`DiscontinuityDetector`). The HUD's *clip fps* is only measured at playback rate ≤ 1 (a 60 Hz display skips frames by design above that) and reads the display rate if the display is slower than the clip; *missed* counts frame callbacks the page never saw, *decoder drops* comes from `getVideoPlaybackQuality()`; *seeks/jumps* counts events (a seek = `seeking`…`seeked`, overlapping seeks merge, and every seek during one slider drag (pointer down→up) counts once, because Chrome finishes each seek of a local file before the next drag step; plus jumps no seek explains), not flagged frames; capture fps restarts its window on resume; *frame cpu* is the main-thread time of the per-frame work (EMA), excluding asynchronous GPU work.
  *Browser note (2026-11-30):* Firefox reaches only ~25 capture fps on the 1080p60 fixtures (missed frames climb, no decoder drops) while Chrome holds ~58. Firefox is not a target (§2: Chrome/Edge); revisit if it's wanted later.
- **0.4 Camera source + mirror.** A `FrameSource` interface with `VideoFileSource` and `CameraSource` implementations, plus a source switcher. A mirror toggle applies only to display. A debug marker is drawn at a fixed *unmirrored* coordinate.
  *Done when:* the live camera works; with mirror on/off the debug marker stays on the same physical spot in the image.
  *Update (2026-12-01):* the debug marker was removed once mirroring was verified; `mirror.test.ts` still checks that mirroring is a display-only transform.
  *Decisions (2026-11-30):* the camera asks for the front camera at 1280×720 and 60 fps as *ideal* constraints, so the browser falls back to whatever the camera can do. Mirror is one toggle for both sources, on by default (§3). It is applied as a canvas transform when drawing; overlays draw in unmirrored video pixels through the same transform. The debug marker sits at 25 % / 30 % of the frame (off-center, so mirroring visibly moves it on screen). Switching back from the camera to Clip resumes the last loaded clip. Playback controls are disabled for the camera.
- **0.5 Record fixtures.** Record clips into `fixtures-private/` following [docs/recording-fixtures.md](docs/recording-fixtures.md) (camera settings, framing, shot list, naming, clip log). *Done when:* shots A1–A3 (lights on), B1 (dim), C1 (stops/drops) and D1 (throws leaving the frame) are recorded, play in the app via 0.2 at their native fps (~60), and are listed in `fixtures-private/README.md`. E1/F1 are only needed for M4.

### M1 — Detection

- **1.1 Model export.** `training/export.py` exports COCO-pretrained YOLO11n and YOLO26n to ONNX at 320 and 416. Document output tensor shapes in `training/README.md`. Weights go in `public/models/` (or are fetched by a script; decide based on size).
  *Done when:* the four `.onnx` files exist and pass a Python `onnxruntime` smoke run on one image.
  *Decisions (2026-11-30):* the `.onnx` files (~10 MB each) are **not committed**; `export.py` regenerates them into `public/models/` (gitignored). Revisit when choosing what a deployed build ships (1.4). YOLO26 is exported end-to-end (NMS-free, `[1, 300, 6]`); YOLO11 is raw (`[1, 84, N]`, needs NMS in 1.2). Opset 17, fp32, static 1×3×S×S. Shapes and layouts are in `training/README.md`.
- **1.2 Pre/post-processing (pure).** Letterbox resize, output decode, class filter ("sports ball" for COCO, the ball colors later), confidence threshold, NMS, then map boxes back to video pixel coords. All pure functions.
  *Done when:* Vitest covers letterbox round-trip, decode of a hand-built tensor, and NMS on overlapping boxes.
  *Decisions (2026-11-30):* modules in `src/detect/` (`letterbox`, `decode`, `nms`, `postprocess`). Defaults follow Ultralytics' predict: score ≥ 0.25, NMS IoU 0.7 (per class), ≤ 300 detections; class filter set per use (COCO `sports ball` = 32). The output layout (raw vs end-to-end) is picked from the tensor dims. Boxes come out in unmirrored video pixels, clamped to the frame. `rgbaToChw` turns the worker's letterboxed RGBA into the model input.
- **1.3 Detector worker.** A `Detector` interface; ORT Web runs in a Web Worker with WebGPU and falls back to WASM; frames are transferred as `ImageBitmap`. Boxes are drawn on the overlay. The HUD shows backend + detector ms.
  *Done when:* boxes appear on the balls in a fixture clip, and forcing WASM still works.
  *Decisions (2026-11-30):* `onnxruntime-web/webgpu` (MIT); its asyncify `.wasm` runs both the WebGPU and WASM EPs and is self-hosted via a Vite `?url` import (no CDN). WebGPU falls back to WASM if `navigator.gpu` is missing or session creation fails (HUD shows "(fallback)"). WASM runs single-threaded unless the page is cross-origin isolated, so no COOP/COEP headers are required. The main thread resizes each frame to the letterbox size with `createImageBitmap` and transfers it; the worker pads, converts and runs the model. One detection in flight at a time; results are dropped across seeks and source/model switches. Default model `yolo26n-320`, class filter sports ball (32); Detector/Backend menus in the toolbar. HUD: `detector`, `detect ms` (model / round trip), `balls`.
  *Verified (2026-11-30):* with *Classes: All (debug)* the in-browser pipeline draws boxes on the person (and other objects) on WebGPU and WASM. Done; ball detection itself moves to M4.
  *Finding (2026-11-30):* the COCO-pretrained models do not detect the lit LED balls as `sports ball`. On fixture A1 the best ball score over sampled frames is ≤ 0.08 at 320/416 (the threshold is 0.25), while `person` scores 0.8–0.9. Crops around the pattern only reach 0.2–0.44 sporadically. The pipeline is checked with a *Classes: All (debug)* option that draws every class (non-balls in amber). Ball detection needs fine-tuning or a color-based detector; see the plan decision after 1.3.
- **1.4 Benchmark mode.** A dev page runs every model × resolution × backend over one clip and reports mean/p95 ms and detections per frame. Record the baseline GPU model and the results in SPEC.md.

  *Done (2026-12-01):* `benchmark.html` (dev only; `src/benchmark/`). Baseline PC: **NVIDIA GeForce RTX 3070 Laptop GPU** (8 GB, WebGPU adapter `nvidia ampere`) via `npm run open:gpu`; WASM on the same laptop's CPU. Clip `20261201_G3_lights-on_01.mp4`, 100 frames sampled after the first 5 s, 5 warm-up frames, one detection in flight:

  | Model | Backend | Init ms | Model ms (mean / p95) | Round trip ms (mean / p95) | Detections/s | Balls/frame |
  | --- | --- | --- | --- | --- | --- | --- |
  | yolo26n-320 | webgpu | 742 | 24.8 / 29.2 | 27.7 / 32.0 | 36 | 0.00 |
  | yolo26n-416 | webgpu | 841 | 24.7 / 28.6 | 28.1 / 32.2 | 35 | 0.03 |
  | yolo11n-320 | webgpu | 751 | 14.1 / 16.7 | 17.7 / 21.0 | 56 | 0.05 |
  | yolo11n-416 | webgpu | 830 | 16.6 / 21.1 | 21.3 / 26.6 | 46 | 0.13 |
  | ball-416 | webgpu | 796 | 22.8 / 26.5 | 26.6 / 30.7 | 37 | 2.79 |
  | ball-320 | webgpu | 874 | 23.8 / 28.3 | 27.0 / 31.9 | 36 | 2.88 |
  | yolo26n-320 | wasm | 559 | 86.9 / 99.5 | 91.7 / 105.5 | 10 | 0.00 |
  | yolo26n-416 | wasm | 499 | 134.3 / 144.9 | 140.0 / 154.2 | 7 | 0.03 |
  | yolo11n-320 | wasm | 364 | 89.8 / 93.3 | 94.2 / 99.0 | 10 | 0.05 |
  | yolo11n-416 | wasm | 344 | 149.7 / 155.5 | 155.2 / 161.5 | 6 | 0.13 |
  | ball-416 | wasm | 370 | 126.4 / 129.6 | 131.1 / 134.8 | 7 | 2.79 |
  | ball-320 | wasm | 384 | 75.8 / 78.0 | 79.8 / 83.1 | 12 | 2.88 |

  `ball-320` is `runs/ball-color-h1-g4-320` (same dataset as `ball-416`, `train.py --imgsz 320`). Accuracy at each model's own input (`evaluate.py`, recall / precision): A2 0.907 / 0.990 (416) vs 0.917 / 0.990 (320); G1 farther 1.000 / 1.000 vs 1.000 / 0.991; G1 closer 0.972 / 0.933 vs 0.944 / 0.958; G2 1.000 / 1.000 both; G3 1.000 / 0.939 vs 1.000 / 0.969; color 1.000 vs 0.970–1.000.

  Findings: (1) On WebGPU the input size barely matters for YOLO26 (~23–25 ms at 320 and 416): the time is per-run overhead, not pixels, so 320 buys no speed there. YOLO11n is faster (14–17 ms model), so its architecture, not the input size, is the lever if WebGPU needs more than ~37 detections/s. (2) On WASM, 320 is ~1.7× faster than 416 (12 vs 7 detections/s). (3) No model reaches 60 detections/s, so 1.5's cadence control is needed either way.

  *Decided 2026-12-01:* **`ball-416` is the default model on WebGPU; on WASM (chosen or fallen back to) the app runs `ball-320` instead** (`wasmModelId`, `modelForBackend` in `src/detect/models.ts`; the HUD shows `ball-320 (for ball-416)`). The dev server starts on it (`defaultModelId`: the first private model offered); a build, which has no ball model until 4.4 publishes the weights, starts on `yolo26n-320`. A ball model trained from YOLO11n (faster on WebGPU) is deferred until after 1.5, to see whether ~37 detections/s plus cadence control and M2's prediction is enough.
  *Done when:* the results table is in SPEC.md and a default model/resolution is chosen (decision recorded).
- **1.5 Cadence control.** Detect every N frames with N adaptive to inference ms; at most one inference in flight; stale results are tagged with their frame's `mediaTimeSec`; a `requestDetection()` hook is available for track loss. The HUD shows cadence.

  *Built (2026-12-01):* `src/detect/cadence.ts` (pure, tested): N = ceil(round trip / frame interval), 1 until both are measured, at most 8; a due frame that finds a detection running stays due; `request()` forces the next frame, and so does a discontinuity (seek or loop dropped the boxes). Frame intervals are wall-clock gaps between presented frames, like the round trips, so the cadence is right at any clip speed (0.1×–2×) and for a camera whose media times are unreliable; it only schedules work. `DetectionController.onFrame` applies it while playing (a paused frame, i.e. a seek, is always detected), `requestDetection()` is the track-loss hook for M2, `latestMediaTimeSec` is the frame the latest result belongs to, and the HUD's `cadence` line shows `every 2 frames (30/s)`. *Checked 2026-12-01 on the baseline PC (RTX 3070 Laptop, `ball-416`, WebGPU), clip and live Insta360 Link camera:* capture 60 fps, detect 22 / 27 ms, cadence every 2 frames (~30 detections/s).
  *Done when:* capture fps stays ≥ 50 on the baseline PC with detection running, and cadence adapts if inference is artificially slowed.

### M2 — Tracking

- **2.1 Synthetic trajectories (pure).** A test utility generating N-ball cascade trajectories (configurable g, fps, noise, dropped detections, ball colors) with exact ground-truth peaks. Lets public tests run without private footage (D12).
  *Done when:* unit tests confirm generated peaks match the analytic apex.

  *Done (2026-12-01):* `test/synth/cascade.ts`. `generateCascade({ balls, gPxPerS2, fps, durationSec, beatSec, dwellBeats, handSeparationPx, colors, … })` returns the sampled frames (each ball's position and whether it is in flight), the exact peaks (apex time, x, y = hand height − g·flight²/8) and `stateAt(id, t)`; `observe(frames, { noiseSigmaPx, dropProb, everyFrames, detectHeld, seed })` turns them into per-frame detector output (`Detection[]`, color = class id) with seeded noise, drops and cadence. Odd ball counts only (a cascade); a held ball sits exactly at its hand's point, two balls share a hand before the first throw, and throws must stay in the frame (5 balls barely fit the defaults). Tests check the sampled apex of every throw against the analytic one at 1000 fps, landing and continuity, hand alternation and the observer's noise, drop rate and determinism.
- **2.2 Gravity Kalman filter (pure).** State `[x, y, vx, vy]` with constant-gravity control input; predict/update with variable `dtSec`.
  *Done when:* on noisy synthetic data, position RMSE is below the measurement noise, and the predicted position 3 frames ahead is within 1 ball radius.

  *Done (2026-12-01):* `src/track/gravityKalman.ts` (per-axis 2×2 covariance, gravity as control input on y, `predictAt` for look-ahead). On a 60 s synthetic cascade (60 fps, 2 px noise) the position RMSE is 0.91 px (raw 2.0) and the worst 3-frame-ahead error is 9.0 px against a 10 px radius (seed-dependent margin). Both measured on in-flight frames after the first 5 of each flight; throws and catches restart the filter.
- **2.3 Track manager, detector-only.** Birth from detections, Hungarian association on predicted position, dormant state for held balls, death after M missed frames. Overlay shows track IDs + trails.
  *Done when:* the synthetic 3-ball cascade with 30% dropped detections keeps 3 stable IDs; IDs look stable on a fixture clip.

  *Done (2026-12-01):* checked in the browser on G3 (IDs stay put for the most part; the first run issued 200+ IDs, now about 7 by 12 s). Known limit: between detector rounds the ring can sit 100+ px behind a fast ball (13% of solid track-frames on G3 farther than 0.05 frame heights), which step 2.5 removes.

  *Fixture replay (2026-12-01):* the first browser check on G3 issued 200+ IDs in 12 s. Offline replay (`training/dump_detections.py` dumps per-frame detections to `fixtures-private/runs/dets-<clip>.json`; `npx vite-node tools/replayTracks.ts -- <dets.json> [everyFrames] [latencyFrames]` runs the tracker on them) found three causes: pixel gates and gravity tuned for 1280×720 synthetic data (the fixture clips are 1080p, balls move ~50 px/frame, g ≈ 10 frame heights/s², so `trackerOptionsForFrame(heightPx)` scales them); duplicate boxes on one ball (two classes) and weak false boxes starting tracks (now: a second box next to a matched or already-born one is ignored, births need score ≥ 0.7, tentative tracks have no ID until 3 matched rounds); and the second-chance reach not growing with track speed. IDs issued with the detector every 3rd frame, 1 frame late: G3 10 (was 1400), G1 6, A2 4 over 31–45 s clips.

  *Ring-off-the-ball check (2026-12-01):* in the browser, solid rings sometimes sit 100+ px from a ball. `tools/trackError.ts` measures it offline (share of solid track-frames farther than 0.05 / 0.1 frame heights from every ball detected on that frame, with the detector every 2nd frame, 1 frame late). Late detections are now applied at their own frame (filter snapshots, then re-predict to now) instead of by an approximation, and a restarted filter guesses its velocity from the last two detections; on G3 the far share went 25.6% → 13.3% (0.05 H) and 8.9% → 5.3% (0.1 H); G1 13.8% → 8.4%, A2 5.2% → 3.1%. The rest is the prediction between detector rounds (a ball moves ~50 px per frame), which only step 2.5 (per-frame color refinement) removes.

  *Built (2026-12-01):* `src/track/trackManager.ts` + `hungarian.ts`; overlay `src/ui/trackOverlay.ts` (colored trail, ring and `#id` per track; dormant tracks are dimmed and labeled "held"); HUD line `tracks`. Synthetic: 3 stable IDs for a 3-ball cascade with 30% drops and 2 px noise over 30 s (5 seeds); with every detection 3 frames late no track is lost or re-born. Design notes: a ball at rest in a hand turns the gravity model off ("held": detections within 5 px for 0.15 s); a matched detection more than 12 px off the prediction restarts the filter (throw/catch) after the first 3 rounds; a track that misses while slow goes dormant and wakes on a detection within a gate that grows with the time unseen; leftover detections near a lost track's last position are re-attached before a new track is born. *Known limits:* a ball at the apex that misses one detection round while slow (< 150 px/s) goes dormant (frozen) until a detection wakes it through the wide dormant gate, and a leftover detection within 80 px of a lost track's last position is re-attached to it even if it is another ball; both were weighed against ID stability on the synthetic cascade and kept. Detector-only at a 3-frame cadence still loses and re-births tracks (ID churn); per-frame ROI updates (2.5) and color (2.6) are expected to fix that, and two balls crossing at the same point can swap IDs until 2.6. *Pending:* the "IDs look stable on a fixture clip" check.
- **2.4 Color learning.** Each track learns its LED's HSV signature from pixels inside its detection boxes; the overlay shows a color swatch per track.
  *Done when:* the swatches match the three ball colors on a lights-on clip within a few seconds.

  *Built (2026-12-01):* `src/track/color.ts` (`sampleBoxColor`: HSV of the bright, saturated pixels of a box, ignoring the white core and background; `ColorLearner`: running circular-mean average per track). The detector worker samples every detection box from the letterboxed pixels it already has (no extra copy, off the main thread) and returns `Detection.color`; `TrackManager` feeds each matched box to its track; the overlay draws a swatch beside each confirmed ring. Offline on G3 (`training/dump_detections.py` now also dumps colors; `tools/replayColors.ts`): hues settle within ~5 s and match the detector's color names: red ≈ 350°, green ≈ 172°, blue ≈ 200° (green and blue are only ~25° apart, so step 2.6 should use a tight hue tolerance). *Done (2026-12-01):* swatches checked in the browser on G3: red, green and blue match the balls.
- **2.5 ROI color refinement.** On non-detector frames, threshold the track's color in a small ROI around the prediction, take the blob centroid as the measurement, and update. The HUD shows tracker ms.
  *Done when:* every flight frame gets a track update (no gaps between detections); tracker ms < 3 ms for 3 balls.
  *Built (2026-12-01):* `src/track/roiBlob.ts` (`findBlob`: pixels of the track's hue plus the white-hot core; a mean shift that starts at the prediction and widens until something matches, so the nearest ball wins), `src/track/roiSearch.ts` (`searchRegions`: read each requested region, find its ball; pure behind a `RoiSource`), `src/capture/roiWorker.ts` + `roiClient.ts` (the search runs in its own worker: the main thread sends `createImageBitmap(video)` of the frame, one job in flight, and gets the answer back about a frame later), and in `TrackManager` `roiRequests()` / `applyBlob(id, x, y, tSec)`. A blob is a Kalman measurement (sigma 3 px at 720p) applied as of its own frame: each history entry keeps the filter state before its frame's measurements plus the list of them, and every late detection or blob replays from there, so neither undoes the other. A blob farther than the reset radius from the prediction restarts the filter (throw/catch) without waiting for the detector; the restart re-seeds the history. A blob counts as "seen" for coasting only; the detector rounds still decide when a track dies. Process noise went from 100 to 400 px/s² (720 px frame) because the filter now has a measurement every frame. HUD: `tracker` (main-thread ms per frame), `color search` (share found, worker ms) and `ring error` (below).
  *Where the pixels are read (measured 2026-12-01 in Chrome on the baseline PC, G3, 3 regions of 180×180, `tools/bench/`, `tools/chromeRun.ts`):* the first version read the regions on the main thread with `drawImage(video)` + `getImageData` and cost 23 ms per frame (HUD `tracker` 25 ms, capture fell to 37 fps and the boxes lagged). Every synchronous variant is slow because the cost is pulling the video frame to the CPU, not the data size: a GPU canvas atlas 22 ms, the full frame once into a CPU canvas 12.5 ms, a quarter-size frame 10.4 ms; WebCodecs `VideoFrame.copyTo` blocks 0 ms but completes in 26 ms. In a worker, `createImageBitmap` on the main thread (0.3 ms) + full-frame `drawImage` and three `getImageData` in the worker takes 8 ms (51 jobs/s); that is what ships. In the app (headless Chrome, GPU on): capture 60 fps, `tracker` 0.20 ms, color search 100% found at 10–12 ms per job in the worker, on G3, A2 and G1.
  *Finding on real pixels:* on G3 the balls are ~90 px wide and almost saturated white, with the color only as a fringe, often on one side, so the centroid of the colored pixels alone lands up to 15 px off the center. Counting the white-hot core as part of the ball fixes it: against the detector's box centers (`training/dump_roi_crops.py`, `tools/checkBlob.ts`, 1824 crops) the median difference is 1.7 px, p90 4.2 px, with the search starting 0–24 px off; 4.6% of crops find no ball (too little color). Hue tolerance ±20° (green and blue are only ~28° apart); ±12° loses 6% and ±30° gains little. Blob jitter from frame to frame (second difference of consecutive blobs of a track): median 3.3 px, p90 17 px, p99 35 px.
  *Ring error (the number to watch):* the HUD `ring error` compares the ring drawn for each frame with the detector's ball centers for that frame when they arrive (`src/track/liveError.ts`); it is what the viewer saw, before later measurements corrected it. G3, 30 s (percentiles of every comparison): color search off: mean 32 px, median 21, p90 77, 21% farther than 0.05 H (54 px). On: mean 24 px, median 17, p90 51, 9% farther. The remaining error is not delay (it is nearly flat in speed, ~10 px even at 5–15 px/frame) but measurement noise and real accelerations. Tried and dropped, all within noise or worse: waiting for a second blob to confirm a far one before restarting (median 21, p90 77: most far blobs are real throws and catches), Huber down-weighting of far blobs, blocking detector restarts after a recent blob, process noise from 150 to 3000 px/s² (best around 600). The detection boxes on the overlay always show the frame the detector saw, ~35 ms ago, so they trail a moving ball by design.
  *Straight vertical lines through the frame (found 2026-12-02 from a screenshot):* a restart guessed its velocity from the previous measurement and the new one, however far apart. When the two were different balls (a blob or detection jumped to another ball 300 px away within a frame or two) that made up 7,000–30,000 px/s, and the ring flew off the frame, with the color search following it and restarting again. `tools/longSegments.ts` lists trail steps over a fraction of the frame height; in the browser on G3 there were a dozen or more per playthrough, now 1 (a plausible 5,300 px/s). Fix: `maxFlightSpeedPxPerS` (4300 px/s at 720 px, i.e. about 6 frame heights per second; a throw from the bottom to the top of the frame under this gravity is ~4.5): a restart does not guess a velocity beyond it, and a track filtered beyond 1.5× it forgets its velocity (it is not dropped: dropping it cost ID churn, 9 IDs against 6 in 41 s).
  *Still there after that (user, 2026-12-02, different places on each replay):* the velocity clamp only ran after the filter had already moved. A restart without a velocity guess has a large velocity variance, so the next measurement (often a blob on another ball 200+ px away) pulled the velocity to 10,000–16,000 px/s in one update and the position jumped with it. Now `measureAt` refuses a measurement that leaves the filter beyond 1.5× the speed limit: a blob is ignored, a detection restarts the track at itself (the trail breaks if the jump is far). Whole-trail scan in headless Chrome on G3, three playthroughs: 0 trail steps over a quarter of the frame height (it was 1–6 per run).
  *Lines down to the floor (user screenshots, 2026-12-02):* a track that lost its ball (caught and hidden in a hand, or a ball that fell out of view) kept coasting for up to `maxCoastSec` (0.5 s) with gravity, and its trail drew that guess as a straight line down, up to 3,000 px below the frame in a G3 playthrough. Now: a track unseen for more than `coastTrailSec` (0.2 s) stops extending its trail (the next measured point starts a new piece), and one predicted below `maxYPx` (1.3 frame heights) while falling is dropped. G3 ID count unchanged (8).
  *Same-color things far away (user screenshots, A1 clip at 7 s):* a color search can find something of the ball's hue anywhere in its window (a red cord on the floor for an orange ball, shelf lights for a purple one) and a far blob restarted the track there. `blobReachSizes` (2.5 ball sizes plus 4 sigma of the position) now ignores a blob farther than that from the predicted path; it also no longer counts as the ball being seen. Measured on G3: of 1,487 blobs on frames the detector also saw, the median distance to the box center was 5 px, p90 22, and 71 (5%) were over 40 px off; the pixel count of the blob only separates the extremes (under 100 or over 6,500 pixels: 13–15% bad, elsewhere 2–6%), so it is not used. Not found yet: the cause of every short sideways jump the user still sees (blob restarts that a detector box later contradicts, about 16 of 97 checkable ones on A1). A direct way to find them would be the track log of step 2.8 on the user's own run.
  *From the user's own track logs (2026-12-02: A1 at 7.6 s and 16.8 s, G3 at 7.3 s):* every remaining line was the same event. A detection and the color-search blob of the same frame, 55–85 px apart, were of two different balls (one of them not detected in that round, or motion-blurred). The detection restarted the track on one ball, the blobs pulled it back to the other every frame, and the filtered velocity ran away to 7,000–9,000 px/s along a straight line until the next detection restarted it far away. Fixes: (1) color-aware association (SPEC 2.6, built early): a detection whose hue differs from the track's by more than 70° (25° free, a linear cost up to one gate in between; only saturated colors, tracks with 3+ samples) is not matched to it; (2) the speed limit applies at 1.0× `maxFlightSpeedPxPerS` (6,450 px/s at 1080 px, a ball dropped from 1.5 frame heights above the frame reaches 5,900), not 1.5×. A1 re-run in headless Chrome: track-frames over 6,500 px/s 7 → 0 (max 5,938). Seen in the logs and not addressed: about 27 filter restarts per second over 3 tracks (674 blob + 300 detection in 36 s), most from the 18 px `resetRadiusPx` against blob jitter; each loses the velocity estimate. Worth a look in 2.6/2.7 before 3.1.
  *Second round of user logs (2026-12-02, A1 at 9.6, 26.9 and 35.7 s; G3 at 20.5 and 26.5 s):* no track-frame over 6,500 px/s any more, but one A1 runaway sat just under the limit (6,100–6,400 px/s for four frames), while real tracks in the same logs have a 99th percentile of 3,600–4,400 px/s. `maxFlightSpeedPxPerS` is now 3,300 px/s at 720 px (4,950 at 1080), max filtered speed in an A1 headless run 4,946. Tried and dropped: a tighter detection gate (0.7 ball sizes) for tracks with a color-search position in the same frame; it did not reduce the runs of fast steps (20 → 18), raised detection restarts by a third (296 → 401) and made the ring error worse (19 → 22 px on G3). What remains in the logs are two balls of nearly the same hue near each other, with the detector reporting only one of them in a round; color alone cannot tell them apart.
  *Fewer filter restarts (2026-12-02), tried and not adopted:* the logs showed ~27 restarts/s over 3 tracks, each losing the velocity estimate. The options `blobResetRadiusPx` and `restartSigmas` (a restart also needs the jump to exceed that many sigmas of the filter's spread, `pathBroke`) exist, but the defaults stay at the old behavior (radius 12 px at 720p for both, `restartSigmas` 0 in `trackerOptionsForFrame`, 3 as the class default). The sweep (1080p, 4 settings, A1 and G3) cut restarts/s from 27 to 18 (A1) and 25 to 13 (G3) and G3 fast runs from 23 to 14, but A1 fast runs rose from 5–6 to 8–13, and the user saw worse A1 rings. Measured after the fact: A1 ring error 36–39 px (22–25% of frames over 0.05 H) with radii 30/45 and 4 sigmas, against 18–21 px (3–6%) before. A larger radius makes the ring slow to follow a real throw or catch, and most restarts are justified. Lesson: judge a tracker change by ring error as well as line counts. The re-attach pass for a lost track now also refuses a detection of another ball's color (this did not change ID counts). Measured on the logs: blob jitter grows with blob size (median 0.9 px under 400 px², 3.8 px over 1,500 px², about 8% of the diameter; p99 30–95 px from merged or second-ball blobs). A blob-size noise model was tried (noise = 8% of diameter, and/or a restart radius of 0.5 or 0.8 diameters, 2 runs each on A1 and G3) and dropped: restarts/s fell only 0–30%, ring error was the same or worse (G3 14–15 px baseline, 21–22 px at 0.8), and G3 steps over 250 px rose from 2–5 to 12–20. Between runs the same settings vary by 2x in the line counts, so only large effects can be read from a 40 s clip. Open: the remaining restarts are mostly justified (a throw or catch bends the path), and the remaining sideways jumps need the tracker to tell two nearby same-hue balls apart, which needs more than a threshold.
  *Why the live ring is further off than the trail (measured 2026-12-02, G3, 4 s windows; detector centers as reference):* the corrected trail point of a frame, after the measurements that came later, is within 3–4 px of the detector's center (median; p90 13–30 px) throughout the clip; the ring as drawn live is 13–25 px (p90 42–74), worst in the faster 16–32 s part. So the tracker knows where the balls are; the live gap is a one-frame-ahead prediction (the color search answers about a frame late) during catches and throws, where the ball's acceleration is not the model's. The scoring in M3 uses the corrected trajectory. A way to close it on screen, if it matters: show the video one frame late so the overlay lines up (costs ~17 ms of display delay; not done).
  *Done (2026-12-02):* checked in the browser on A1 and G3 by the user: the lines to the floor and the long straight lines are gone and the rings look good (headless: tracker ~0.25 ms for 3 balls, ~60 fps, ring error 16–21 px on A1, 14–15 px on G3). Known and accepted: a few short sideways jumps inside the pattern remain, mostly two same-hue balls close together with only one detected; to be revisited with the ID-stability metric (2.8) and the M4 color-class model.
- **2.6 Color-aware association.** Association cost = position distance + color distance.
  *Done when:* ID swaps on fixture clips drop versus 2.3 (counted with the tool from 2.8 or by eye on a marked segment).
  *Built (2026-12-02):* in `TrackManager.ingest`, a detection's cost is its distance plus a hue term (0 within 25° of the track's learned hue, rising to the gate at 70°, forbidden beyond; unsaturated colors such as a white ball cost nothing), and the re-attach pass for lost tracks refuses another ball's color. Tests in `trackManager.test.ts`. Not yet measured: the ID-swap count needs the 2.8 tool.
- **2.7 Gravity estimate.** Fit `gPxPerS2` from completed flight segments (robust median) and feed it back into the filter. The HUD shows the value.
  *Done when:* synthetic data recovers g within 2%, and on a fixture clip the estimate settles within ~5 s and stays steady.
  *Done (2026-12-02):* `src/track/gravityEstimate.ts` (`fitGravity`: least-squares parabola through measured heights, refused if there are fewer than 6 samples, under 0.2 s, g ≤ 0 or an RMS residual over 4 px at 720p; `GravityEstimator`: median of the last 40 fits, used from the 8th, a fit more than 3× off a settled value is thrown out) and in `TrackManager` (`learnGravity`, on in `trackerOptionsForFrame`): each track keeps the heights measured in the last 0.35 s (detections and blobs, not while held) and fits them every 0.1 s; a window that holds a throw or a catch is not one parabola and is refused by the fit. The median is fed to every filter (`setGravity`), new tracks start from it, and the HUD shows `gravity`. The first version fitted each flight between two filter restarts; that failed when the starting gravity was far off, because the wrong model restarts the filter every few frames (411 restarts in 20 s on the synthetic cascade) and no flight lasted 0.2 s. Windows do not depend on restarts. Synthetic 3-ball cascade, 30% dropped detections, 2 px noise: starting from 6000 or 1500 px/s² it recovers 2400 and 3000 within 2%, and restarts fall from 411 to 175. On the clips (headless): G3 settles at 11,400 px/s² (10.5 frame heights/s², steady within 1.5% from 7 s to 40 s), A1 at 4,600 px/s² (4.3 H/s²; a different camera setup, so the 10 H/s² starting guess was far off there). Ring error with learning on/off, G3, 2 runs each: 15–16 px against 17–18 px; A1 13–17 px against 16–21 px before. Not yet used: M3 peak interpolation should read `gravityPxPerS2`. Review fixes (same day): the estimate is reset by `resetGravity()` when the source changes (a new clip or the camera; not on a seek or a loop) and starts over with a new manager when the frame height changes; a fit more than 5× from the starting value is never believed, and 20 fits in a row thrown out for disagreeing with the median re-seed it (so a poisoned start cannot lock in); a filter restart more than `trailBreakPx` from the path (probably another ball) clears the fit window; the restart sample skips held tracks. Known and small: a gravity change applies at once, while history snapshots were taken under the old value, so a replay right after a change mixes the two.
- **2.8 Track log + ID-stability metric.** Dev-mode export of the per-frame track log as JSON; `npm run eval:tracks` computes the % of flight frames with a stable ID.
  *Started early (2026-12-02), to find the line artifacts of 2.5 on the user's own machine:* a "Save track log" button (any build, not only dev) downloads the log: per-frame tracks, detector results, color-search answers, and the tracker's decisions (`TrackManager` option `onEvent`: restart with its cause, blob ignored with its reason, birth, death), plus a note when the button was pressed and at every seek. Still to do for 2.8: the ID-stability metric and `npm run eval:tracks` reading these files.
  *Done when:* ≥ 95% on the lights-on fixture clips (the first M3 acceptance criterion).

### M3 — Targets & hits (MVP)

- **3.1 Peak detector (pure).** Detects the `vy` sign change on a track, solves for the apex time from the fitted parabola (sub-frame), and outputs `{ trackId, tSec, xPx, yPx }`. Peaks during dormancy/catches are ignored.
  *Done when:* on synthetic data, the noiseless peak error is < 0.5 px and the noisy error is < 1 ball radius; no double peaks per throw.
- **3.2 Pattern box.** Drag a rectangle on the overlay; stored in unmirrored video coords; editable handles.
  *Done when:* the box stays on the same physical region when mirroring is toggled; it persists across source switches in-session.
- **3.3 Symmetrical targets.** Store one target (offset from box center line) + `radiusPx`; derive the mirror. Dragging either circle moves both; a radius slider. Defaults to the top corners of the box.
  *Done when:* unit tests for the mirror math pass; dragging works correctly with mirroring on and off.
- **3.4 Hit evaluator + score (pure).** Side attribution, min-height filter, hit test, score per §4, signed offset.
  *Done when:* unit tests cover center (100), edge (~0), outside (miss, 0), the wrong-side case, and below-min-height (ignored).
- **3.5 Feedback.** Target flash + score popup + WebAudio tone on a hit (pitch by score); a fading miss marker at the actual peak. Measure latency from the peak's `tSec` to the feedback render.
  *Done when:* feedback is visible on a fixture clip and the HUD latency is < 100 ms.
- **3.6 Live stats.** A pure stats reducer (hits, accuracy, mean score, current/best streak, L/R accuracy, peak-height std dev) plus a panel and a reset button.
  *Done when:* reducer unit tests pass; the panel updates live.
- **3.7 Peak labeling tool (dev mode).** Step through a fixture clip frame by frame and click true apexes; saves a ground-truth JSON next to the clip in `fixtures-private/`.
  *Done when:* at least one lights-on clip has ≥ 50 labeled peaks.
- **3.8 Regression runner.** Dev mode plays a clip through the full pipeline and exports a peak/hit log; `npm run eval:peaks` matches it against ground truth and reports peak error, missed/extra peaks, and a diff against the previous run.
  *Done when:* the report runs; the mean peak error is ≤ 1 ball diameter.
- **3.9 MVP acceptance.** Check every §9 criterion live and on fixtures; record the results in SPEC.md.
  *Done when:* all four criteria pass (or gaps are written up with a plan).

### M4 — Custom model

*Brought forward (2026-11-30):* after 1.3, because the pretrained models don't detect the LED balls (see the 1.3 finding). Labels are drawn by hand in our own labeler (chosen over CVAT/Label Studio, which aren't built around stepping through video with named balls). Order: 1.3 → 4.1–4.4 → 1.4 → 1.5 → M2. Labeling is model-assisted: after ~100 accepted frames, a trial fine-tune with 4.3's `train.py` pre-boxes the rest in the labeler (*decided 2026-11-30*). The original 4.1 (pre-labels from tracks) needed M2, so it is replaced.

- **4.1 Ball labeler (dev page).** `labeler.html`, served only by `npm run dev`: open a clip from `fixtures-private/`, step by a stride or one frame, draw/adjust a box per ball with an identity (red/green/blue/unknown), accept the frame. Stepping uses the exact frame times read from the clip's MP4 index (`stts`/`ctts`/`elst`, `src/labeler/mp4Index.ts`), calibrated to Chrome's `mediaTime` on the first frame, so it is exact on variable-frame-rate phone clips; MP4/MOV only. New frames start with suggestions carried over from the last accepted frames (constant velocity per ball), shown dashed and never saved until accepted. Zoom/pan for exact edges. Accepted frames are saved by a dev-server API (`tools/labelerPlugin.ts`, same-origin + loopback only) as `fixtures-private/labels/<clip>.json` + `labels/<clip>/<frameKey>.jpg` (the exact frame shown). `training/build_dataset.py` turns them into a YOLO dataset in `fixtures-private/datasets/ball/` (classes red/green/blue/unknown since 2026-12-01, first one class `ball`; split by clip, `--exclude` leaves test-only clips out of both splits, `--preview` draws the boxes).
  *Done when:* frames from a clip can be labeled, saved and reloaded in the labeler, and the `build_dataset.py --preview` images show the boxes on the balls.
  Ball identities are kept in the JSON for later use as tracker (M2) and peak (3.7) ground truth.
  *Done (2026-11-30):* frames of A1 labeled, saved and reloaded; `build_dataset.py --preview` images show the boxes on the balls. Frame stepping uses the MP4 index; checked on all seven fixtures (frame counts match the clip log).
- **4.2 Labeling + dataset.** Label frames across all clips with a stride (neighboring frames are near-duplicates); hold out one whole clip for validation.
  First ~100 frames by hand, spread over the clips (including some of the held-out clip); then train a trial model (4.3) and let the labeler suggest boxes from it on frames without carry-over, each still checked and accepted by hand. Retrain once or twice as labels grow. Suggestions take their ball identity from a carried-over box: first one of the same color within 15% of the frame diagonal, then the nearest within twice its size (at least 60 px), then, for boxes still unmatched, the nearest within 15% of the diagonal (fast balls), never a box of another color; a box or new detection without one takes the model's color unless another box has it (each color is one ball), else `unknown` (as with single-class models). *Implemented 2026-11-30:* the labeler loads `fixtures-private/models/ball-416.onnx` if present (same `WorkerDetector` as the app) and its class names from `ball-416.json` (*2026-12-01*), merges its boxes into new frames' suggestions (`mergeDetections`), and `M` re-runs it on any frame. Deleting a box on an unaccepted frame that leaves one `unknown` box beside two colors gives it the missing color (`fillMissingColor`, *2026-12-01*).
  *Done when:* ≥ 300 accepted frames for a first fine-tune, covering lights on and dim (B1), LEDs off (E1), balls in flight with motion blur, in hands, and some empty frames (a no-balls clip, H1 in `docs/recording-fixtures.md`, *added 2026-12-01*); grow toward 1,000 if 4.3's recall falls short.
  *Done (2026-12-01):* 409 accepted frames over A1–E1 and H1 (373 train incl. 41 empty, 36 val from A2 with 108 balls). Retrained color-class model (`runs/ball-color-h1`, best epoch 66 of 96): precision 0.976, recall 0.914, mAP50 0.941, mAP50-95 0.587 on A2, vs 0.972 / 0.905 / 0.945 / 0.573 before H1 (within noise; A2 has no empty frames, so it can't show fewer false boxes). Next: label G1–G3 as test-only clips, left out of the dataset with `build_dataset.py --exclude _G` (not `--val`, which also picks the checkpoint), and score the model on them for 4.3. H1 lights-dim (second H1 clip in `docs/recording-fixtures.md`) is still to record; lights-on H1 gave enough empty frames for now. *(Superseded in 4.3: G4 is a training clip, so G1–G3 are excluded one by one; `H1_lights-dim_02` was recorded at the onewheel wall and is held out.)*
- **4.3 Fine-tune.** `training/train.py` trains the ball colors as classes (red/green/blue/unknown; `build_dataset.py --classes ball` for one class) from YOLO26n (the default until 1.4 benchmarks the alternatives); `training/evaluate.py` scores recall and precision against the pretrained model on held-out clips (`train.py` prints the val split's mAP). It runs Ultralytics offline and writes the run and `ball-<S>.onnx` to `fixtures-private/` (trained on private footage). *Script written 2026-11-30 (used for the trial models of 4.2).*
  *Done when:* fine-tuned recall beats pretrained on the held-out clip; results go in `training/README.md`.
  *Experiment (2026-11-30, `training/experiments/detector_inputs.py`):* 333 train / 36 val frames (A2 held out, 108 balls), YOLO26n, 100 epochs, scored at score ≥ 0.25, IoU ≥ 0.5:

  | Variant | Recall | Precision | Center error | Notes |
  | --- | --- | --- | --- | --- |
  | full frame, 416, `ball` | 0.926 | 0.990 | 1.9 px | baseline |
  | 720 px crop, 416, `ball` | 0.944 | 1.000 | 1.7 px | crop placed from the val labels (optimistic) |
  | 720 px crop, 320, `ball` | 0.926 | 1.000 | 1.5 px | same recall as the baseline at a smaller input |
  | full frame, 416, red/green/blue/unknown | 0.907 | 0.980 | 1.9 px | color right for 99.0% of found balls |

  Findings: the differences in recall (2 balls of 108) are within noise; full-frame 416 already finds ~93% though the balls are only ~7 px wide at that input on A2 (median box 34 px in 1920; ~9 px over all clips, median 40 px). Both cropped models (416 and 320) tolerate a shifted crop (±80 px horizontally; +80/−50 px vertically, limited by the frame edge, so no larger than the training jitter) and other zooms (560/960 px crops) with ~92–94% of *visible* balls found; what they lose is balls the crop cuts off (7 of 108 when shifted down or at 560 px, i.e. high throws). So a crop mainly buys speed (320 input), and its risk is placement: in the product it must follow the tracks with a full-frame fallback, not a fixed window. Color classes give identity almost for free on lit clips. Caveats: one training run per variant; A2 also picks each run's best checkpoint (Ultralytics' val split), which flatters every variant and the centered crop scores most; all fixtures share one camera position, zoom and room, so none of this measures other setups.
  *Decided 2026-12-01:* (1) **color classes** for the main model: identity at about the same detection quality, so the tracker's association (2.3/2.6) can use the model's color as well as the learned HSV (2.4). It ties the model to red/green/blue balls; other colors fall back to `unknown` + the tracker's own color learning, and new ball colors would mean new classes and labels. (2) **Whole-frame input** stays; cropping is revisited only if 1.4's benchmark shows the browser needs the 320 input, and then the crop must follow the tracks with a full-frame fallback. (3) **Other setups**: clips at other zooms, camera positions and rooms (shot list G1–G3 in `docs/recording-fixtures.md`) to measure the model off the current setup, labeled and held out like A2.
  *Done (2026-12-01):* `training/evaluate.py` scores pretrained vs fine-tuned on A2 (val) and on test-only clips G1–G3 (other room, Insta360 Link): pretrained YOLO26n finds 5 of 478 balls; the color model trained on A–E + H1 + G4 (`runs/ball-color-h1-g4`) finds 90.7% on A2 and 97–100% on G1–G3 at 93–100% precision, with the right color on every ball found. Results and command in `training/README.md`. Finding: empty frames (H1) from a place with no ball frames in training made the model ignore balls there (G3 recall 0.925 → 0.269); a ball clip at the same wall (G4, a training clip in `docs/recording-fixtures.md`) fixed it (1.000). So empty-frame clips are trained only where ball frames exist too; `H1_lights-dim_02` (onewheel wall) waits for that and is left out with `--exclude _H1_lights-dim_02`. G1–G3 are left out with one `--exclude` each, since `_G` would also drop G4.
- **4.4 Ship the model.** Export to ONNX and swap it in via the `Detector` interface (selectable); re-run 1.4 benchmark and 2.8/3.8 evals; publish the weights (repo or release).
  *Done when:* eval metrics are equal or better than pretrained at ≥ 50 fps; the weights are public.
  *Retrained with F1 (2026-12-01):* the clothing false box is gone on G3 (false positives 6 → 0 at 416, 3 → 0 at 320, recall 1.000), the rest unchanged within one ball (results in `training/README.md`); `ball-416` and `ball-320` in the app are now the `ball-color-f1` and `ball-color-f1-320` runs. *Started (2026-12-01):* `ball-416` (the `runs/ball-color-h1-g4` model) is in the app's Detector menu on the dev server only (`availableModels`, `src/detect/models.ts`), loaded from `fixtures-private/models/`, every class kept as a ball and drawn in its color; builds leave it out (`privateModels` is empty when `import.meta.env.DEV` is false, so not even its name is bundled). Publishing the weights is on hold (user decision 2026-12-01). Benchmark (1.4) and fps check still to do. *First browser check (G3, WebGPU):* boxes in the right colors; model ~32 ms, ~40 ms round trip, capture ~60 fps; `balls` sometimes 4 (a false box on a light patch of clothing, for M2's tracker and the F1 clothing clip); boxes trail the balls by 1–2 frames because each result (~40 ms old, ~25/s) is drawn on newer frames until the next one (1.5 tags results by frame; M2 predicts forward). Follow-ups: the worker now requests the high-performance WebGPU adapter (laptops may default to the integrated GPU) and the HUD names the GPU; ball-color models merge overlapping boxes across classes at IoU 0.5 (`mergeAcrossClasses`, `mergeIouThreshold`; looser than `training/evaluate.py`'s 0.7 merge, because two color boxes on a small ball a few px apart overlap less than 0.7). If the device is lost (`device.lost` isn't handled) detection fails and the menu goes to Off, as for any detection error. *Second check (2026-12-01, G3, ball-416 at 416):* the request is ignored by Chrome on Windows (HUD: `amd gcn-5`, the laptop's integrated Radeon: model ~32 ms / ~40 ms round trip); with Chrome set to High performance in Windows' graphics settings, HUD `nvidia ampere` (RTX 3070 Laptop): **~21 ms model / ~27 ms round trip**, capture 60 fps. So the detector keeps up with ~37 frames/s at 416, not 60; 1.4 measures 320 and 1.5 sets the cadence. `balls` still exceeds 3 now and then, always on the same light patch of clothing: a false positive for M2's tracker to reject and for a clothing clip (F1) to train away. A page can't pick the GPU on Chrome/Windows (crbug.com/369219127), so: `npm run open:gpu` (`tools/openGpu.ts`) opens the app in its own Chrome window with `--force_high_performance_gpu` and a separate profile, and the HUD hints when the GPU looks integrated (`integratedGpuHint`: Intel other than Arc, AMD `gcn-5`; a guess from the adapter label).

### M5 — Polish + timed drills

- **5.1 Settings persistence.** Pattern box, targets, radius, mirror, and source saved to localStorage.
  *Done when:* a reload restores the setup.
- **5.2 Difficulty presets.** Named radius presets (e.g. easy/medium/hard as a fraction of the pattern box width).
  *Done when:* switching presets resizes both targets.
- **5.3 Timed drill.** A configurable-length round (default 60 s) with a countdown, live score, and an end-of-round summary.
  *Done when:* a full round on a fixture clip produces a correct summary (cross-checked against the 3.8 log).
- **5.4 Practice modes.** Alternate L/R and N-hits-in-a-row challenges, built on the stats reducer.
  *Done when:* unit tests for mode logic pass; the modes are playable live.
- **5.5 Session history.** Stores each session/drill summary locally; a history view with simple trends.
  *Done when:* past sessions persist across reloads and display.
- **5.6 PWA.** Manifest + service worker; works offline after first load (including the model).
  *Done when:* installable in Chrome/Edge; it launches offline.

### Later
- **Game layer** (D11): levels, timers, leaderboard — designed in a dedicated discussion, building on drills/stats.
- MediaPipe Pose: auto pattern box + target placement from head/shoulder positions.
- 4–5 balls; same-color and color-cycling/flashing LED modes.
- Phone support (lower-res model, front/back camera choice).
- Replay of last N seconds with peak markers.
- **Trails mode** (*requested 2026-11-30*): a user-facing mode that draws a trail behind each ball along the path it has moved, with an adjustable length (e.g. a slider in seconds of history, cut by frame `mediaTime`, so it works on clips and seeks). It extends 2.3's debug trails with the length control and each track's learned color (2.4); drawn in `ui/` as a display-only overlay (mirrored with the view, never the data).

## 7. Non-goals (for now)

- Kinect or other depth hardware.
- Siteswap recognition / pattern classification.
- Multi-person tracking.
- Side or strongly angled camera views (D10).
- Server-side processing — everything runs locally in the browser; no video leaves the device.

## 8. Tech stack

- **Build:** Vite, TypeScript (strict).
- **UI:** vanilla TS + Canvas 2D for overlay (no framework needed for MVP; revisit if settings UI / game layer grows).
- **ML:** onnxruntime-web (WebGPU → WASM fallback); later @mediapipe/tasks-vision for pose.
- **Tests:** Vitest for pure logic (Kalman, association, peak/hit math) using synthetic trajectories; private fixture-video regression runs that output hit/peak logs.
- **Training (M4):** separate `training/` folder, Python + `ultralytics` package, not shipped in the web bundle (but committed — it's open source).
- **License:** AGPL-3.0 for the whole repo (`LICENSE` at root); fine-tuned `.onnx` weights published in the repo or a linked release. Training footage stays private (D12).

## 9. Acceptance criteria for MVP (M3)

- On a recorded 3-ball cascade clip with lights on, tracker keeps stable IDs through ≥ 95% of flight frames.
- Peak position error ≤ ~1 ball diameter vs hand-labeled ground truth.
- Hit/miss feedback appears within 100 ms of the actual peak.
- Runs ≥ 50 fps on the baseline PC (D6) in Chrome.

## 10. Open questions

All original questions resolved on 2026-11-29 (see D6–D12). Remaining:

1. ~~Exact GPU model of the baseline PC~~ — NVIDIA GeForce RTX 3070 Laptop GPU (recorded in 1.4, 2026-12-01).
2. Score falloff curve (linear by default, §4) — revisit after M3 playtesting.
3. Game layer specifics — discuss before starting it (D11).
