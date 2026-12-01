import { describe, expect, it } from 'vitest';
import { allLimits, gpuLabel } from './gpuInfo';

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
