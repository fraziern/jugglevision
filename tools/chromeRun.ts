/**
 * Dev tool: opens a URL in a real Chrome (GPU on, headless) over the DevTools protocol, waits,
 * and prints the value of a JavaScript expression. For timing things that only a browser can
 * show (readback cost, the app's HUD) on the real clips.
 *
 *   npx vite-node tools/chromeRun.ts -- <url> <expression> [waitSeconds=20] [untilTruthy=0|1] [setupExpression]
 *
 * With untilTruthy=1 it polls the expression until it is not null/empty (up to 120 s); otherwise
 * it waits `waitSeconds` and evaluates once. `setupExpression` runs 6 s after the page loads
 * (e.g. to press a button). With SAMPLE_EVERY=<seconds> it evaluates the expression repeatedly and
 * prints the list; with SHOT_SERIES=<path prefix> it also saves a screenshot at each sample. With the environment variable SHOT=<file.png> it also saves a
 * screenshot of the page at the end. Needs the Vite dev server for local URLs.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [url, expression, waitArg, untilArg, setupExpression] = args;
if (url === undefined || expression === undefined)
  throw new Error('usage: chromeRun.ts <url> <expr> [wait] [until]');
const waitSec = Number(waitArg ?? 20);
const until = untilArg === '1';
const port = 9333;
const chromePath =
  process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = spawn(
  chromePath,
  [
    `--remote-debugging-port=${String(port)}`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'chromerun-'))}`,
    '--headless=new',
    '--autoplay-policy=no-user-gesture-required',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--window-size=1280,800',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Target {
  type: string;
  webSocketDebuggerUrl: string;
}
let targets: Target[] = [];
for (let i = 0; i < 50 && targets.length === 0; i++) {
  try {
    targets = (await (await fetch(`http://127.0.0.1:${String(port)}/json`)).json()) as Target[];
  } catch {
    await sleep(200);
  }
}
const page = targets.find((t) => t.type === 'page');
if (page === undefined) throw new Error('Chrome did not start');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => {
  ws.onopen = r;
});
let nextId = 0;
const pending = new Map<number, (m: { result?: { result?: { value?: unknown } } }) => void>();
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data)) as {
    id?: number;
    result?: { result?: { value?: unknown } };
  };
  if (m.id !== undefined) pending.get(m.id)?.(m);
};
const send = (
  method: string,
  params: object = {},
): Promise<{ result?: { result?: { value?: unknown } } }> =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (): Promise<string> => {
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify(${expression})`,
    returnByValue: true,
  });
  const v = r.result?.result?.value;
  return typeof v === 'string' ? v : 'null';
};

await send('Page.navigate', { url });
if (setupExpression !== undefined) {
  await sleep(6000);
  await send('Runtime.evaluate', { expression: setupExpression });
}
let out = 'null';
if (until) {
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    out = await evaluate();
    if (out !== 'null' && out !== '""') break;
  }
} else if (process.env.SAMPLE_EVERY !== undefined) {
  // A time series: the expression every N seconds until `waitSeconds` have passed.
  const every = Number(process.env.SAMPLE_EVERY);
  const samples: unknown[] = [];
  for (let t = every; t <= waitSec; t += every) {
    await sleep(every * 1000);
    samples.push(JSON.parse(await evaluate()));
    if (process.env.SHOT_SERIES !== undefined) {
      const shot = (await send('Page.captureScreenshot', { format: 'png' })) as {
        result?: { data?: string };
      };
      if (shot.result?.data !== undefined) {
        writeFileSync(
          `${process.env.SHOT_SERIES}${String(samples.length).padStart(2, '0')}.png`,
          Buffer.from(shot.result.data, 'base64'),
        );
      }
    }
  }
  out = JSON.stringify(samples);
} else {
  await sleep(waitSec * 1000);
  out = await evaluate();
}
const shotPath = process.env.SHOT;
if (shotPath !== undefined) {
  const shot = (await send('Page.captureScreenshot', { format: 'png' })) as {
    result?: { data?: string };
  };
  if (shot.result?.data !== undefined)
    writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));
}
console.log(out === 'null' ? out : JSON.stringify(JSON.parse(out), null, 1));
ws.close();
chrome.kill();
