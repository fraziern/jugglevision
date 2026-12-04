import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../game/settings';
import { loadSettings, saveSettings, settingsKey } from './settingsStore';

describe('settingsStore', () => {
  it('saves and loads through a storage', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    saveSettings({ ...defaultSettings, mirror: false, difficulty: 'easy' }, storage);
    expect(data.has(settingsKey)).toBe(true);
    expect(loadSettings(storage)).toMatchObject({ mirror: false, difficulty: 'easy' });
  });

  it('does not fail when the storage throws or is missing', () => {
    const broken = {
      getItem: (): string => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('full');
      },
    };
    expect(loadSettings(broken)).toEqual(defaultSettings);
    expect(() => {
      saveSettings(defaultSettings, broken);
    }).not.toThrow();
    expect(loadSettings(null)).toEqual(defaultSettings);
    expect(() => {
      saveSettings(defaultSettings, null);
    }).not.toThrow();
  });
});
