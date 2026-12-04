import { describe, expect, it } from 'vitest';
import { defaultSettings, parseSettings, serializeSettings, type Settings } from './settings';

const full: Settings = {
  version: 1,
  mirror: false,
  source: 'camera',
  boxVisible: true,
  targetsVisible: true,
  box: { x1: 100, y1: 50, x2: 900, y2: 600, frameWidthPx: 1280, frameHeightPx: 720 },
  target: { xFrac: 0.6, yFrac: 0.1 },
  radiusFrac: 0.15,
  trailFadeSec: 45,
};

describe('settings', () => {
  it('round-trips', () => {
    expect(parseSettings(serializeSettings(full))).toEqual(full);
  });

  it('gives the defaults for nothing, bad JSON, another version or a non-object', () => {
    expect(parseSettings(null)).toEqual(defaultSettings);
    expect(parseSettings('{oops')).toEqual(defaultSettings);
    expect(parseSettings(JSON.stringify({ ...full, version: 2 }))).toEqual(defaultSettings);
    expect(parseSettings('[1,2]')).toEqual(defaultSettings);
    expect(parseSettings('null')).toEqual(defaultSettings);
  });

  it('keeps the good fields when others are wrong', () => {
    const got = parseSettings(
      JSON.stringify({ ...full, mirror: 'yes', box: { x1: 1 }, target: { xFrac: 'a', yFrac: 1 } }),
    );
    expect(got.mirror).toBe(true); // the default
    expect(got.box).toBeNull();
    expect(got.target).toBeNull();
    expect(got.source).toBe('camera');
    expect(got.radiusFrac).toBe(0.15);
  });

  it('rejects a box with a missing or non-positive frame or a non-finite number', () => {
    for (const box of [
      { ...full.box, frameWidthPx: 0 },
      { ...full.box, frameHeightPx: -1 },
      { ...full.box, x2: null },
      { ...full.box, y1: 'top' },
    ]) {
      expect(parseSettings(JSON.stringify({ ...full, box })).box).toBeNull();
    }
  });

  it('drops a target that is not finite or absurdly far away', () => {
    for (const target of [
      { xFrac: Infinity, yFrac: 0 },
      { xFrac: -1, yFrac: 0 },
      { xFrac: 1e9, yFrac: 0 },
      { xFrac: 0.5, yFrac: -1e9 },
    ]) {
      expect(parseSettings(JSON.stringify({ ...full, target })).target).toBeNull();
    }
    expect(
      parseSettings(JSON.stringify({ ...full, target: { xFrac: 0.5, yFrac: -0.2 } })).target,
    ).not.toBeNull();
  });

  it('keeps a saved target when there is no box', () => {
    expect(parseSettings(serializeSettings({ ...full, box: null })).target).toEqual(full.target);
  });

  it('keeps the trail fade in range', () => {
    expect(parseSettings(JSON.stringify({ ...full, trailFadeSec: 1 })).trailFadeSec).toBe(5);
    expect(parseSettings(JSON.stringify({ ...full, trailFadeSec: 999 })).trailFadeSec).toBe(120);
    expect(parseSettings(JSON.stringify({ ...full, trailFadeSec: 'x' })).trailFadeSec).toBe(30);
  });

  it('keeps the radius in the slider range and takes an unknown source as none', () => {
    expect(parseSettings(JSON.stringify({ ...full, radiusFrac: 5 })).radiusFrac).toBe(0.25);
    expect(parseSettings(JSON.stringify({ ...full, radiusFrac: 0 })).radiusFrac).toBe(0.02);
    expect(parseSettings(JSON.stringify({ ...full, radiusFrac: 'x' })).radiusFrac).toBe(0.1);
    expect(parseSettings(JSON.stringify({ ...full, source: 'tv' })).source).toBeNull();
  });
});
