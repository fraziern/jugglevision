# Juggle Targets

A browser app that watches you juggle LED balls through a webcam, tracks every ball, and lets you set two symmetrical virtual **targets** at the top of your pattern to aim each throw's peak at. Everything runs on your device: no video or frames leave the browser.

**Status: early development.** The app plays clips and the live camera with performance stats, and runs an object detector in the browser. The app detects and tracks the LED balls in the browser, finds each throw's peak, and lets you draw a pattern box and place two symmetrical targets. Throws are scored against the targets with on-screen and audio feedback; session stats are next. The full plan is in [SPEC.md](SPEC.md).

| Milestone                                     | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 Skeleton: clip player, camera, mirror, HUD | done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M1 Detection                                  | in progress: 1.1 export ✓, 1.2 pre/post-processing ✓, 1.3 detector in the app ✓, 1.4 benchmark ✓, 1.5 cadence ✓ (M1 detection steps done)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| M2 Tracking                                   | in progress: 2.1 synthetic trajectories ✓, 2.2 gravity Kalman filter ✓, 2.3 detector-only track manager ✓, 2.4 color learning ✓, 2.5 ROI color refinement ✓, 2.6 color-aware association ✓ (a ball that leaves the frame and returns gets its old ID back, by its color class; an optional class gate is off because it hurt A2), 2.7 gravity estimate ✓, 2.8 ID-stability metric (built, `npm run eval:tracks`)                                                                                                                                                                                                                                                                                                                                    |
| M3 Targets & hits (MVP)                       | in progress: 3.1 peak detector ✓ (not shown in the app yet; `tools/replayTracks.ts` with `PEAKS=1` prints its peaks on a replayed clip), 3.2 pattern box ✓ (toolbar **Pattern box** checkbox: drag to draw, drag edges/corners to resize, drag inside to move; not saved across reloads yet), 3.3 symmetrical targets ✓ (toolbar **Targets** checkbox, **Radius** slider, **Reset targets**; drag either circle to move both, with the pattern box unchecked), 3.4 hit evaluator ✓, 3.5 feedback ✓ (with **Targets** on and **Pattern box** off, each throw's peak is scored: a hit flashes its target, shows the score and plays a tone, a miss leaves a cross where the peak was; toolbar **Sound** checkbox; HUD `last peak` and `peak latency`) |
| M4 Fine-tuning (moved ahead of 1.4)           | in progress: 4.1 ball labeler ✓, 4.2 labeling ✓, 4.3 fine-tune ✓; 4.4 ship the model in progress                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| M5 Practice stats & drills                    | not started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## What works now

- **Open a clip** (file picker or drag-and-drop) and play, pause, scrub, or change speed (0.1×–2×). Space toggles play.
- **Live camera**: choose _Camera_ in the Source menu (front camera, up to 1280×720 at 60 fps). Switching back to _Clip_ resumes the last clip and turns the camera off.
- **Mirror** toggle (on by default) flips the display only.
- **Save track log** downloads a JSON file with every frame's tracks, every detector result and color-search answer, and every restart, ignored blob, birth and death the tracker decided, for the clip or camera session so far (the most recent ~120,000 records). Press it right after you see a bad line: the file records the media time of the press, so the moment is easy to find. Positions are unmirrored video pixels. Format: `track/trackLog.ts`. **`npm run eval:tracks -- <log.json | folder>`** reads saved logs and prints, per log, the share of in-flight track-frames whose ID stays on its own ball (told apart by LED color), the swaps, and how many IDs were issued for the balls there are; it uses the model's color class when the log has one (older logs: the hue of the box), and also scores against the labeled frames of the clip when `fixtures-private/labels/` has them. It cannot see swaps between balls of one color.
- **HUD** with capture fps, clip fps, missed frames, decoder drops, seeks/jumps, per-frame CPU time and media time; with a detector on, its model and total ms and its cadence (`every 2 frames (30/s)`). With tracking: `tracks` (active and held), `gravity` (the value the tracker has learned from the balls' flights, in px/s² and in frame heights per s², and how many fits it rests on; it starts at 10 frame heights and settles within a few seconds), `tracker` (main-thread ms per frame; the color search runs in its own worker), `color search` (share of searches that found their ball, and the worker's ms) and `ring error` (how far the rings you saw were from the detector's balls, in px and share beyond 0.05 of the frame height).
- **Detector** (toolbar): runs a YOLO model in a Web Worker on WebGPU, falling back to WASM, and draws its boxes. On the dev server it starts on the fine-tuned `ball-416`, which runs as `ball-320` on WASM (chosen or fallen back to; the HUD says `ball-320 (for ball-416)`), because 320 is ~1.7× faster there and no faster on WebGPU (step 1.4); a build starts on the pretrained `yolo26n-320`. Choose the model, the backend, and the classes: _Balls_ (the model's ball classes: sports ball for the COCO models) or _All (debug)_, which draws every COCO class, non-balls in amber, to check the pipeline (for the fine-tuned model every class is a ball, so both are the same). The HUD shows the backend (with the GPU it runs on, when the browser reports it; the detector asks for the high-performance GPU), detect time and ball count. **Laptops with two GPUs:** Chrome on Windows ignores that request. When the HUD's GPU looks integrated (Intel other than Arc, or AMD `gcn-5`), the `detector` line adds a hint. Fix it once by setting the browser to _High performance_ in Windows Settings → System → Display → Graphics (or enabling `chrome://flags/#force-high-performance-gpu`) and restarting it; or, for development, run **`npm run open:gpu`**, which opens the app in its own Chrome window forced onto the high-performance GPU (`--force_high_performance_gpu`, separate profile in `%LOCALAPPDATA%\juggle-horse-chrome`), using the running dev server or starting one. The window has no URL bar, so pass the page: `npm run open:gpu -- benchmark.html`, `-- labeler.html` or `-- "?clip=/fixtures-private/<clip>.mp4"`. The pretrained models don't detect the LED balls. With `npm run dev`, the menu also offers **ball-416**, the model fine-tuned on our clips (M4): it draws each ball in the color it names (red, green, blue; white for an unlit ball). It loads from `fixtures-private/models/` (written by `training/train.py`), so it exists only on a machine that has trained it and isn't part of a build until its weights are published. Note that `npm run dev` serves everything in `fixtures-private/` (clips included) to whoever can reach the dev server, so don't run it with `--host` on a shared network.

Use **desktop Chrome or Edge**. Firefox runs, but at about half the frame rate on 1080p60 clips.

## Setup

Requirements: Node.js 22.18+ (it runs `tools/*.ts` directly) and npm. For the model tools: Python 3.10+ (developed and tested on 3.12).

```bash
npm install
npm run dev        # http://localhost:5173
```

The camera needs a secure page; `localhost` counts.

### Models

The detector models aren't committed (about 10 MB each). Generate them once after cloning:

```bash
python -m pip install -r training/requirements.txt
python training/export.py        # writes public/models/*.onnx
python training/smoke_test.py    # optional: checks every model runs
```

See [training/README.md](training/README.md) for the model formats and a fix for a Windows onnxruntime crash.

## Development

```bash
npm run build      # type-check + production build into dist/
npm run test       # unit tests (Vitest)
npm run lint       # ESLint + Prettier check
npm run format     # apply Prettier
```

- **Dev-only shortcut:** `?clip=/fixtures-private/<file>.mp4` loads a clip from the dev server.
- **Detector benchmark (dev only):** with `npm run dev`, open `/benchmark.html`, pick a clip from `fixtures-private/` and the models, and _Run_. Each model (WebGPU, and WASM if ticked) detects the same evenly sampled frames; the table gives model and round-trip times (mean and 95th percentile), detections per second and balls per frame, and _Copy Markdown_ copies it for SPEC.md (step 1.4). Run it with `npm run open:gpu -- benchmark.html` so WebGPU uses the high-performance GPU.
- **Ball labeler (dev only):** with `npm run dev`, open `/labeler.html` to box the balls in `fixtures-private/` clips frame by frame (keys are listed on the page). Labels and frame images are saved to `fixtures-private/labels/`. `python training/build_dataset.py --val A2 --exclude _G1_ --exclude _G2_ --exclude _G3_ --exclude _H1_lights-dim_02 --preview 12` turns them into a YOLO dataset in `fixtures-private/datasets/ball/`, holding out clips matching `--val` and leaving out test-only clips matching `--exclude`; see [training/README.md](training/README.md). Once `python training/train.py` has written a trial model (`fixtures-private/models/ball-416.onnx`), the labeler loads it on page load and suggests boxes on new frames, named by the color the model sees; `M` re-runs it on the current frame. Deleting a box from a frame not yet accepted that leaves one `unknown` box beside two colors names it the missing color.
- **Recording test clips:** see [docs/recording-fixtures.md](docs/recording-fixtures.md). Clips go in `fixtures-private/`, which is gitignored and must never be committed.
- **Code layout and conventions:** see [CLAUDE.md](CLAUDE.md).

## Troubleshooting

- **Balls are not tracked, or the HUD shows `detect ms` far above about 25–35 ms and `cadence every 8 frames`:** on a laptop, check that it is plugged in and that the Windows power mode is not a power-saving one. On battery with the Silent plan the GPU slows the detector about 5× (24 ms became 110–145 ms on an RTX 3070 Laptop), detections then arrive too rarely to follow a throw, and the tracker finds no balls. The same laptop plugged in tracked normally. The HUD's first line, `version`, is the git commit the app was built from (`+dirty` when tracked files have uncommitted changes); a running dev server shows the current commit after a page reload. The HUD shows a `warning` line (`detector slow (N ms a round): …`) when the smoothed detection round trip is over 80 ms after the first 15 rounds.

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md).

## License

[AGPL-3.0](LICENSE). The detector uses Ultralytics YOLO (AGPL-3.0). If you host a modified version, you must offer its source to its users; see DEPLOYMENT.md.
