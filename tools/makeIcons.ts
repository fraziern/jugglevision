/**
 * Writes the app icons (public/icon-192.png, icon-512.png): a dark square with an amber target
 * ring and a white center dot, kept inside the middle 60% so the same image works as a maskable
 * icon. Run once with `node tools/makeIcons.ts`; the PNGs are committed.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

const bg = [7, 9, 12];
const amber = [255, 207, 90];
const white = [255, 255, 255];

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** The pixel colour at (x, y) in a size×size icon, by distance from the center (units of size). */
function shade(x: number, y: number, size: number): number[] {
  const d = Math.hypot(x - size / 2, y - size / 2) / size;
  if (d < 0.07) return white;
  if (d > 0.2 && d < 0.3) return amber; // the ring: radius 0.3 is inside the 60% safe zone
  if (d <= 0.2) return amber.map((v, i) => Math.round((bg[i] ?? 0) * 0.85 + v * 0.15)); // faint fill
  return bg;
}

function png(size: number): Buffer {
  const ss = 4; // supersampling for smooth edges
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = shade(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss, size);
          for (let i = 0; i < 3; i++) sum[i] = (sum[i] ?? 0) + (c[i] ?? 0);
        }
      }
      for (let i = 0; i < 3; i++) {
        raw[y * (size * 3 + 1) + 1 + x * 3 + i] = Math.round((sum[i] ?? 0) / (ss * ss));
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ]);
}

const publicDir = path.resolve(import.meta.dirname, '..', 'public');
for (const size of [192, 512]) {
  writeFileSync(path.join(publicDir, `icon-${String(size)}.png`), png(size));
}
