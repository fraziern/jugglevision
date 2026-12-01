/**
 * `npm run open:gpu`: opens the app in its own Chrome window on the high-performance GPU.
 *
 * Chrome on Windows ignores a page's WebGPU powerPreference, so a laptop's integrated GPU
 * runs the detector unless Chrome is told otherwise. --force_high_performance_gpu does that
 * for this window only; its own --user-data-dir keeps an already-open Chrome from taking
 * over the launch (and ignoring the flag). Uses the running dev server if there is one,
 * else starts it here (Ctrl+C stops it). Dev convenience only: nothing here is deployed.
 *
 * The window is an app window (--app: no tabs or URL bar), so pass the page to open:
 *   npm run open:gpu                       the app
 *   npm run open:gpu -- benchmark.html     the detector benchmark
 *   npm run open:gpu -- labeler.html       the ball labeler
 *   npm run open:gpu -- "?clip=/fixtures-private/<clip>.mp4"
 *
 * Env: CHROME (path to chrome.exe or another Chromium browser), JUGGLE_URL (dev server,
 * default http://localhost:5173/).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultUrl = 'http://localhost:5173/';

/** Where Chrome usually lives, most likely first. */
export function chromeCandidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA];
    return roots
      .filter((r): r is string => r !== undefined && r !== '')
      .map((r) => path.win32.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  if (platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'];
}

/** The page to open: `page` (a path or ?query) on the dev server, or the server's root. */
export function pageUrl(serverUrl: string, page: string | undefined): string {
  const base = serverUrl.endsWith('/') ? serverUrl : `${serverUrl}/`; // keep a JUGGLE_URL path
  if (page === undefined || page === '') return base;
  return new URL(page.replace(/^\/+/, ''), base).href;
}

/** Chrome arguments: high-performance GPU, a separate profile, the app in its own window. */
export function chromeArgs(url: string, profileDir: string): string[] {
  return [
    '--force_high_performance_gpu',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    `--app=${url}`,
  ];
}

/** True if `url` answers with this app's page (not some other server on the port). */
async function appIsServed(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes('<title>Juggle Targets</title>');
  } catch {
    return false;
  }
}

async function main(): Promise<number> {
  const chrome =
    process.env.CHROME ??
    chromeCandidates(process.env, process.platform).find((p) => existsSync(p));
  if (chrome === undefined || !existsSync(chrome)) {
    console.error('Chrome not found; set CHROME to the path of chrome.exe (or another Chromium).');
    return 1;
  }

  let url = process.env.JUGGLE_URL ?? defaultUrl;
  if (await appIsServed(url)) {
    console.log(`Using the dev server at ${url}`);
  } else {
    const { createServer } = await import('vite');
    const server = await createServer();
    await server.listen();
    server.printUrls();
    url = server.resolvedUrls?.local[0] ?? url;
    console.log('Dev server started here; Ctrl+C stops it.');
  }

  url = pageUrl(url, process.argv[2]);
  const home = process.env.LOCALAPPDATA ?? process.env.HOME ?? '.';
  const profileDir = path.join(home, 'juggle-horse-chrome');
  const child = spawn(chrome, chromeArgs(url, profileDir), { detached: true, stdio: 'ignore' });
  child.unref();
  console.log(`Opened ${url} in Chrome on the high-performance GPU (profile: ${profileDir}).`);
  console.log("Check the HUD's detector line names the discrete GPU (e.g. nvidia).");
  return 0;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}
