import { parseSettings, serializeSettings, type Settings } from '../game/settings';

export const settingsKey = 'juggle-targets.settings';

/** The saved setup, or the defaults; storage that is missing or refuses to read is not an error. */
export function loadSettings(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Settings {
  try {
    return parseSettings(storage?.getItem(settingsKey) ?? null);
  } catch {
    return parseSettings(null);
  }
}

/** Writes the setup; a full or blocked storage (private mode) is ignored. */
export function saveSettings(
  settings: Settings,
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): void {
  try {
    storage?.setItem(settingsKey, serializeSettings(settings));
  } catch {
    // Not saving only means the next load starts from the defaults.
  }
}

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null; // access itself can throw when storage is blocked
  }
}
