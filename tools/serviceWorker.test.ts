import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildVersion, cachePrefix, precacheList, renderServiceWorker } from './serviceWorker.ts';

const files = [
  'index.html',
  'assets/index-abc.js',
  'assets/ort-wasm-x.wasm',
  'assets/index-abc.js.map',
  'models/yolo26n-320.onnx',
  'models/yolo11n-416.onnx',
  'manifest.webmanifest',
  'sw.js',
];

describe('precacheList', () => {
  it('has the page first, the app files and only the named models', () => {
    const list = precacheList(files, ['models/yolo26n-320.onnx']);
    expect(list[0]).toBe('./');
    expect(list).toContain('index.html');
    expect(list).toContain('assets/ort-wasm-x.wasm');
    expect(list).toContain('manifest.webmanifest');
    expect(list).toContain('models/yolo26n-320.onnx');
    expect(list).not.toContain('models/yolo11n-416.onnx');
  });

  it('leaves out the service worker and source maps, and lists nothing twice', () => {
    const list = precacheList(files, []);
    expect(list).not.toContain('sw.js');
    expect(list).not.toContain('assets/index-abc.js.map');
    expect(new Set(list).size).toBe(list.length);
  });
});

describe('buildVersion', () => {
  it('is stable for the same files and changes with a name or any content', () => {
    const a = buildVersion([
      ['a.js', 'x1'],
      ['b.js', 'x2'],
    ]);
    expect(
      buildVersion([
        ['b.js', 'x2'],
        ['a.js', 'x1'],
      ]),
    ).toBe(a);
    expect(
      buildVersion([
        ['a.js', 'x1'],
        ['b.js', 'x3'],
      ]),
    ).not.toBe(a);
    expect(
      buildVersion([
        ['a.js', 'x1'],
        ['c.js', 'x2'],
      ]),
    ).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('renderServiceWorker', () => {
  it('is valid JavaScript naming the cache by version and listing the precache', () => {
    const src = renderServiceWorker(['./', 'index.html'], 'deadbeef');
    expect(src).toContain(JSON.stringify(`${cachePrefix}deadbeef`));
    expect(src).toContain('["./","index.html"]');
    expect(() => new vm.Script(src)).not.toThrow();
  });
});
