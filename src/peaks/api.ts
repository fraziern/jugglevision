import { parsePeaks, type ClipPeaks } from './peakLabels';

/** Client for the peaks routes of the dev-server API in tools/labelerPlugin.ts. */
const base = '/__labeler/api/peaks/';
const headers = { 'x-labeler': '1' };

/** The clip's saved peaks, or null if it has none yet. */
export async function loadPeaks(clip: string): Promise<ClipPeaks | null> {
  const response = await fetch(`${base}${encodeURIComponent(clip)}`, { headers });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Loading peaks failed (${String(response.status)})`);
  return parsePeaks(await response.json());
}

export async function savePeaks(data: ClipPeaks): Promise<void> {
  const response = await fetch(`${base}${encodeURIComponent(data.clip)}`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: `${JSON.stringify(data, null, 1)}\n`,
  });
  if (!response.ok) throw new Error(`Saving peaks failed (${String(response.status)})`);
}
