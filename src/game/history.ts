/**
 * Session history (SPEC 5.6): one record per finished round, kept locally. Pure: no DOM, no
 * storage; `ui/historyStore.ts` reads and writes the text. The wall-clock time (`endedAtMs`) only
 * labels a record; no physics uses it. A bad save gives an empty history, never an error.
 */
import { isPresetId, type PresetId } from './presets';

export const historyVersion = 1;
/** The most rounds kept; the oldest are dropped. */
export const maxRecords = 200;

export interface RoundRecord {
  /** When the round ended: `Date.now()`, ms since the epoch. */
  endedAtMs: number;
  /** How long it ran, in seconds. */
  durationSec: number;
  /** The length it was set to, 0 for an untimed run. */
  plannedSec: number;
  difficulty: PresetId;
  points: number;
  hits: number;
  throws: number;
  bestStreak: number;
}

export interface HistoryFile {
  version: typeof historyVersion;
  records: RoundRecord[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parseRecord(v: unknown): RoundRecord | null {
  if (!isRecord(v)) return null;
  const { endedAtMs, durationSec, plannedSec, difficulty, points, hits, throws, bestStreak } = v;
  if (!count(endedAtMs) || !count(durationSec) || !count(plannedSec)) return null;
  if (!isPresetId(difficulty)) return null;
  if (!count(points) || !count(hits) || !count(throws) || !count(bestStreak)) return null;
  if (hits > throws) return null;
  return { endedAtMs, durationSec, plannedSec, difficulty, points, hits, throws, bestStreak };
}

/** The saved rounds, oldest first. Unreadable text, another version or a bad record is skipped. */
export function parseHistory(text: string | null): RoundRecord[] {
  if (text === null) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isRecord(raw) || raw.version !== historyVersion || !Array.isArray(raw.records)) return [];
  const records: RoundRecord[] = [];
  for (const item of raw.records as unknown[]) {
    const record = parseRecord(item);
    if (record !== null) records.push(record);
  }
  return records.slice(-maxRecords);
}

export function serializeHistory(records: readonly RoundRecord[]): string {
  const file: HistoryFile = { version: historyVersion, records: records.slice(-maxRecords) };
  return JSON.stringify(file);
}

/** A new list with the round added at the end (the newest), the oldest dropped past the limit. */
export function addRecord(records: readonly RoundRecord[], record: RoundRecord): RoundRecord[] {
  return [...records, record].slice(-maxRecords);
}

/** hits / throws in 0–1, or null before the first throw. */
export function accuracyOf(record: RoundRecord): number | null {
  return record.throws > 0 ? record.hits / record.throws : null;
}

/** The mean of the values, or null for none. */
function mean(values: readonly number[]): number | null {
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** How many of the newest rounds make the "recent" side of the trend, and as many before them. */
export const trendWindow = 5;

export interface HistorySummary {
  rounds: number;
  bestPoints: number;
  /** Mean points per round over all of them. */
  meanPoints: number;
  /** Mean accuracy (0–1) over the rounds that had throws; null if none did. */
  meanAccuracy: number | null;
  /** Mean points of the newest `trendWindow` rounds. */
  recentPoints: number;
  /** Recent mean points minus the mean of the `trendWindow` rounds before them; null until there are more than `trendWindow` rounds. */
  pointsTrend: number | null;
}

/** The totals and trend over the rounds (oldest first); null for none. */
export function summarizeHistory(records: readonly RoundRecord[]): HistorySummary | null {
  if (records.length === 0) return null;
  const points = records.map((r) => r.points);
  const accuracies = records.map(accuracyOf).filter((a): a is number => a !== null);
  const recent = points.slice(-trendWindow);
  const before = points.slice(-2 * trendWindow, -trendWindow);
  const beforeMean = mean(before);
  const recentMean = mean(recent) ?? 0;
  return {
    rounds: records.length,
    bestPoints: Math.max(...points),
    meanPoints: mean(points) ?? 0,
    meanAccuracy: mean(accuracies),
    recentPoints: recentMean,
    pointsTrend: beforeMean === null ? null : recentMean - beforeMean,
  };
}
