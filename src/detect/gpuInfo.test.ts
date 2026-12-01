import { describe, expect, it } from 'vitest';
import { allLimits, gpuLabel, integratedGpuHint } from './gpuInfo';

describe('gpuLabel', () => {
  it('prefers vendor and architecture, then the description', () => {
    expect(gpuLabel({ vendor: 'nvidia', architecture: 'ampere', description: '' })).toBe(
      'nvidia ampere',
    );
    expect(gpuLabel({ vendor: 'amd', architecture: '', description: 'Radeon' })).toBe('amd');
    expect(gpuLabel({ vendor: '', architecture: '', description: 'Radeon' })).toBe('Radeon');
    expect(gpuLabel({ vendor: '', architecture: '', description: '' })).toBeNull();
  });
});

describe('allLimits', () => {
  it('copies numeric limits, including getters on the prototype', () => {
    class Limits {
      get maxBufferSize(): number {
        return 1024;
      }
    }
    Object.defineProperty(Limits.prototype, 'maxBufferSize', { enumerable: true });
    const limits = Object.assign(new Limits(), { maxComputeWorkgroupSizeX: 256, label: 'x' });
    expect(allLimits(limits)).toEqual({ maxBufferSize: 1024, maxComputeWorkgroupSizeX: 256 });
  });
});

describe('integratedGpuHint', () => {
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0';

  it('flags integrated Intel and AMD Vega GPUs on Windows', () => {
    expect(integratedGpuHint('amd gcn-5', windows)).toMatch(/High performance/);
    expect(integratedGpuHint('intel gen-12lp', windows)).not.toBeNull();
  });

  it('stays quiet for discrete GPUs, other systems and unknown GPUs', () => {
    expect(integratedGpuHint('nvidia ampere', windows)).toBeNull();
    expect(integratedGpuHint('intel xe-hpg', windows)).toBeNull(); // Arc
    expect(integratedGpuHint('amd rdna-3', windows)).toBeNull();
    expect(integratedGpuHint('intel gen-12lp', mac)).toBeNull();
    expect(integratedGpuHint(null, windows)).toBeNull();
  });
});
