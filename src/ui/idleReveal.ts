/**
 * When the settings drawer and the playback bar are shown (SPEC 6.1). Pure: no DOM, no timers;
 * the caller passes in `nowMs` and asks. Moving the mouse shows them; they stay for `hideAfterMs`
 * after the last movement, and while something holds them (the pointer over the drawer, a control
 * in it with focus, an open menu).
 */
export class IdleReveal {
  private lastPokeMs = Number.NEGATIVE_INFINITY;
  private holds = 0;

  constructor(private readonly hideAfterMs = 2500) {}

  /** The mouse moved or a key was pressed. */
  poke(nowMs: number): void {
    this.lastPokeMs = nowMs;
  }

  /** Something wants the drawer kept open; call `release` when it is done. Holds nest. */
  hold(): void {
    this.holds++;
  }

  release(nowMs: number): void {
    this.holds = Math.max(0, this.holds - 1);
    this.lastPokeMs = nowMs; // the full delay starts when the hold ends
  }

  /** Shown now? */
  visible(nowMs: number): boolean {
    return this.holds > 0 || nowMs - this.lastPokeMs < this.hideAfterMs;
  }
}
