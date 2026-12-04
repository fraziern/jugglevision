// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud } from './hud';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Hud', () => {
  it('renders aligned label/value lines on the refresh interval, not on set()', () => {
    const el = document.createElement('pre');
    const hud = new Hud(el, 250);
    hud.set('capture', '59.7 fps');
    hud.set('t', '1.000 s');
    expect(el.textContent).toBe('');
    vi.advanceTimersByTime(250);
    expect(el.textContent).toBe('capture  59.7 fps\nt        1.000 s');
    expect(el.hidden).toBe(false);
    hud.destroy();
  });

  it('delete() removes one line on the next refresh', () => {
    const el = document.createElement('pre');
    const hud = new Hud(el, 250);
    hud.set('a', '1');
    hud.set('warning', 'slow');
    vi.advanceTimersByTime(250);
    expect(el.textContent).toContain('warning');
    hud.delete('warning');
    hud.delete('never set'); // harmless
    vi.advanceTimersByTime(250);
    expect(el.textContent).toBe('a  1');
    hud.destroy();
  });

  it('clear() empties and hides it immediately', () => {
    const el = document.createElement('pre');
    const hud = new Hud(el, 250);
    hud.set('frame', '#1');
    vi.advanceTimersByTime(250);
    hud.clear();
    expect(el.textContent).toBe('');
    expect(el.hidden).toBe(true);
    hud.destroy();
  });
});

describe('Hud visibility', () => {
  it('stays hidden while switched off, even with lines, and shows when switched on', () => {
    const el = document.createElement('pre');
    const hud = new Hud(el, 250);
    hud.setVisible(false);
    hud.set('a', '1');
    vi.advanceTimersByTime(250);
    expect(el.hidden).toBe(true);
    expect(el.textContent).toBe('a  1'); // still updating underneath
    hud.setVisible(true);
    expect(el.hidden).toBe(false);
    hud.destroy();
  });

  it('stays hidden when switched on with nothing to show', () => {
    const el = document.createElement('pre');
    const hud = new Hud(el, 250);
    hud.setVisible(true);
    expect(el.hidden).toBe(true);
    hud.destroy();
  });
});
