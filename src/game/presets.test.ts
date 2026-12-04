import { describe, expect, it } from 'vitest';
import { defaultRadiusFrac, maxRadiusFrac, minRadiusFrac } from './targets';
import { presetById, presetForRadius, presets } from './presets';

describe('presets', () => {
  it('get harder as the radius shrinks, and all fit the slider range', () => {
    const radii = presets.map((p) => p.radiusFrac);
    expect(radii).toEqual([...radii].sort((a, b) => b - a));
    for (const r of radii) {
      expect(r).toBeGreaterThanOrEqual(minRadiusFrac);
      expect(r).toBeLessThanOrEqual(maxRadiusFrac);
    }
  });

  it('medium is the default radius', () => {
    expect(presetById('medium')?.radiusFrac).toBe(defaultRadiusFrac);
  });

  it('finds a preset from its radius, within a slider step, else custom', () => {
    expect(presetForRadius(0.15)?.id).toBe('easy');
    expect(presetForRadius(0.1)?.id).toBe('medium');
    expect(presetForRadius(0.06)?.id).toBe('hard');
    expect(presetForRadius(0.1 + 1e-9)?.id).toBe('medium');
    expect(presetForRadius(0.12)).toBeNull();
    expect(presetForRadius(Number.NaN)).toBeNull();
  });

  it('has unique ids, and every preset is found from its own radius', () => {
    expect(new Set(presets.map((p) => p.id)).size).toBe(presets.length);
    for (const p of presets) expect(presetForRadius(p.radiusFrac)).toBe(p);
  });

  it('calls the in-between slider steps and just over half a step away custom', () => {
    expect(presetForRadius(0.065)).toBeNull();
    expect(presetForRadius(0.055)).toBeNull();
    expect(presetForRadius(0.103)).toBeNull();
    expect(presetForRadius(0.097)).toBeNull();
  });

  it('looks a preset up by id', () => {
    expect(presetById('hard')?.label).toBe('Hard');
    expect(presetById('nope')).toBeNull();
  });
});
