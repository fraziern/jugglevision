import { describe, expect, it } from 'vitest';
import { maxRadiusFrac, minRadiusFrac } from './targets';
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

  it('medium is the default radius', async () => {
    const { defaultRadiusFrac } = await import('./targets');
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

  it('looks a preset up by id', () => {
    expect(presetById('hard')?.label).toBe('Hard');
    expect(presetById('nope')).toBeNull();
  });
});
