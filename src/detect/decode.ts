import type { Detection } from './types';

export interface DecodeOptions {
  /** Keep detections scoring at least this. */
  minScore: number;
  /**
   * Keep only detections whose *best* class is one of these (as Ultralytics' `classes`):
   * an anchor that is mostly "person" is dropped, not demoted to its weaker ball score.
   * Undefined keeps all.
   */
  classIds?: ReadonlySet<number>;
}

/** The two output layouts our exported models produce (training/README.md). */
export type OutputLayout = 'raw' | 'end2end';

/** Picks the layout from the output dims: [1, 4+C, N] raw or [1, K, 6] end-to-end. */
export function detectLayout(dims: readonly number[]): OutputLayout {
  const [batch, a, b] = dims;
  // [1, 84, 6] would read as end-to-end, but raw anchor counts are 21*(S/32)^2, never 6.
  if (dims.length === 3 && batch === 1 && a !== undefined && b !== undefined) {
    if (b === 6 && a !== 6) return 'end2end';
    if (a > 4 && b > 0) return 'raw';
  }
  throw new RangeError(`unsupported output dims [${dims.join(', ')}]`);
}

function checkLength(data: Float32Array, dims: readonly number[]): void {
  const expected = dims.reduce((n, d) => n * d, 1);
  if (data.length !== expected) {
    throw new RangeError(`output has ${String(data.length)} values, dims say ${String(expected)}`);
  }
}

/**
 * Raw YOLO head [1, 4+C, N]: per anchor (column) cx, cy, w, h in input px, then C class
 * scores (already sigmoid). Takes each anchor's best allowed class. Needs NMS afterwards.
 */
export function decodeRaw(
  data: Float32Array,
  dims: readonly number[],
  opts: DecodeOptions,
): Detection[] {
  checkLength(data, dims);
  const rows = dims[1] ?? 0;
  const n = dims[2] ?? 0;
  const numClasses = rows - 4;
  const at = (row: number, col: number): number => data[row * n + col] ?? 0;
  // Best class per anchor. Rows outer, columns inner: reads the row-major tensor
  // sequentially (~300k values per frame at 416), which matters in the per-frame path.
  const bestScore = new Float32Array(n).fill(-1);
  const bestClass = new Int32Array(n).fill(-1);
  for (let c = 0; c < numClasses; c++) {
    const base = (4 + c) * n;
    for (let col = 0; col < n; col++) {
      const score = data[base + col] ?? 0;
      if (score > (bestScore[col] ?? 0)) {
        bestScore[col] = score;
        bestClass[col] = c;
      }
    }
  }
  const out: Detection[] = [];
  for (let col = 0; col < n; col++) {
    const score = bestScore[col] ?? -1;
    const classId = bestClass[col] ?? -1;
    if (classId < 0 || score < opts.minScore) continue;
    if (opts.classIds !== undefined && !opts.classIds.has(classId)) continue;
    const cx = at(0, col);
    const cy = at(1, col);
    const halfW = at(2, col) / 2;
    const halfH = at(3, col) / 2;
    out.push({
      box: { x1: cx - halfW, y1: cy - halfH, x2: cx + halfW, y2: cy + halfH },
      score,
      classId,
    });
  }
  return out;
}

/** End-to-end (NMS-free) head [1, K, 6]: rows of x1, y1, x2, y2 (input px), score, class. */
export function decodeEnd2End(
  data: Float32Array,
  dims: readonly number[],
  opts: DecodeOptions,
): Detection[] {
  checkLength(data, dims);
  const k = dims[1] ?? 0;
  const out: Detection[] = [];
  for (let r = 0; r < k; r++) {
    const o = r * 6;
    const score = data[o + 4] ?? 0;
    const classId = Math.round(data[o + 5] ?? -1);
    if (score < opts.minScore) continue;
    if (opts.classIds !== undefined && !opts.classIds.has(classId)) continue;
    out.push({
      box: { x1: data[o] ?? 0, y1: data[o + 1] ?? 0, x2: data[o + 2] ?? 0, y2: data[o + 3] ?? 0 },
      score,
      classId,
    });
  }
  return out;
}
