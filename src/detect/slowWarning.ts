/**
 * The HUD warning for a detector that is too slow to track with. Pure: the caller gives the
 * smoothed round-trip time (wall-clock ms, whole detection from frame to result) and how many
 * rounds that average is made of.
 *
 * The threshold is from measurements on the dev laptop (RTX 3070 Laptop, ball-416, WebGPU): about
 * 33 ms a round plugged in, 110–170 ms on battery on the Silent power plan, where a ball moves
 * ~400 px between detections and the tracker finds no balls (SPEC 5.3 note).
 */

/** A round trip slower than this is too slow to follow a throw. */
export const slowRoundTripMs = 80;

/** The average includes the model's cold first rounds; wait for this many before judging it. */
export const minRoundsForWarning = 15;

/** The warning to show, or null while the detector is fast enough or not yet judged. */
export function slowDetectorWarning(roundTripMs: number, rounds: number): string | null {
  if (!(rounds >= minRoundsForWarning) || !(roundTripMs > slowRoundTripMs)) return null;
  return `detector slow (${roundTripMs.toFixed(0)} ms a round): tracking degrades. Laptop: plug in, use a performance power mode`;
}
