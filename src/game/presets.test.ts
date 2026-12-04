import { describe, expect, it } from 'vitest';
import { maxRadiusFrac, minRadiusFrac } from './targets';
import {
  clampPresetRadius,
  defaultPreset,
  defaultPresetRadii,
  isPresetId,
  parsePresetRadii,
  presetIds,
  presetLabels,
} from './presets';
import { defaultRadiusFrac } from './targets';

describe('presets', () => {
  it('start harder as the radius shrinks, inside the slider range, medium the app default', () => {
    const { easy, medium, hard } = defaultPresetRadii;
    expect(easy).toBeGreaterThan(medium);
    expect(medium).toBeGreaterThan(hard);
    for (const r of [easy, medium, hard]) {
      expect(r).toBeGreaterThanOrEqual(minRadiusFrac);
      expect(r).toBeLessThanOrEqual(maxRadiusFrac);
    }
    expect(medium).toBe(defaultRadiusFrac);
    expect(defaultPreset).toBe('medium');
  });

  it('has a label for every id', () => {
    for (const id of presetIds) expect(presetLabels[id].length).toBeGreaterThan(0);
    expect(new Set(presetIds).size).toBe(3);
  });

  it('knows an id from anything else', () => {
    expect(isPresetId('hard')).toBe(true);
    expect(isPresetId('custom')).toBe(false);
    expect(isPresetId(3)).toBe(false);
  });

  it('keeps a radius in the slider range and falls back for a non-number', () => {
    expect(clampPresetRadius(5, 0.1)).toBe(maxRadiusFrac);
    expect(clampPresetRadius(0, 0.1)).toBe(minRadiusFrac);
    expect(clampPresetRadius('x', 0.1)).toBe(0.1);
    expect(clampPresetRadius(Number.NaN, 0.1)).toBe(0.1);
  });

  it('parses saved radii one by one', () => {
    expect(parsePresetRadii({ easy: 0.2, medium: 'x', hard: 99 })).toEqual({
      easy: 0.2,
      medium: defaultPresetRadii.medium,
      hard: maxRadiusFrac,
    });
    expect(parsePresetRadii(null)).toEqual(defaultPresetRadii);
    expect(parsePresetRadii([1, 2])).toEqual(defaultPresetRadii);
  });
});
