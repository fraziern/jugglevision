import { parseLabels, type ClipLabels } from './labels';

/** Client for the dev-server API in tools/labelerPlugin.ts (same origin, `npm run dev` only). */
const base = '/__labeler/api/';
const headers = { 'x-labeler': '1' };

export interface ClipInfo {
  name: string;
  hasLabels: boolean;
}

async function check(response: Response): Promise<Response> {
  if (response.ok) return response;
  let detail = `${String(response.status)} ${response.statusText}`;
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === 'string') detail = body.error;
  } catch {
    // not JSON: e.g. the API isn't there because this isn't the dev server
  }
  throw new Error(detail);
}

export async function listClips(): Promise<ClipInfo[]> {
  const response = await fetch(`${base}clips`, { headers });
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error('The labeller API is missing: run it with `npm run dev`.');
  }
  return (await (await check(response)).json()) as ClipInfo[];
}

/** The clip's saved labels, or null if it has none yet. */
export async function loadLabels(clip: string): Promise<ClipLabels | null> {
  const response = await fetch(`${base}labels/${encodeURIComponent(clip)}`, { headers });
  if (response.status === 404) return null;
  return parseLabels(await (await check(response)).json());
}

export async function saveLabels(labels: ClipLabels): Promise<void> {
  await check(
    await fetch(`${base}labels/${encodeURIComponent(labels.clip)}`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: `${JSON.stringify(labels, null, 1)}\n`,
    }),
  );
}

export async function saveFrameImage(clip: string, key: string, jpeg: Blob): Promise<void> {
  await check(
    await fetch(`${base}frame/${encodeURIComponent(clip)}/${key}`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'image/jpeg' },
      body: jpeg,
    }),
  );
}

export async function deleteFrameImage(clip: string, key: string): Promise<void> {
  await check(
    await fetch(`${base}frame/${encodeURIComponent(clip)}/${key}`, {
      method: 'DELETE',
      headers,
    }),
  );
}

export function clipUrl(clip: string): string {
  return `/fixtures-private/${encodeURIComponent(clip)}`;
}
