import type { Backend } from './detector';

/**
 * Creates something (an inference session) on the requested backend, falling back to
 * WASM if WebGPU is unavailable or its creation throws. WASM failures are not retried.
 */
export async function createWithFallback<T>(
  requested: Backend,
  webgpuAvailable: boolean,
  create: (backend: Backend) => Promise<T>,
): Promise<{ value: T; backend: Backend; fallbackReason: string | null }> {
  if (requested === 'webgpu') {
    if (!webgpuAvailable) {
      return {
        value: await create('wasm'),
        backend: 'wasm',
        fallbackReason: 'WebGPU is not available in this browser',
      };
    }
    let reason: string;
    try {
      return { value: await create('webgpu'), backend: 'webgpu', fallbackReason: null };
    } catch (err) {
      reason = `WebGPU failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    try {
      return { value: await create('wasm'), backend: 'wasm', fallbackReason: reason };
    } catch (err) {
      // Both failed (likely the model itself): report both, not just the WASM error.
      const wasmReason = err instanceof Error ? err.message : String(err);
      throw new Error(`WASM failed: ${wasmReason}; ${reason}`, { cause: err });
    }
  }
  return { value: await create('wasm'), backend: 'wasm', fallbackReason: null };
}
