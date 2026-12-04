import { IdleReveal } from './idleReveal';

export interface ChromeElements {
  /** The video stage: the cursor hides over it while the controls are away. */
  stage: HTMLElement;
  drawer: HTMLElement;
  transport: HTMLElement;
}

/**
 * Slides the settings drawer and the playback bar in when the mouse moves and out after it has
 * been still (SPEC 6.1). A drag on the canvas does not summon them. The drawer stays while the
 * pointer is over it or a menu in it has focus, so an open menu is not pulled away.
 */
export class ChromeReveal {
  private readonly reveal = new IdleReveal();
  private timer: number | null = null;
  private lastShown: boolean | null = null;

  constructor(private readonly els: ChromeElements) {}

  start(): void {
    const { drawer, transport } = this.els;
    const poke = (): void => {
      this.reveal.poke(performance.now());
      this.update();
    };
    // Only a free mouse: moving with a button down is a drag on the canvas or a slider.
    window.addEventListener('pointermove', (e) => {
      if (e.buttons === 0) poke();
    });
    window.addEventListener('keydown', poke);
    for (const el of [drawer, transport]) {
      let over = false;
      el.addEventListener('pointerenter', () => {
        if (!over) this.reveal.hold();
        over = true;
      });
      el.addEventListener('pointerleave', () => {
        if (over) this.reveal.release(performance.now());
        over = false;
      });
    }
    // A focused menu (open or not) keeps the controls up until it loses focus.
    for (const el of [drawer, transport]) {
      let focused = false;
      el.addEventListener('focusin', (e) => {
        if (e.target instanceof HTMLSelectElement && !focused) {
          this.reveal.hold();
          focused = true;
        }
      });
      el.addEventListener('focusout', () => {
        if (focused) this.reveal.release(performance.now());
        focused = false;
      });
    }
    this.timer = window.setInterval(() => {
      this.update();
    }, 150);
    poke(); // show them once at load, so a new user sees where the settings are
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private update(): void {
    const shown = this.reveal.visible(performance.now());
    if (shown === this.lastShown) return;
    this.lastShown = shown;
    const { stage, drawer, transport } = this.els;
    drawer.classList.toggle('shown', shown);
    transport.classList.toggle('shown', shown);
    document.body.classList.toggle('drawer-shown', shown);
    stage.classList.toggle('idle', !shown);
  }
}
