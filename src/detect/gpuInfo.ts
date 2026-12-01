/** What the HUD calls a GPU: "vendor architecture", else its description, else null. */
export function gpuLabel(info: {
  vendor: string;
  architecture: string;
  description: string;
}): string | null {
  const name = [info.vendor, info.architecture].filter((s) => s !== '').join(' ');
  if (name !== '') return name;
  return info.description !== '' ? info.description : null;
}

/** Every numeric limit an adapter supports, to request a device with all of them. */
export function allLimits(limits: object): Record<string, number> {
  const out: Record<string, number> = {};
  // for...in: GPUSupportedLimits exposes its limits as getters on its prototype.
  for (const key in limits) {
    const value: unknown = (limits as Record<string, unknown>)[key];
    if (typeof value === 'number') out[key] = value;
  }
  return out;
}
