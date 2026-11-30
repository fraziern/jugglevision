/// <reference types="vitest/config" />
import path from 'node:path';
import { defineConfig } from 'vite';
import { labelerPlugin } from './tools/labelerPlugin';

export default defineConfig({
  // Dev-only API for labeler.html (SPEC 4.1). `vite build` only bundles index.html, so neither
  // the labeller page nor this API is ever part of a deployed build.
  plugins: [labelerPlugin(path.resolve(import.meta.dirname, 'fixtures-private'))],
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
  },
});
