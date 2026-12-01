import { describe, expect, it } from 'vitest';
import { Ema } from './ema';

describe('Ema', () => {
  it('is NaN until the first sample, which initializes it', () => {
    const ema = new Ema(0.1);
    expect(ema.value).toBeNaN();
    expect(ema.add(5)).toBe(5);
  });

  it('a 0 sample is a real value, not a reset', () => {
    const ema = new Ema(0.5);
    ema.add(4);
    expect(ema.add(0)).toBe(2);
    expect(ema.add(0)).toBe(1);
  });

  it('moves toward new samples by alpha', () => {
    const ema = new Ema(0.1);
    ema.add(10);
    expect(ema.add(20)).toBeCloseTo(11);
  });

  it('reset returns to NaN', () => {
    const ema = new Ema(0.1);
    ema.add(3);
    ema.reset();
    expect(ema.value).toBeNaN();
  });

  it('rejects an out-of-range alpha', () => {
    expect(() => new Ema(0)).toThrow(RangeError);
    expect(() => new Ema(1.5)).toThrow(RangeError);
  });
});
