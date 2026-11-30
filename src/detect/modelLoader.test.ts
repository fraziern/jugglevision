import { describe, expect, it } from 'vitest';
import { loadModel } from './modelLoader';

function respond(
  body: ArrayBuffer | string,
  status = 200,
  contentType = '',
): () => Promise<Response> {
  const headers: Record<string, string> = contentType === '' ? {} : { 'content-type': contentType };
  return () => Promise.resolve(new Response(body, { status, headers }));
}

const onnxBytes = new Uint8Array([0x08, 0x09, 0x12, 0x00]);

describe('loadModel', () => {
  it('returns the bytes of an ONNX file', async () => {
    const bytes = await loadModel(
      '/models/m.onnx',
      respond(onnxBytes.slice().buffer, 200, 'application/octet-stream'),
    );
    expect(Array.from(bytes)).toEqual(Array.from(onnxBytes));
  });

  it('a 404 says to run the export script', async () => {
    await expect(loadModel('/models/m.onnx', respond('', 404))).rejects.toThrow(
      /not found\. Run training\/export\.py/,
    );
  });

  it("the dev server's index.html fallback (200, text/html) counts as missing", async () => {
    const html = respond('<!doctype html><html></html>', 200, 'text/html; charset=utf-8');
    await expect(loadModel('/models/m.onnx', html)).rejects.toThrow(/not found/);
  });

  it('a 200 response that is not ONNX is rejected', async () => {
    await expect(loadModel('/models/m.onnx', respond('nope', 200, 'text/plain'))).rejects.toThrow(
      /not an ONNX model/,
    );
  });
});
