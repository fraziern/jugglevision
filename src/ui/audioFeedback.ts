import { toneFrequencyHz } from '../game/feedback';

/** How long a hit tone lasts, in seconds. */
const toneSec = 0.14;

/**
 * The hit tone (WebAudio). Browsers keep audio off until the page has had a user gesture, so the
 * context is made in `unlock()`, which main.ts calls from the first click or key press; until
 * then, and while `enabled` is false, `playHit` does nothing. A miss makes no sound.
 */
export class AudioFeedback {
  enabled = true;
  private ctx: AudioContext | null = null;

  /** Call from a user gesture. Safe to call again. */
  unlock(): void {
    if (this.ctx === null) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      } catch {
        return; // no WebAudio: stay silent
      }
    }
    // 'suspended' before the first gesture; Safari also says 'interrupted' after a call or a tab switch.
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  /** A short tone whose pitch rises with the score. */
  playHit(score: number): void {
    this.blip(toneFrequencyHz(score));
  }

  /** A countdown beep: a plain one each second, a higher one when the countdown ends (SPEC 5.2). */
  playTick(final: boolean): void {
    this.blip(final ? 1320 : 660);
  }

  /** One of the beeps counting down the last seconds of a round (SPEC 5.4). */
  playCountdownBeep(): void {
    this.blip(1320, 0.9);
  }

  /** The longer beep that ends a round (SPEC 5.4). */
  playEnd(): void {
    this.blip(1320, 1.8);
  }

  private blip(frequencyHz: number, durationSec = toneSec): void {
    const ctx = this.ctx;
    if (!this.enabled || ctx?.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequencyHz;
    // A quick attack and a decay, so it is a blip and not a click.
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }
}
