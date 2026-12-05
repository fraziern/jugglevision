/// <reference types="vitest/config" />
import path from 'node:path';
import { defineConfig } from 'vite';
import { gitVersionPlugin } from './tools/gitVersion.ts';
import { labelerPlugin } from './tools/labelerPlugin.ts';
import { pwaPlugin } from './tools/pwaPlugin.ts';

export default defineConfig({
  // Dev-only API for labeler.html (SPEC 4.1). `vite build` only bundles index.html, so neither
  // the labeler page nor this API is ever part of a deployed build.
  plugins: [
    labelerPlugin(path.resolve(import.meta.dirname, 'fixtures-private')),
    gitVersionPlugin(import.meta.dirname),
    // Offline use (SPEC 5.7). The model cached on install is the default one in src/detect/models.ts
    // (defaultModelId); the other models are cached when first used.
    pwaPlugin({ precacheModels: ['models/ball-416.onnx', 'models/ball-320.onnx'] }),
  ],
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
  },
});
