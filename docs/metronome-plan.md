# Plan: Metronome rounds (SPEC.md §6, Later)

_Planned 2026-12-04, not built. Written against the code as of that date, so check the file and function names before starting. "5.8" below is the step number proposed for it._

## Context

The user wants music-reactive trails eventually (SPEC Later, "Free play"), but asked to start with a simpler goal: a **metronome**. The user decided (2026-12-04):

- An adjustable metronome, switched on in the drawer, that ticks **only while scoring**: from the end of the 5 s Start countdown to the end of the round. That covers timed rounds and untimed runs. The countdown beeps and the 3-2-1 end beeps stay as they are.
- On each beat, the **targets and the feedback trails pulse**.
- A hit **on the beat** gets a growing, fading **ripple** from the target that was hit, **bonus points**, and a **soft, long reverb-like tail** after the beat's beep. The tail is a different sound that makes the tick sound as if it had reverb.
- With the metronome on, the current **hit tones are off**.
- **Tempo**: a BPM slider saved with the setup, plus **Match my throws**, which sets the BPM from the median time between practice apexes.
- **Metrics**: on-beat hits, early hits (just before the beat) and late hits (just after it), counted separately, shown live, on the round card and in the history.

## Timing model (the core design)

The beat is defined by the audio clock and the apex by media time, so judging a hit needs one shared clock: **`performance.now()` ms of when it happened for the player**.

- **Heard beat times:** the metronome schedules ticks on the `AudioContext` clock ("two clocks" lookahead: a 25 ms `setInterval` schedules ticks up to 100 ms ahead). `ctx.getOutputTimestamp()` maps context time to `performance.now()` at the speaker, which already includes the output latency. The metronome exposes a `BeatGrid { originSec, periodSec }` in performance seconds (when the ticks are _heard_).
- **Apex time:** each frame has a reference wall time. For the camera that is rVFC `metadata.captureTime` when present (the moment it physically happened), otherwise `nowMs`. For a clip it is `expectedDisplayTime` (when the player sees it). Then `apexPerfSec = frameRefSec − (frame.mediaTimeSec − peak.tSec) / playbackRate`. This uses the interpolated `peak.tSec` (sub-frame), per the CLAUDE.md rule. Physics stays in media time; this is only a comparison at the edge.
- **Pulse drawing** uses the same grid at draw time (`performance.now()`), so the flash lines up with the sound, not with the frame's (older) content.
- Uncompensated camera latency (when there's no `captureTime`) shows up as a constant offset. The HUD gets a **`beat offset`** line (median signed offset of the last 20 hits) so it can be measured. If it turns out to be large, a sync slider is a follow-up. Not in this step.

## Pure module: `src/game/metronome.ts` (+ `metronome.test.ts`)

- `minBpm = 40`, `maxBpm = 300` (a 3-ball cascade runs about 3–5 throws/s, so up to 300), `defaultBpm = 120`, `clampBpm`, `periodSec(bpm)`.
- `BeatGrid`, `beatOffsetSec(grid, tSec)`: the signed offset to the nearest beat (negative = before the beat).
- `BeatTiming = 'onBeat' | 'early' | 'late'`. `classifyTiming(offsetSec)`: |offset| ≤ 0.06 s is on the beat; 0.06–0.15 s before is early, after is late; anything else is null. Nearest beat only, so the windows can never reach past half a period.
- `onBeatBonus = 50` points (a hit scores 0–100; Points mode only).
- `beatPulse(sinceBeatSec)`: 0..1, a fast attack with an about 150 ms ease-out (like `pulseBump` in `game/feedback.ts`).
- `bpmFromApexes(apexTimesSec)`: the median interval between consecutive apexes → BPM (one beat per throw). If it's over `maxBpm` it's halved; with fewer than `minMarksForSuggestion` (4) apexes it returns null.
- Tests cover offsets around a beat, the window edges, the pulse shape, BPM from synthetic apex times (with jitter and an outlier), and clamping.

## Changes to existing pure code

- **`game/stats.ts`**: `addResult(stats, result, timing: BeatTiming | null = null)`. It counts `onBeat`/`early`/`late` (hits only) and adds `onBeatBonus` to `scoreSum` and the side's `score` for an on-beat hit. `StatsSummary` gets `onBeat`, `early`, `late`. Update `stats.test.ts`.
- **`game/feedback.ts`**: `FeedbackEntry.onBeat?: boolean`, `rippleSec = 0.7`, and a `bonus` for the popup ("87 +50").
- **`game/practice.ts`**: `ApexMark` gets `apexSec` (the peak's `tSec`) next to `tSec` (when it was detected, used for fading), so Match my throws uses the true apex times.
- **`game/settings.ts`**: `metronomeOn: boolean` (default false) and `bpm` (`clampBpm`, default 120), parsed per field like the rest. Update `settings.test.ts`.
- **`game/history.ts`**: `RoundRecord` gets optional `bpm`, `onBeat`, `early`, `late`. They're absent when the metronome was off, and old records still parse, so the history keeps version 1. Update `history.test.ts`.

## UI / audio

- **`src/ui/metronome.ts`** (new): a `Metronome` class on the `AudioContext` that `AudioFeedback` owns (add a `context` getter to `ui/audioFeedback.ts` so there's one context and one unlock). Methods: `start(bpm)` (first tick about 0.1 s ahead), `stop()`, `setBpm(bpm)` (re-anchors on the next tick), `grid(): BeatGrid | null`, `pulse(nowMs)`, and `playOnBeatTail()`. A tick is a short blip (about 1 kHz, about 60 ms). The on-beat tail is the same pitch, sent wet-only through a `ConvolverNode` with a generated impulse response (about 1.5 s of exponentially decaying stereo noise) at low gain, so it sounds like the tick's reverb. Respects the Sound switch (`audio.enabled`).
- **`capture/frameScheduler.ts`**: `FrameEvent` gets `captureTimeMs?` and `expectedDisplayTimeMs` from the rVFC metadata (wall time, used only for the beat comparison and noted as such). Update `frameScheduler.test.ts`.
- **`ui/targetOverlay.ts`**: a `pulse` (0..1) argument. The outline and fill brighten and the circle swells a little (up to +4%, display only: scoring uses the true radius).
- **`ui/feedbackTrail.ts`**: a `pulse` argument. Ribbon widths ×(1 + 0.5·pulse) and a stronger glow/alpha. It applies to all five looks.
- **`ui/feedbackOverlay.ts`**: for `onBeat` entries, a ripple circle grows from r to about 2.3r over `rippleSec`, fading, drawn under the popup. The popup shows the bonus.
- **`ui/statsPanel.ts`**: the scoreboard breakout adds "on beat N · early N · late N" while the metronome is on. `drillSummaryRows` adds the same rows and the BPM. **`ui/historyView.ts`**: an "On beat" column (– for rounds without the metronome).
- **`index.html` / `style.css`**: in the drawer's Practice group, a **Metronome** switch, a **Tempo** slider (40–300) with a "120 BPM" label, and a **Match my throws** button (enabled while practice has 4+ apexes). Use the existing switch and slider styles.

## Wiring in `src/main.ts`

- Create `metronome` next to `audio`. The switch, slider and button handlers call `persistSoon()`. The settings round-trip `metronomeOn` and `bpm`.
- **Start:** in `startScoring`'s `finished` branch, after `beginDrill()`, call `metronome.start(bpm)` if the switch is on. **Stop:** in `cancelDrill()` (which `endDrill` also calls), when the switch is turned off, on a source change, and on a clip pause. A clip resuming mid-round restarts it.
- **`scorePeaks`** takes the frame. For each scored hit while the metronome runs, compute `apexPerfSec`, then `classifyTiming(beatOffsetSec(grid, apexPerfSec))`, and pass the timing to `addResult` and `feedback.add`. For an on-beat hit, call `metronome.playOnBeatTail()`. `audio.playHit` runs only when the metronome switch is **off**. `trackLog.peak` records `beatOffsetMs` for regression checks. The HUD `beat offset` line comes from these.
- The overlays for targets, trails and feedback get `metronome.pulse(performance.now())` (0 when it isn't running).
- `recordRound` stores `bpm`/`onBeat`/`early`/`late` when the round had the metronome.

## Docs (same work)

- **SPEC.md**: add **5.8 Metronome rounds (_requested 2026-12-04_)** with the decisions above, the windows (±60 ms on the beat, 60–150 ms early or late), the +50 bonus and the timing model. Add a _Done when_: ticks heard only while scoring, targets and trails pulse in time, an on-beat hit gives the ripple, reverb tail and bonus, the hit tones are silent, and early/on/late counts show on the card and in the history. Note under Later's Free play that music reactivity can reuse the pulse inputs.
- **README.md**: the Metronome controls and the current status. **DEPLOYMENT.md**: no change expected (no new files, headers or permissions). Check this.

## Verification

1. `npm run test` (new `metronome.test.ts`; updated stats, settings, history and frameScheduler tests), `npm run lint`, `npm run build`.
2. Headless Chrome smoke (like `tools/smokeRestore.mjs`): A1 clip, `ball-320` on WASM, metronome on at 150 BPM, a 30 s round. Check that there are no page errors, the metronome runs only after the countdown, the saved track log's peaks have `beatOffsetMs`, and the card shows early/on/late rows. Also Match my throws during practice on A1: report the BPM it picks.
3. By hand, live camera (on mains power, per memory): ticks in time with the pulse, no hit tones, on-beat hits ripple with the soft tail, and the HUD `beat offset` median near 0 when deliberately juggling on the beat. If it's consistently off, report the number for a sync-slider follow-up.
4. Run the `code-reviewer` agent on the step's commits, fix the real findings, update README, and give the next steps in full (CLAUDE.md).
