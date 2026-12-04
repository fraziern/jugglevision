/**
 * The timed drill (SPEC 5.4). Pure: the clock itself is a `Countdown` (game/practice.ts); this
 * holds the round lengths on offer and the clock text.
 */

/** Round lengths in seconds; 0 is no round (scoring runs until stopped). */
export const drillLengthsSec: readonly number[] = [0, 30, 60, 90, 120, 180];
export const defaultDrillSec = 60;

/** A saved or typed length when it is one on offer, else the default. */
export function parseDrillSec(v: unknown): number {
  return typeof v === 'number' && drillLengthsSec.includes(v) ? v : defaultDrillSec;
}

/** Seconds as `m:ss` (`1:05`); a negative or non-finite value is `0:00`. */
export function formatClock(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : 0;
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
}

/** The label of a round length in the menu. */
export function drillLabel(seconds: number): string {
  if (seconds === 0) return 'Untimed';
  return seconds % 60 === 0 ? `${String(seconds / 60)} min` : `${String(seconds)} s`;
}
