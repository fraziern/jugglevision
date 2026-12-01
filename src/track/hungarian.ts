/**
 * Minimum-cost assignment (Hungarian algorithm, O(n²m)) for a rectangular cost matrix. Pure.
 * `cost[i][j]` may be `Infinity` for a forbidden pairing; such pairs are never returned, even
 * when that leaves a row or column unassigned.
 */
export function assign(cost: readonly (readonly number[])[]): [row: number, col: number][] {
  const rows = cost.length;
  const cols = rows === 0 ? 0 : (cost[0]?.length ?? 0);
  if (rows === 0 || cols === 0) return [];
  // The solver needs rows <= cols; transpose otherwise.
  if (rows > cols) {
    const t = Array.from({ length: cols }, (_, j) => cost.map((r) => r[j] ?? Infinity));
    return assign(t)
      .map(([r, c]): [number, number] => [c, r])
      .sort((x, y) => x[0] - y[0]);
  }
  // Forbidden pairs get a finite cost larger than any real total, then are dropped at the end.
  let maxFinite = 0;
  for (const r of cost)
    for (const c of r) if (Number.isFinite(c)) maxFinite = Math.max(maxFinite, c);
  const big = (maxFinite + 1) * (rows + 1);
  const a = (i: number, j: number): number => {
    const c = cost[i - 1]?.[j - 1] ?? Infinity;
    return Number.isFinite(c) ? c : big;
  };
  // 1-based potentials u (rows) and v (columns); p[j] is the row matched to column j.
  const u = new Array<number>(rows + 1).fill(0);
  const v = new Array<number>(cols + 1).fill(0);
  const p = new Array<number>(cols + 1).fill(0);
  const way = new Array<number>(cols + 1).fill(0);
  for (let i = 1; i <= rows; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(cols + 1).fill(Infinity);
    const used = new Array<boolean>(cols + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0] ?? 0;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= cols; j++) {
        if (used[j] === true) continue;
        const cur = a(i0, j) - (u[i0] ?? 0) - (v[j] ?? 0);
        if (cur < (minv[j] ?? Infinity)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if ((minv[j] ?? Infinity) < delta) {
          delta = minv[j] ?? Infinity;
          j1 = j;
        }
      }
      for (let j = 0; j <= cols; j++) {
        if (used[j] === true) {
          const row = p[j] ?? 0;
          u[row] = (u[row] ?? 0) + delta;
          v[j] = (v[j] ?? 0) - delta;
        } else {
          minv[j] = (minv[j] ?? 0) - delta;
        }
      }
      j0 = j1;
    } while ((p[j0] ?? 0) !== 0);
    do {
      const j1 = way[j0] ?? 0;
      p[j0] = p[j1] ?? 0;
      j0 = j1;
    } while (j0 !== 0);
  }
  const out: [number, number][] = [];
  for (let j = 1; j <= cols; j++) {
    const i = p[j] ?? 0;
    if (i !== 0 && Number.isFinite(cost[i - 1]?.[j - 1] ?? Infinity)) out.push([i - 1, j - 1]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}
