/// <reference types="vitest/config" />
import path from 'node:path';
import { defineConfig } from 'vite';
import { gitVersionPlugin } from './tools/gitVersion.ts';
import { labelerPlugin } from './tools/labelerPlugin.ts';

export default defineConfig({
  // Dev-only API for labeler.html (SPEC 4.1). `vite build` only bundles index.html, so neither
  // the labeler page nor this API is ever part of a deployed build.
  plugins: [
    labelerPlugin(path.resolve(import.meta.dirname, 'fixtures-private')),
    gitVersionPlugin(import.meta.dirname),
  ],
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
  },
});
