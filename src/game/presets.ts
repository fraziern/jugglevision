/**
 * Difficulty presets (SPEC 5.3): three named target radii, as a fraction of the pattern box width
 * (the unit of `TargetEditor.radiusFrac`). The player sets each one with the Radius slider: the
 * selected preset is the one the slider edits, and every preset keeps its own radius (saved with
 * the setup, SPEC 5.1), so choosing Easy, Medium or Hard recalls it. Pure: no DOM.
 */
import { defaultRadiusFrac, maxRadiusFrac, minRadiusFrac } from './targets';

export type PresetId = 'easy' | 'medium' | 'hard';

export const presetIds: readonly PresetId[] = ['easy', 'medium', 'hard'];

export const presetLabels: Readonly<Record<PresetId, string>> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

export type PresetRadii = Record<PresetId, number>;

/** What a preset is until the player sets it. Medium is the app's default radius. */
export const defaultPresetRadii: Readonly<PresetRadii> = {
  easy: 0.15,
  medium: defaultRadiusFrac,
  hard: 0.06,
};

export const defaultPreset: PresetId = 'medium';

export function isPresetId(value: unknown): value is PresetId {
  return presetIds.some((id) => id === value);
}

/** A radius as the menu shows it: 0.15 is "15%", 0.065 is "6.5%". */
export function formatRadiusPercent(radiusFrac: number): string {
  return `${(radiusFrac * 100).toFixed(1).replace(/.0$/, '')}%`;
}

/** A radius kept in the slider's range; the default for anything that is not a number. */
export function clampPresetRadius(radiusFrac: unknown, fallback: number): number {
  return typeof radiusFrac === 'number' && Number.isFinite(radiusFrac)
    ? Math.min(maxRadiusFrac, Math.max(minRadiusFrac, radiusFrac))
    : fallback;
}

/** The radii from stored data: each one on its own, so one bad value costs only itself. */
export function parsePresetRadii(raw: unknown): PresetRadii {
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    easy: clampPresetRadius(record.easy, defaultPresetRadii.easy),
    medium: clampPresetRadius(record.medium, defaultPresetRadii.medium),
    hard: clampPresetRadius(record.hard, defaultPresetRadii.hard),
  };
}
