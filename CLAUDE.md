# CLAUDE.md

Guidance for Claude Code working in this repo. The product and technical source of truth is **SPEC.md** — read it before starting any milestone, and update it when a decision changes.

## Project

Browser app that tracks LED juggling balls from a camera (lights on, ML-based, hybrid detector + tracker) and scores throw peaks against two symmetrical virtual targets.

## Commands

```bash
npm install
npm run dev        # Vite dev server
npm run build      # type-check + production build
npm run test       # Vitest unit tests
npm run lint       # ESLint + Prettier check
```

(Create these scripts in M0 if they don't exist yet.)

### Python (`training/`)

Use a conda env named **`py312`** (Python 3.12). Its interpreter path on this machine is in `CLAUDE.local.md` (uncommitted). The env isn't activated by default and its `Scripts\` isn't on PATH, so call that interpreter directly (e.g. `<py312>\python.exe -m pip install -r training/requirements.txt`, `<py312>\python.exe training/export.py`). Dependencies are listed in `training/requirements.txt`; keep it updated and AGPL-compatible.

## Layout (target)

```
src/
  main.ts              # bootstrap, wiring
  capture/             # camera + video-file sources, frame scheduler
  detect/              # ONNX Runtime Web worker, pre/post-processing, NMS
  track/               # Kalman filter, color ROI refinement, association, track manager
  game/                # pattern box, targets, peak detection, hit evaluation, stats
  ui/                  # canvas overlay, HUD, controls, audio feedback
  util/                # geometry, timing, typed events
public/models/         # .onnx model files
fixtures-private/      # GITIGNORED: recorded clips, ground-truth peak logs, datasets (never commit)
test/synth/            # synthetic trajectory generator for public unit tests
training/              # Python fine-tuning scripts (not shipped)
```

## Architecture rules

- **Never run inference on the main thread.** Detector lives in a Web Worker; transfer frames as `ImageBitmap`.
- **Keep the pipeline pure where possible.** Tracker, peak detection and hit evaluation are pure TS modules with no DOM access, so they're unit-testable and replayable on fixture videos.
- **Coordinates:** internal math uses *unmirrored* video pixel space. Mirroring is a display-only transform applied in `ui/`. Never mirror data.
- **Time:** use frame presentation timestamps from `requestVideoFrameCallback` (`mediaTime`), not `Date.now()`, for all physics.
- **Peaks are interpolated** from the fitted trajectory (sub-frame), never taken from the raw frame with max height.
- **Targets are always symmetrical** about the pattern box center line; store one target + radius and derive the mirror.
- Keep the detector backend swappable behind a `Detector` interface (pretrained vs fine-tuned model, WebGPU vs WASM).

## Development workflow

- Prefer the **video-file input mode** with clips in `fixtures-private/` for developing and debugging; the live camera is for final checks. Unit tests must not depend on private clips — use `test/synth/`.
- For tracking/hit changes, run the fixture regression and compare peak/hit logs before and after.
- Show perf numbers in the HUD (capture fps, tracker ms, detector ms, detector cadence); don't regress the ≥ 50 fps budget.
- Work milestone by milestone (SPEC.md §6). Finish and verify one before starting the next.
- **After every commit, run the `code-reviewer` agent** (`.claude/agents/code-reviewer.md`) on that commit. Report its findings to the user, fix real bugs and CLAUDE.md violations in a follow-up commit (then review that commit too), and say which findings were skipped and why. For the repo's first commit there is no `HEAD~1`, so tell the agent to review `git show HEAD` instead.
- When a SPEC.md open question blocks work, ask rather than guess; if you must pick, choose the SPEC default and note it in SPEC.md.

## Conventions

- TypeScript `strict`; no `any` in `track/` or `game/`.
- No UI framework for MVP — vanilla TS + Canvas 2D.
- Small, focused modules; name units in variables (`radiusPx`, `gPxPerS2`, `tSec`).
- The project is **AGPL-3.0** (it uses Ultralytics YOLO). Dependencies must be AGPL-compatible (MIT/Apache/BSD/LGPL/GPL-3.0/AGPL-3.0); flag anything proprietary, non-commercial, or GPL-2.0-only before adding it — this includes model weights and datasets.
- Keep source and fine-tuned weights publishable: no secrets, private data, or unlicensed footage in the repo.
- Privacy: no network calls with video or frames. Everything stays on-device.
