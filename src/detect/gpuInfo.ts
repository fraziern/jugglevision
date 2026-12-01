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

/**
 * A hint when WebGPU likely runs on a laptop's integrated GPU on Windows, where Chrome
 * ignores the page's high-performance request (SPEC 4.4), else null. The HUD's GPU label
 * is all a page can see, so this is a guess: Intel GPUs other than Arc (architecture
 * "xe-hpg"/"xe2-hpg"), and AMD "gcn-5" (Vega graphics in Ryzen laptop chips; discrete
 * RDNA cards share names with integrated ones, so they get no hint).
 */
export function integratedGpuHint(gpu: string | null, userAgent: string): string | null {
  if (gpu === null || !userAgent.includes('Windows')) return null;
  const label = gpu.toLowerCase();
  const intelIntegrated = label.startsWith('intel') && !/\bxe2?-hpg\b/.test(label);
  const amdIntegrated = label.startsWith('amd') && label.includes('gcn-5');
  if (!intelIntegrated && !amdIntegrated) return null;
  return 'likely integrated GPU: set the browser to High performance in Windows Settings > System > Display > Graphics';
}
