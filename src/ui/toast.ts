/**
 * A short message near the bottom of the stage (SPEC 6.1), for results the settings drawer would
 * hide by the time they are read ("Targets set from 62 throws").
 */
export class Toast {
  private timer: number | null = null;

  constructor(private readonly el: HTMLElement) {}

  show(text: string, ms = 3200): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.el.textContent = text;
    this.el.hidden = false;
    this.timer = window.setTimeout(() => {
      this.el.hidden = true;
      this.timer = null;
    }, ms);
  }
}
