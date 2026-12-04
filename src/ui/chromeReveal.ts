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
    // Only Tab brings the controls up (a keyboard user's way in); other keys, like H, leave them be.
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') poke();
    });
    // A press on the canvas starts a drag: keep the cursor from vanishing under it.
    window.addEventListener('pointerdown', poke);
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
    // A focused control (a menu, a switch reached by Tab) keeps the controls up until focus leaves.
    for (const el of [drawer, transport]) {
      let focused = false;
      el.addEventListener('focusin', () => {
        if (!focused) this.reveal.hold();
        focused = true;
      });
      el.addEventListener('focusout', (e) => {
        if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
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
    // Hidden controls are out of the Tab order (the CSS delays this until the slide ends).
    drawer.inert = !shown;
    transport.inert = !shown;
    stage.classList.toggle('idle', !shown);
  }
}
