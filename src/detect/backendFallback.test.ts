import { describe, expect, it, vi } from 'vitest';
import { createWithFallback } from './backendFallback';
import type { Backend } from './detector';

describe('createWithFallback', () => {
  it('uses WebGPU when requested and available', async () => {
    const create = vi.fn((backend: Backend) => Promise.resolve(`session-${backend}`));
    await expect(createWithFallback('webgpu', true, create)).resolves.toEqual({
      value: 'session-webgpu',
      backend: 'webgpu',
      fallbackReason: null,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('falls back to WASM without trying when WebGPU is unavailable', async () => {
    const create = vi.fn((backend: Backend) => Promise.resolve(backend));
    const result = await createWithFallback('webgpu', false, create);
    expect(result.backend).toBe('wasm');
    expect(result.fallbackReason).toMatch(/not available/);
    expect(create).toHaveBeenCalledExactlyOnceWith('wasm');
  });

  it('falls back to WASM when WebGPU session creation throws, keeping the reason', async () => {
    const create = vi.fn((backend: Backend) =>
      backend === 'webgpu' ? Promise.reject(new Error('no adapter')) : Promise.resolve('cpu'),
    );
    const result = await createWithFallback('webgpu', true, create);
    expect(result).toMatchObject({ value: 'cpu', backend: 'wasm' });
    expect(result.fallbackReason).toMatch(/no adapter/);
  });

  it('forcing WASM uses WASM and reports no fallback', async () => {
    const create = vi.fn((backend: Backend) => Promise.resolve(backend));
    await expect(createWithFallback('wasm', true, create)).resolves.toMatchObject({
      backend: 'wasm',
      fallbackReason: null,
    });
  });

  it('when both backends fail, the error reports both reasons', async () => {
    const create = vi.fn((backend: Backend) => Promise.reject(new Error(`${backend} broke`)));
    await expect(createWithFallback('webgpu', true, create)).rejects.toThrow(
      /wasm broke.*webgpu broke/,
    );
  });

  it('a WASM failure is not retried', async () => {
    const create = vi.fn(() => Promise.reject(new Error('wasm broke')));
    await expect(createWithFallback('wasm', true, create)).rejects.toThrow('wasm broke');
    expect(create).toHaveBeenCalledTimes(1);
  });
});
