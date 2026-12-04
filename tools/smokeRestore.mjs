/* eslint-disable no-undef -- a plain Node script: globals (fetch, WebSocket, process, console) are Node 24 ones */
// Dev smoke test: loads the dev server in headless Chrome with saved settings seeded in localStorage,
// prints page exceptions and console output, and optionally opens a clip through #file-input.
//   node tools/smokeRestore.mjs <url> <settings-json> [clip-path]
// Caught the load-time crash of SPEC 5.1 (persistTimer used before its declaration).
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const port = 9444;
const chrome = spawn(
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'cdp-'))}`,
    '--headless=new',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=1280,800',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    break;
  } catch {
    await sleep(200);
  }
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
  } else if (d.method === 'Runtime.exceptionThrown')
    console.log(
      'EXCEPTION',
      d.params.exceptionDetails.text,
      d.params.exceptionDetails.exception?.description?.slice(0, 400),
    );
  else if (d.method === 'Runtime.consoleAPICalled')
    console.log(
      'console.' + d.params.type,
      d.params.args
        .map((a) => a.value ?? a.description)
        .join(' ')
        .slice(0, 300),
    );
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send('Runtime.enable');
await send('Page.enable');
await send('DOM.enable');
const seed = process.argv[3] ?? '';
if (seed)
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `if(!localStorage.getItem('seeded')){localStorage.setItem('juggle-targets.settings', ${JSON.stringify(seed)});localStorage.setItem('seeded','1')}`,
  });
await send('Page.navigate', { url: process.argv[2] });
await sleep(4000);
const ev = async (e) =>
  (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }))
    .result?.result?.value;
console.log('settings after load:', await ev("localStorage.getItem('juggle-targets.settings')"));
if (process.argv[4]) {
  const doc = await send('DOM.getDocument');
  const q = await send('DOM.querySelector', {
    nodeId: doc.result.root.nodeId,
    selector: '#file-input',
  });
  await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [process.argv[4]] });
  await sleep(5000);
  console.log(
    'stage message:',
    await ev(
      "document.getElementById('stage-message').textContent.trim().slice(0,200)+' | hidden='+document.getElementById('stage-message').hidden+' canvas.hidden='+document.getElementById('video-canvas').hidden+' title='+document.getElementById('video-canvas').title",
    ),
  );
}
chrome.kill();
process.exit(0);
