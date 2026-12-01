/** Exponential moving average. The first sample initializes it (no 0 sentinel). */
export class Ema {
  private current = Number.NaN;

  /** @param alpha weight of each new sample, 0 < alpha ≤ 1 */
  constructor(private readonly alpha: number) {
    if (!(alpha > 0 && alpha <= 1))
      throw new RangeError(`alpha must be in (0, 1], got ${String(alpha)}`);
  }

  /** NaN until the first sample. */
  get value(): number {
    return this.current;
  }

  add(sample: number): number {
    this.current = Number.isNaN(this.current)
      ? sample
      : this.current + this.alpha * (sample - this.current);
    return this.current;
  }

  reset(): void {
    this.current = Number.NaN;
  }
}
