import { parseLabels, type ClipLabels } from './labels';
import { readMoov } from './mp4Index';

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

/** The clip's moov box, read with HTTP Range requests (only box headers and moov). */
export async function readClipMoov(clip: string): Promise<Uint8Array> {
  const url = clipUrl(clip);
  let fileSize = 0;
  const read = async (offset: number, length: number): Promise<Uint8Array> => {
    const last = fileSize > 0 ? Math.min(offset + length, fileSize) - 1 : offset + length - 1;
    const response = await fetch(url, {
      headers: { Range: `bytes=${String(offset)}-${String(last)}` },
    });
    if (response.status !== 206)
      throw new Error(`Range request for ${clip} failed (${String(response.status)})`);
    const total = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1];
    if (total !== undefined) fileSize = Number(total);
    return new Uint8Array(await response.arrayBuffer());
  };
  await read(0, 8); // learns the file size
  return readMoov(read, fileSize);
}

export function clipUrl(clip: string): string {
  return `/fixtures-private/${encodeURIComponent(clip)}`;
}
