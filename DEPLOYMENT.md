# Deploying Juggle Targets

The app is a **static site**: a Vite build of HTML, JS and CSS plus the ONNX model files. There is no server-side code, and no video or frames are ever uploaded. Any static host that serves HTTPS works, such as GitHub Pages, Netlify, Cloudflare Pages, or nginx.

> **Status:** written during M1. Steps marked _(from step N)_ aren't needed until that part of the app exists. This file is updated whenever a step changes how the app is built or hosted.

## 1. Build

On a machine set up as described in [README.md](README.md#setup):

```bash
npm ci
npm run test && npm run lint

# Models: the app loads them from models/. Not committed; generate them:
python -m pip install -r training/requirements.txt
python training/export.py
python training/smoke_test.py

npm run build      # output: dist/
```

Vite copies `public/` into `dist/`, so the models end up in `dist/models/` (~10 MB each). The Detector menu lists all six: the fine-tuned `ball-416` (the default) and `ball-320` (its WASM stand-in), and the four pretrained YOLO models exported by `training/export.py`. The ball models are **committed** in `public/models/` (with their `.json` class names; the `.gitignore` excepts `ball-*.onnx`): their weights are published under the AGPL and the footage they were trained on is not (SPEC D12, 4.4). The pretrained `.onnx` files are not committed; generate them as above. A missing model shows an error in the HUD only when selected. To ship a retrained ball model, replace the files in `public/models/` (copy them from `fixtures-private/models/`) and commit.

The build bakes the current git commit into the app (a Vite plugin, `tools/gitVersion.ts`), and the HUD shows it as its first line, `version` (`a1b2c3d`, or `a1b2c3d+dirty` when tracked files had uncommitted changes at build time). **Build from a git checkout, with `git` on the PATH**: otherwise the HUD says `unknown` (a tarball or a Docker build context without `.git`). That line also tells a visitor which source they are running, which helps with the AGPL source offer below.

ONNX Runtime Web is bundled into the detector worker, and its engine (`ort-wasm-simd-threaded.asyncify-<hash>.wasm`, ~29 MB, ~7 MB compressed) is emitted into `dist/assets/` and loaded from this site. It is never fetched from a CDN, so a deployment makes no third-party requests. A second, small worker (`roiWorker`, the per-frame color search, step 2.5) is bundled the same way as a same-origin module worker; it needs `OffscreenCanvas` (any current Chrome) and no extra headers or files.

## 2. Host `dist/`

Upload the contents of `dist/` to the web root, or to a subpath (see _Base path_ below).

### Requirements

| Requirement                                                                     | Why                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **HTTPS** (or `localhost`)                                                      | Browsers only allow camera access (`getUserMedia`) and WebGPU on secure pages.                                                                                                                                                                                                                                                                                                                        |
| Correct MIME types: `.js` as `text/javascript`, `.wasm` as `application/wasm`   | Module scripts and the ONNX Runtime WASM backend won't load otherwise. Most hosts do this already.                                                                                                                                                                                                                                                                                                    |
| `.wasm` and `.onnx` compressed (Brotli/gzip) if the host can                    | ~29 MB engine + ~10 MB per model on first load; both compress well.                                                                                                                                                                                                                                                                                                                                   |
| `.onnx` served as binary (`application/octet-stream`), not compressed twice     | Model download. Brotli/gzip are fine if the host sets `Content-Encoding` correctly.                                                                                                                                                                                                                                                                                                                   |
| **Not required:** `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` | Only multithreaded WASM needs them. The app runs WASM single-threaded when the page isn't cross-origin isolated (step 1.3), and WebGPU doesn't need them. Setting `COOP: same-origin` + `COEP: require-corp` (or `credentialless`) should let the WASM fallback use several threads, but that is **untested** with this build. GitHub Pages can't set headers; there it simply stays single-threaded. |

### Base path

The build assumes the site is served from `/`. To serve from a subpath (e.g. `https://user.github.io/juggle-targets/`), build with `npm run build -- --base=/juggle-targets/` (keeps the type-check). Code must build asset URLs, including the models, from `import.meta.env.BASE_URL`, not `/`.

### Offline use (service worker, SPEC 5.7)

The build writes `dist/sw.js` (generated by `tools/pwaPlugin.ts`) next to `index.html`, with `manifest.webmanifest` and the two icons. Nothing to configure: the page registers `sw.js` from its base path. Requirements and behavior:

- **Serve `sw.js` from the app's own folder, with a short cache time or `no-cache`** (like `index.html`), or browsers will be slow to see an update. Service workers need HTTPS (or `localhost`) and the same scope as the page.
- On the first visit the worker downloads the app shell plus the **default model** and its WASM stand-in (`ball-416` and `ball-320`, about 10 MB each, set as `precacheModels` in `vite.config.ts`; keep them in line with `defaultModelId` in `src/detect/models.ts`) and the ONNX Runtime engine (~29 MB): about 50 MB the first time, and again after each deployment, because the cache is named for the build (a hash of every file's name and content, so any change gives a new cache). Other models are cached when first used. So the default model must be in `dist/models/`; the build warns if it is not.
- A new deployment is downloaded in the background after the page is next loaded online (around the browser's HTTP cache; if any file fails to download, the old version stays) and takes over when all tabs of the old version are closed. Users who keep a tab open for days will not switch until they close it.
- To serve from a subpath, build with `--base=/sub/`; the worker, manifest and icons use relative paths, so they follow it.
- The worker only handles requests to its own scope and never touches video; clips come from the user's disk and the camera is a stream.
- To check a build: `npm run build && npm run preview`, open it, wait for "Ready to work offline", stop the server, reload.

### Caching

The hashed files in `dist/assets/` can be cached forever. Serve `index.html` with `no-cache`. Model files aren't hashed, so if a model changes, use a short cache time or a new file name.

## 3. Check the deployment

1. Open the site over HTTPS in desktop Chrome or Edge.
2. Choose _Camera_ in the Source menu and allow access. A live picture and HUD fps should appear.
3. Open a local clip. It plays from your disk and nothing is uploaded; the browser's Network tab should show no requests carrying video.
4. Open a juggling clip: green boxes appear on the balls and the HUD's `detector` line shows `webgpu · <model>`. On a laptop with two GPUs, check the HUD names the discrete one: Chrome on Windows ignores the page's high-performance request, so players may need to set their browser to _High performance_ in Windows Settings → System → Display → Graphics (worth saying on the site). The HUD's `detector` line shows a hint when the GPU looks integrated. (`npm run open:gpu` is a dev-only launcher; it isn't part of the build.) Choose _WASM_ in the Backend menu: boxes still appear (slower). DevTools → Network should show only same-origin requests (page, worker, `.wasm`, `.onnx`).

## 4. AGPL-3.0 obligations

The project is AGPL-3.0, and the detector weights (Ultralytics YOLO) are AGPL-3.0 too. If you host the app, especially a modified version, its users must be able to get the corresponding source:

- Link to the source repository from the app or its host page, at the exact commit you deployed.
- Keep `LICENSE` with the source.
- If you ship fine-tuned weights (M4), they're covered too; publish them with the source. The private training footage stays private (SPEC D12).

## 5. Never deploy

- `fixtures-private/` or any recorded clips (it's gitignored, and the build never includes it, so keep it that way).
- `training/weights/` (`.pt` files). They aren't needed at runtime.
- `labeler.html` and its dev-server API (`tools/labelerPlugin.ts`). They're development tools that read and write `fixtures-private/`; `vite build` only bundles `index.html`, so neither is in `dist/`.
- `CLAUDE.local.md`, `.env*` or other local files.
