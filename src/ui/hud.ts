/**
 * Small text overlay for live numbers (fps, timings). Values are set freely each frame;
 * the DOM is only touched every `refreshMs` to keep layout cost off the frame path.
 */
export class Hud {
  private readonly values = new Map<string, string>();
  private dirty = false;
  private visible = true;
  private readonly timerId: number;

  constructor(
    private readonly el: HTMLElement,
    refreshMs = 250,
  ) {
    this.timerId = window.setInterval(() => {
      this.render();
    }, refreshMs);
  }

  set(label: string, value: string): void {
    if (this.values.get(label) !== value) {
      this.values.set(label, value);
      this.dirty = true;
    }
  }

  /** Removes a line (a warning that no longer applies). */
  delete(label: string): void {
    if (this.values.delete(label)) this.dirty = true;
  }

  has(label: string): boolean {
    return this.values.has(label);
  }

  /** Shows or hides the whole panel (the tracker HUD switch); the numbers keep updating. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    this.el.hidden = !visible || this.values.size === 0;
  }

  clear(): void {
    this.values.clear();
    this.dirty = true;
    this.render();
  }

  destroy(): void {
    window.clearInterval(this.timerId);
  }

  private render(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const width = Math.max(0, ...[...this.values.keys()].map((label) => label.length));
    this.el.textContent = [...this.values]
      .map(([label, value]) => `${label.padEnd(width)}  ${value}`)
      .join('\n');
    this.el.hidden = !this.visible || this.values.size === 0;
  }
}
