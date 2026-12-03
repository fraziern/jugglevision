/**
 * The app's version string for the HUD: the short git commit, with `+dirty` when tracked files
 * have uncommitted changes. Served to the page as the virtual module `virtual:git-version`, which
 * is read when the module is loaded (a dev reload, a build), so the dev server shows the commit
 * at the time of the reload, not the one it started on.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Plugin } from 'vite';

/** `a1b2c3d`, `a1b2c3d+dirty`, or `unknown` when there is no commit to name (no git, no repo). */
export function formatVersion(shortHash: string | null, dirty: boolean): string {
  const hash = shortHash?.trim() ?? '';
  if (!/^[0-9a-f]{4,40}$/.test(hash)) return 'unknown';
  return dirty ? `${hash}+dirty` : hash;
}

function git(root: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

export function gitVersion(root: string): string {
  const hash = git(root, ['rev-parse', '--short', 'HEAD']);
  // Untracked files (fixtures, screenshots) do not make the code differ from the commit.
  const status = git(root, ['status', '--porcelain', '--untracked-files=no']);
  return formatVersion(hash, status !== null && status.trim() !== '');
}

const virtualId = 'virtual:git-version';
const resolvedId = `\0${virtualId}`;

export function gitVersionPlugin(root: string): Plugin {
  return {
    name: 'git-version',
    resolveId: (id) => (id === virtualId ? resolvedId : null),
    load: (id) =>
      id === resolvedId ? `export default ${JSON.stringify(gitVersion(root))};` : null,
    configureServer(server) {
      // A commit or an edit changes the answer: forget the module so the next load asks git again.
      server.watcher.add(path.join(root, '.git', 'logs', 'HEAD'));
      const forget = (): void => {
        const mod = server.moduleGraph.getModuleById(resolvedId);
        if (mod !== undefined) server.moduleGraph.invalidateModule(mod);
      };
      server.watcher.on('change', forget).on('add', forget).on('unlink', forget);
    },
  };
}
