/**
 * The setup that survives a reload (SPEC 5.1). Pure: no DOM, no storage; `ui/settingsStore.ts`
 * reads and writes the text. Everything is in unmirrored video pixels or fractions of the box, as
 * elsewhere; the box also records the frame it was drawn on, so another frame size scales it.
 */
import { defaultDrillSec, parseDrillSec } from './drill';
import { defaultTrailStyle, isTrailStyle, type TrailStyle } from './trailShape';
import { isScoreMode, type ScoreMode } from './stats';
import type { PatternBox } from './patternBox';
import { clampFadeSec, defaultFadeSec } from './practice';
import {
  clampPresetRadius,
  defaultPreset,
  defaultPresetRadii,
  isPresetId,
  parsePresetRadii,
  type PresetId,
  type PresetRadii,
} from './presets';

export const settingsVersion = 1;

/** A saved target farther than this many box widths/heights from the box is not believed. */
const maxTargetFrac = 50;

export type SourceKind = 'file' | 'camera';

export interface SavedBox extends PatternBox {
  /** The frame the box was in. */
  frameWidthPx: number;
  frameHeightPx: number;
}

export interface Settings {
  version: typeof settingsVersion;
  mirror: boolean;
  /** The source in use when last saved. A clip cannot be reopened by itself; the camera can. */
  source: SourceKind | null;
  boxVisible: boolean;
  targetsVisible: boolean;
  box: SavedBox | null;
  /** The target (`Target` without the radius): half-box widths from the center line, box heights from the top. Null while it was never made or moved (the default is then rebuilt from the box). */
  target: { xFrac: number; yFrac: number } | null;
  /** The difficulty preset the Radius slider edits (SPEC 5.3); the target radius is that preset's. */
  difficulty: PresetId;
  /** Each preset's radius, in box widths: set with the slider, remembered. */
  presetRadii: PresetRadii;
  /** The feedback trail look, 0 for none (SPEC 5.5). */
  trailStyle: TrailStyle;
  /** The timed drill's length in seconds, 0 for none (SPEC 5.4). */
  drillSec: number;
  /** What the big score counts (SPEC 6.4). */
  scoreMode: ScoreMode;
  /** The tracker HUD is shown (SPEC 6.2). */
  hudVisible: boolean;
  /** How long a practice dot stays, in seconds (SPEC 5.2). */
  trailFadeSec: number;
}

export const defaultSettings: Settings = {
  version: settingsVersion,
  mirror: true,
  source: null,
  boxVisible: false,
  targetsVisible: false,
  box: null,
  target: null,
  difficulty: defaultPreset,
  presetRadii: defaultPresetRadii,
  trailStyle: defaultTrailStyle,
  drillSec: defaultDrillSec,
  scoreMode: 'points',
  hudVisible: false,
  trailFadeSec: defaultFadeSec,
};

export function serializeSettings(settings: Settings): string {
  return JSON.stringify(settings);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseBox(v: unknown): SavedBox | null {
  if (!isRecord(v)) return null;
  const { x1, y1, x2, y2, frameWidthPx, frameHeightPx } = v;
  if (!finite(x1) || !finite(y1) || !finite(x2) || !finite(y2)) return null;
  if (!finite(frameWidthPx) || !finite(frameHeightPx)) return null;
  if (!(frameWidthPx > 0) || !(frameHeightPx > 0)) return null;
  return { x1, y1, x2, y2, frameWidthPx, frameHeightPx };
}

/**
 * Settings from stored text. Anything unreadable (bad JSON, another version, a field of the wrong
 * type) gives the defaults for that field, never an error: a bad save must not stop the app.
 */
export function parseSettings(text: string | null): Settings {
  if (text === null) return defaultSettings;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return defaultSettings;
  }
  if (!isRecord(raw) || raw.version !== settingsVersion) return defaultSettings;
  const target = raw.target;
  return {
    version: settingsVersion,
    mirror: typeof raw.mirror === 'boolean' ? raw.mirror : defaultSettings.mirror,
    source: raw.source === 'file' || raw.source === 'camera' ? raw.source : null,
    boxVisible: raw.boxVisible === true,
    targetsVisible: raw.targetsVisible === true,
    box: parseBox(raw.box),
    target:
      isRecord(target) &&
      finite(target.xFrac) &&
      finite(target.yFrac) &&
      target.xFrac >= 0 &&
      target.xFrac <= maxTargetFrac &&
      Math.abs(target.yFrac) <= maxTargetFrac
        ? { xFrac: target.xFrac, yFrac: target.yFrac }
        : null,
    difficulty: isPresetId(raw.difficulty) ? raw.difficulty : defaultPreset,
    presetRadii: parsePresetRadii(
      raw.presetRadii ??
        // Saved before presets had memory: the one radius was the medium preset.
        (finite(raw.radiusFrac)
          ? { medium: clampPresetRadius(raw.radiusFrac, defaultPresetRadii.medium) }
          : null),
    ),
    trailStyle: isTrailStyle(raw.trailStyle) ? raw.trailStyle : defaultTrailStyle,
    drillSec: parseDrillSec(raw.drillSec),
    scoreMode: isScoreMode(raw.scoreMode) ? raw.scoreMode : defaultSettings.scoreMode,
    hudVisible: raw.hudVisible === true,
    trailFadeSec: finite(raw.trailFadeSec) ? clampFadeSec(raw.trailFadeSec) : defaultFadeSec,
  };
}
