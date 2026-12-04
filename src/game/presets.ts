/**
 * Difficulty presets (SPEC 5.3): named target radii, as a fraction of the pattern box width (the
 * unit of `TargetEditor.radiusFrac`). A preset is only a radius, so the selection is derived from
 * it: a radius that matches no preset (the slider moved) is "custom". Pure: no DOM.
 */
export interface Preset {
  id: 'easy' | 'medium' | 'hard';
  label: string;
  radiusFrac: number;
}

export const presets: readonly Preset[] = [
  { id: 'easy', label: 'Easy', radiusFrac: 0.15 },
  { id: 'medium', label: 'Medium', radiusFrac: 0.1 },
  { id: 'hard', label: 'Hard', radiusFrac: 0.06 },
];

/** The Radius slider's step in index.html (0.5 percent of the box width). */
const sliderStepFrac = 0.005;

/** The preset whose radius this is (within half a slider step), or null for a custom radius. */
export function presetForRadius(radiusFrac: number): Preset | null {
  return presets.find((p) => Math.abs(p.radiusFrac - radiusFrac) < sliderStepFrac / 2) ?? null;
}

export function presetById(id: string): Preset | null {
  return presets.find((p) => p.id === id) ?? null;
}
