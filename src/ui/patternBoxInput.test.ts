import { describe, expect, it } from 'vitest';
import { clientToVideo, cursorFor } from './patternBoxInput';

const rect = { left: 10, top: 20, width: 320, height: 180 }; // a 640×360 video at half size

describe('clientToVideo', () => {
  it('undoes the CSS scale', () => {
    expect(clientToVideo(10 + 160, 20 + 90, rect, 640, 360, false)).toEqual({
      xPx: 320,
      yPx: 180,
    });
    expect(clientToVideo(10, 20, rect, 640, 360, false)).toEqual({ xPx: 0, yPx: 0 });
  });

  it('undoes the display mirror in x only', () => {
    // 20 px from the display's left edge is 40 video px, which is 600 in unmirrored video space.
    expect(clientToVideo(10 + 20, 20 + 45, rect, 640, 360, true)).toEqual({ xPx: 600, yPx: 90 });
  });
});

describe('cursorFor', () => {
  it('draws with a crosshair over empty space', () => {
    expect(cursorFor(null, false)).toBe('crosshair');
  });

  it('flips the diagonal cursors, and only the diagonals, when mirrored', () => {
    expect(cursorFor('ne', false)).toBe('nesw-resize');
    expect(cursorFor('ne', true)).toBe('nwse-resize');
    expect(cursorFor('sw', true)).toBe('nwse-resize');
    expect(cursorFor('nw', true)).toBe('nesw-resize');
    expect(cursorFor('e', true)).toBe('ew-resize');
    expect(cursorFor('n', true)).toBe('ns-resize');
    expect(cursorFor('move', true)).toBe('move');
  });
});
