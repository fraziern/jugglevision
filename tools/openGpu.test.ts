import { describe, expect, it } from 'vitest';
import { chromeArgs, chromeCandidates } from './openGpu';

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
});
