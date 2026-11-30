/**
 * Fetches an .onnx model (same-origin) and checks it really is one: the Vite dev server
 * answers a missing file with index.html and status 200, which would otherwise surface as
 * an obscure protobuf error from ONNX Runtime.
 */
export async function loadModel(
  url: string,
  fetchFn: (url: string) => Promise<Response> = fetch,
): Promise<Uint8Array> {
  const missing = `Model ${url} not found. Run training/export.py first.`;
  const response = await fetchFn(url);
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || contentType.includes('text/html')) throw new Error(missing);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // An ONNX model is a protobuf whose first field is ir_version (field 1, varint): 0x08.
  if (bytes[0] !== 0x08) throw new Error(`${missing} (the file is not an ONNX model)`);
  return bytes;
}
