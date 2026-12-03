import { describe, expect, it } from 'vitest';
import { clipStem, isAllowedRequest, isClipName, parseRoute } from './labelerPlugin';

describe('labelerPlugin request checks', () => {
  it('accepts plain clip names only', () => {
    expect(isClipName('20261130_A1_lights-on_01.mp4')).toBe(true);
    expect(isClipName('clip.MOV')).toBe(true);
    for (const bad of [
      '../secret.mp4',
      'a/b.mp4',
      'a\\b.mp4',
      '.hidden.mp4',
      'x.txt',
      'a..mp4',
      'clip.webm',
    ]) {
      expect(isClipName(bad), bad).toBe(false);
    }
  });

  it('parses routes and rejects traversal, even URL-encoded', () => {
    expect(parseRoute('clips')).toEqual({ kind: 'clips' });
    expect(parseRoute('labels/a.mp4')).toEqual({ kind: 'labels', clip: 'a.mp4' });
    expect(parseRoute('frame/a.mp4/0001234568')).toEqual({
      kind: 'frame',
      clip: 'a.mp4',
      key: '0001234568',
    });
    expect(parseRoute('peaks/a.mp4')).toEqual({ kind: 'peaks', clip: 'a.mp4' });
    expect(parseRoute('peaks/..%2Fa.mp4')).toBeNull();
    expect(parseRoute('peaks/a.mp4/extra')).toBeNull();
    expect(parseRoute('peaks/a.txt')).toBeNull();
    expect(parseRoute('labels/..%2Fa.mp4')).toBeNull();
    expect(parseRoute('labels/a%5Cb.mp4')).toBeNull();
    expect(parseRoute('frame/a.mp4/..')).toBeNull();
    expect(parseRoute('frame/a.mp4/123')).toBeNull();
    expect(parseRoute('labels/%E0%A4%A')).toBeNull(); // malformed escape
    expect(parseRoute('labels/a.mp4/extra')).toBeNull();
  });

  it('only allows same-origin requests from loopback with the labeler header', () => {
    const ok = { 'sec-fetch-site': 'same-origin', 'x-labeler': '1' };
    expect(isAllowedRequest({ headers: ok, remoteAddress: '127.0.0.1' })).toBe(true);
    expect(isAllowedRequest({ headers: ok, remoteAddress: '::1' })).toBe(true);
    expect(isAllowedRequest({ headers: ok, remoteAddress: '::ffff:127.0.0.1' })).toBe(true);
    expect(isAllowedRequest({ headers: ok, remoteAddress: '192.168.1.5' })).toBe(false);
    expect(
      isAllowedRequest({
        headers: { ...ok, 'sec-fetch-site': 'cross-site' },
        remoteAddress: '127.0.0.1',
      }),
    ).toBe(false);
    expect(
      isAllowedRequest({ headers: { 'sec-fetch-site': 'same-origin' }, remoteAddress: '::1' }),
    ).toBe(false);
  });

  it('clipStem drops the extension', () => {
    expect(clipStem('20261130_A1_lights-on_01.mp4')).toBe('20261130_A1_lights-on_01');
  });
});
