// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast } from './toast';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Toast', () => {
  it('shows the text, then hides it after the time', () => {
    const el = document.createElement('p');
    el.hidden = true;
    const toast = new Toast(el);
    toast.show('Targets set', 1000);
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe('Targets set');
    vi.advanceTimersByTime(1000);
    expect(el.hidden).toBe(true);
  });

  it('a newer message replaces the old one and restarts the time', () => {
    const el = document.createElement('p');
    const toast = new Toast(el);
    toast.show('one', 1000);
    vi.advanceTimersByTime(800);
    toast.show('two', 1000);
    vi.advanceTimersByTime(800);
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe('two');
    vi.advanceTimersByTime(200);
    expect(el.hidden).toBe(true);
  });
});
