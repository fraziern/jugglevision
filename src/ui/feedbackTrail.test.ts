import { describe, expect, it } from 'vitest';
import type { Track } from '../track/trackManager';
import { drawFeedbackTrails } from './feedbackTrail';

/** A canvas context that records which calls were made and lets state be assigned freely. */
function fakeContext(): {
  ctx: CanvasRenderingContext2D;
  calls: string[];
  state: Record<string, unknown>;
} {
  const calls: string[] = [];
  const state: Record<string, unknown> = { globalCompositeOperation: 'source-over' };
  const ctx = new Proxy(state, {
    get: (target, prop: string) => {
      if (prop in target) return target[prop];
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => undefined });
      return () => {
        calls.push(prop);
      };
    },
    set: (target, prop: string, value) => {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, state };
}

const flying = (over: Partial<Track> = {}): Track => ({
  id: 1,
  status: 'active',
  classId: 0,
  xPx: 500,
  yPx: 100,
  vxPxPerS: 0,
  vyPxPerS: -900,
  color: { hueDeg: 30, saturation: 1, value: 1 } as Track['color'],
  sinceRestart: 5,
  hits: 10,
  missedRounds: 0,
  coastSec: 0,
  trail: Array.from({ length: 30 }, (_, i) => ({ tSec: i * 0.01, xPx: 500, yPx: 400 - i * 10 })),
  sizePx: 40,
  ...over,
});

const view = { widthPx: 1280, heightPx: 720, mirrored: false };

describe('drawFeedbackTrails', () => {
  it('draws nothing for off, held, unconfirmed and coasting tracks', () => {
    const { ctx, calls } = fakeContext();
    drawFeedbackTrails(ctx, view, [flying()], 0);
    drawFeedbackTrails(
      ctx,
      view,
      [flying({ status: 'dormant' }), flying({ status: 'tentative' })],
      2,
    );
    drawFeedbackTrails(ctx, view, [flying({ coastSec: 0.5 })], 2);
    expect(calls.filter((c) => c === 'fill')).toEqual([]);
  });

  it('draws something for a ball in flight in each look, and leaves the blend mode normal', () => {
    for (const style of [1, 2, 3, 4, 5] as const) {
      const { ctx, calls, state } = fakeContext();
      drawFeedbackTrails(ctx, view, [flying()], style);
      expect(calls).toContain('fill');
      expect(state['globalCompositeOperation']).toBe('source-over');
    }
  });
});
