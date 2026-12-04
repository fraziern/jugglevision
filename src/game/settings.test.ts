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
  difficulty: 'hard',
  presetRadii: { easy: 0.2, medium: 0.12, hard: 0.05 },
  trailStyle: 4,
  drillSec: 90,
  scoreMode: 'hits',
  hudVisible: true,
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
    expect(got.presetRadii).toEqual(full.presetRadii);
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

  it('keeps each preset radius in the slider range on its own, and an unknown source as none', () => {
    const got = parseSettings(
      JSON.stringify({ ...full, presetRadii: { easy: 5, medium: 0, hard: 'x' } }),
    );
    expect(got.presetRadii).toEqual({ easy: 0.25, medium: 0.02, hard: 0.06 });
    expect(parseSettings(JSON.stringify({ ...full, source: 'tv' })).source).toBeNull();
  });

  it('takes an unknown difficulty as medium', () => {
    expect(parseSettings(JSON.stringify({ ...full, difficulty: 'custom' })).difficulty).toBe(
      'medium',
    );
  });

  it('a legacy radius that is out of range is clamped, and a non-number one is ignored', () => {
    const legacy = (radiusFrac: unknown): Record<string, unknown> => {
      const old: Record<string, unknown> = { ...full, radiusFrac };
      delete old.presetRadii;
      return old;
    };
    expect(parseSettings(JSON.stringify(legacy(9))).presetRadii.medium).toBe(0.25);
    expect(parseSettings(JSON.stringify(legacy('x'))).presetRadii.medium).toBe(0.1);
    expect(parseSettings(JSON.stringify(legacy(null))).presetRadii.medium).toBe(0.1);
  });

  it('keeps a trail look 0-5 and takes anything else as the default', () => {
    expect(parseSettings(serializeSettings(full)).trailStyle).toBe(4);
    expect(parseSettings(JSON.stringify({ ...full, trailStyle: 0 })).trailStyle).toBe(0);
    expect(parseSettings(JSON.stringify({ ...full, trailStyle: 9 })).trailStyle).toBe(2);
    expect(parseSettings(JSON.stringify({ ...full, trailStyle: '3' })).trailStyle).toBe(2);
    const old: Record<string, unknown> = { ...full };
    delete old.trailStyle;
    expect(parseSettings(JSON.stringify(old)).trailStyle).toBe(2);
  });

  it('keeps a drill length on offer and defaults to 60 s otherwise', () => {
    expect(parseSettings(serializeSettings(full)).drillSec).toBe(90);
    expect(parseSettings(JSON.stringify({ ...full, drillSec: 45 })).drillSec).toBe(60);
    expect(parseSettings(JSON.stringify({ ...full, drillSec: 0 })).drillSec).toBe(0);
    const old: Record<string, unknown> = { ...full };
    delete old.drillSec;
    expect(parseSettings(JSON.stringify(old)).drillSec).toBe(60);
  });

  it('takes an unknown or missing score mode as points', () => {
    expect(parseSettings(JSON.stringify({ ...full, scoreMode: 'x' })).scoreMode).toBe('points');
    const old: Record<string, unknown> = { ...full };
    delete old.scoreMode;
    expect(parseSettings(JSON.stringify(old)).scoreMode).toBe('points');
    expect(parseSettings(serializeSettings(full)).scoreMode).toBe('hits');
  });

  it('keeps the tracker HUD off unless a save says true', () => {
    expect(defaultSettings.hudVisible).toBe(false);
    expect(parseSettings(JSON.stringify({ ...full, hudVisible: 'yes' })).hudVisible).toBe(false);
    const old: Record<string, unknown> = { ...full };
    delete old.hudVisible; // saved before the switch existed
    expect(parseSettings(JSON.stringify(old)).hudVisible).toBe(false);
    expect(parseSettings(serializeSettings(full)).hudVisible).toBe(true);
  });

  it('parsing does not change the shared defaults', () => {
    const got = parseSettings(null);
    expect(got.presetRadii).toEqual({ easy: 0.15, medium: 0.1, hard: 0.06 });
    expect(
      parseSettings(JSON.stringify({ ...full, presetRadii: { easy: 0.2 } })).presetRadii.easy,
    ).toBe(0.2);
    expect(parseSettings(null).presetRadii.easy).toBe(0.15);
  });

  it('reads a setup saved before presets had memory: its one radius becomes medium', () => {
    const old: Record<string, unknown> = { ...full, radiusFrac: 0.13 };
    delete old.presetRadii;
    delete old.difficulty;
    const got = parseSettings(JSON.stringify(old));
    expect(got.presetRadii).toEqual({ easy: 0.15, medium: 0.13, hard: 0.06 });
    expect(got.difficulty).toBe('medium');
  });
});
