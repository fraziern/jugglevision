import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatVersion, gitVersion, gitVersionPlugin } from './gitVersion';

describe('formatVersion', () => {
  it('is the short hash, marked when the tree is dirty', () => {
    expect(formatVersion('7928150', false)).toBe('7928150');
    expect(formatVersion('7928150\n', true)).toBe('7928150+dirty');
  });

  it('is unknown without a usable hash (no git, no repo, garbage)', () => {
    expect(formatVersion(null, false)).toBe('unknown');
    expect(formatVersion('', true)).toBe('unknown');
    expect(formatVersion('fatal: not a git repository', false)).toBe('unknown');
  });
});

describe('gitVersion', () => {
  it('names a commit in this repo, and is unknown outside any repo', () => {
    expect(gitVersion(path.resolve(import.meta.dirname, '..'))).toMatch(
      /^[0-9a-f]{4,40}(\+dirty)?$/,
    );
    expect(gitVersion(path.parse(process.cwd()).root)).toBe('unknown');
  });
});

describe('gitVersionPlugin', () => {
  it('serves the virtual module with the version as its default export', () => {
    const plugin = gitVersionPlugin(path.resolve(import.meta.dirname, '..'));
    const resolve = plugin.resolveId as (id: string) => string | null;
    const load = plugin.load as (id: string) => string | null;
    const id = resolve('virtual:git-version');
    expect(id).not.toBeNull();
    expect(resolve('something-else')).toBeNull();
    expect(load(id ?? '')).toMatch(/^export default "[0-9a-f]{4,40}(\+dirty)?";$/);
    expect(load('other')).toBeNull();
  });
});
