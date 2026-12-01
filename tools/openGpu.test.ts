import { describe, expect, it } from 'vitest';
import { chromeArgs, chromeCandidates, pageUrl } from './openGpu';

describe('openGpu', () => {
  it('looks for Chrome in the usual Windows folders, skipping unset ones', () => {
    const env = {
      PROGRAMFILES: 'C:\\Program Files',
      LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
    };
    expect(chromeCandidates(env, 'win32')).toEqual([
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
    ]);
  });

  it('forces the high-performance GPU in a separate profile and app window', () => {
    const args = chromeArgs('http://localhost:5173/', 'C:\\p');
    expect(args).toContain('--force_high_performance_gpu');
    expect(args).toContain('--user-data-dir=C:\\p');
    expect(args.at(-1)).toBe('--app=http://localhost:5173/');
  });

  it('opens the given page on the dev server', () => {
    const server = 'http://localhost:5173/';
    expect(pageUrl(server, undefined)).toBe(server);
    expect(pageUrl('http://h/app', 'benchmark.html')).toBe('http://h/app/benchmark.html');
    expect(pageUrl(server, 'benchmark.html')).toBe('http://localhost:5173/benchmark.html');
    expect(pageUrl(server, '/labeler.html')).toBe('http://localhost:5173/labeler.html');
    expect(pageUrl(server, '?clip=/fixtures-private/a.mp4')).toBe(
      'http://localhost:5173/?clip=/fixtures-private/a.mp4',
    );
  });
});
