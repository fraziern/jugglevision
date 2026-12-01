import { describe, expect, it } from 'vitest';
import { trackColor } from './trackOverlay';

describe('trackColor', () => {
  it('is stable per ID and differs between neighboring IDs', () => {
    expect(trackColor(3)).toBe(trackColor(3));
    const colors = new Set([1, 2, 3, 4, 5, 6].map(trackColor));
    expect(colors.size).toBe(6);
  });
});
