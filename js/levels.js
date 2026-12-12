// 關卡難度與「全部打亂」產生器
import { clamp, mulberry32, shuffle } from './util.js?v=1212-230926';
import { colorDiff } from './beads.js?v=1212-230926';

export const CAMP_N = 999;
// 一次最多點起幾顆
export const MAX_PICK = 5;

// 闖關第 L 關的參數（第 1 關是教學）
export function campaignParams(L) {
  if (L <= 1) return { beads: 480, colors: 10, cap: 32 };
  const t = L - 2;
  // 珠珠要大顆好點：從約 340 顆開始，慢慢變到約 580 顆
  const beads = Math.round(340 + 240 * (1 - Math.exp(-t / 90)));
  const colors = clamp(5 + Math.floor(t / 12), 5, 10);
  // 轉盤容量：一開始很寬鬆（44 格），越後面越緊（最少 26 格）
  const cap = Math.round(26 + 18 * Math.exp(-t / 60));
  return { beads, colors, cap };
}

export const SIZES = {
  m: { name: '中', beads: 340, colors: 8, cap: 34 },
  l: { name: '大', beads: 560, colors: 10, cap: 36 },
};

// 隨機 BFS 長出同色區塊（BFS 前段一定連在一起）
function grow(seed, ok, size, cols, rows, rng) {
  const out = [seed], seen = new Set([seed]);
  for (let h = 0; h < out.length && out.length < size; h++) {
    const i = out[h], x = i % cols, y = (i / cols) | 0;
    const nb = [];
    if (x > 0) nb.push(i - 1);
    if (x < cols - 1) nb.push(i + 1);
    if (y > 0) nb.push(i - cols);
    if (y < rows - 1) nb.push(i + cols);
    shuffle(nb, rng);
    for (const j of nb) {
      if (out.length >= size) break;
      if (!seen.has(j) && ok(j)) { seen.add(j); out.push(j); }
    }
  }
  return out;
}

// 把整盤珠珠全部打亂：每一顆都不在自己的位置上。
// 做法是「整盤成對互換」：把圖切成一小塊一小塊（1～5 顆、底色相同），
// 兩塊大小一樣、顏色差很多的互換顏色。所以看到一串粉紅珠珠放在藍色方塊上，
// 附近就會有一串藍珠珠放在粉紅方塊上，兩串都拿起來就能互相回家。
// - 每種顏色的總數不變，每顆珠珠都有家可以回
// - 同色相連的一串最多 5 顆（一次點得完），也盡量不跟別串黏在一起
// - 先找附近、顏色差很多的配對，找不到才慢慢放寬；同一關每次打亂都一樣
export function scramble(grid, p, seed) {
  const { cols, rows, cells, palette } = grid;
  const N = cols * rows;
  const K = palette.length;
  const rng = mulberry32(seed);
  const cur = Int8Array.from(cells);
  const used = new Uint8Array(N);
  const dist = Array.from({ length: K }, (_, a) => Array.from({ length: K }, (_, b) => (a === b ? 0 : colorDiff(palette[a], palette[b]))));
  const nbs = (i) => {
    const x = i % cols, out = [];
    if (x > 0) out.push(i - 1);
    if (x < cols - 1) out.push(i + 1);
    if (i >= cols) out.push(i - cols);
    if (i + cols < N) out.push(i + cols);
    return out;
  };
  // R 換成顏色 c 以後，跟旁邊「已經換過、也是 c」的珠珠連成的一串有幾顆（數到 MAX_PICK+1 就停）
  const joinSize = (R, c) => {
    const seen = new Set(R), q = R.slice();
    for (let h = 0; h < q.length && q.length <= MAX_PICK; h++) {
      for (const j of nbs(q[h])) if (!seen.has(j) && used[j] && cur[j] === c && cells[j] !== c) { seen.add(j); q.push(j); }
    }
    return q.length;
  };
  // 連起來最多 MAX_PICK 顆就可以（零散的珠珠併進旁邊的串，少點幾下）
  const noMerge = (R, c) => joinSize(R, c) <= MAX_PICK;
  const touches = (A, B) => {
    const inA = new Set(A);
    return B.some((i) => nbs(i).some((j) => inA.has(j)));
  };
  const order = shuffle(Array.from({ length: N }, (_, i) => i), rng);
  // [顏色至少差多少, 一塊最少幾顆, 找配對的半徑, 兩塊可不可以相鄰, 要不要檢查黏串]
  const PHASES = [
    [0.2, 3, 5, false, true], [0.16, 3, 7, false, true], [0.13, 2, 8, false, true],
    [0.1, 2, 11, true, true], [0.06, 1, 14, true, true], [0.06, 1, 99, true, true], [0.06, 1, 99, true, false],
  ];
  for (const [T, smin, rad, adj, merge] of PHASES) {
    for (const s1 of order) {
      if (used[s1]) continue;
      const a = cells[s1];
      const want = MAX_PICK - (rng() < 0.35 ? 1 : 0) - (rng() < 0.2 ? 1 : 0); // 多半 4～5 顆
      const R1 = grow(s1, (j) => !used[j] && cells[j] === a, want, cols, rows, rng);
      if (R1.length < smin) continue;
      const in1 = new Set(R1);
      const x1 = s1 % cols, y1 = (s1 / cols) | 0;
      const cand = [];
      for (let y = Math.max(0, y1 - rad); y <= Math.min(rows - 1, y1 + rad); y++) {
        for (let x = Math.max(0, x1 - rad); x <= Math.min(cols - 1, x1 + rad); x++) {
          const j = y * cols + x;
          if (!used[j] && !in1.has(j) && cells[j] !== a && dist[a][cells[j]] >= T) cand.push(j);
        }
      }
      shuffle(cand, rng);
      // 嚴格階段：找到第一個能配的就換；小塊階段：多看幾個，挑「能併進旁邊的串」的
      const look = smin <= 2 ? 40 : 12;
      let pick = null, ps = -Infinity;
      for (let n = 0; n < Math.min(cand.length, look); n++) {
        const s2 = cand[n], b = cells[s2];
        const R2 = grow(s2, (j) => !used[j] && !in1.has(j) && cells[j] === b, R1.length, cols, rows, rng);
        const m = Math.min(R1.length, R2.length);
        if (m < smin) continue;
        const A = R1.slice(0, m), B = R2.slice(0, m);
        if (!adj && touches(A, B)) continue;
        const ja = joinSize(A, b), jb = joinSize(B, a);
        if (merge && (ja > MAX_PICK || jb > MAX_PICK)) continue;
        const sc = m * 2 + dist[a][b] * 4 + (ja > m && ja <= MAX_PICK ? 2 : 0) + (jb > m && jb <= MAX_PICK ? 2 : 0);
        if (sc > ps) { ps = sc; pick = [A, B, b]; }
        if (smin > 2) break;
      }
      if (pick) {
        const [A, B, b] = pick;
        for (const i of A) { cur[i] = b; used[i] = 1; }
        for (const i of B) { cur[i] = a; used[i] = 1; }
      }
    }
  }
  // 剩下湊不成對的（通常是同一種顏色剩幾顆）：跟已經換過的珠珠交換，也能全部錯開
  for (const x of order) {
    if (cur[x] !== cells[x]) continue;
    const a = cells[x];
    let best = -1, bs = -Infinity;
    for (let y = 0; y < N; y++) {
      const c = cur[y];
      if (y === x || c === a || cells[y] === a || c === cells[y]) continue;
      used[x] = 0;
      const s = dist[c][a] + dist[a][cells[y]] - (noMerge([x], c) ? 0 : 1) - (noMerge([y], a) ? 0 : 1);
      if (s > bs) { bs = s; best = y; }
    }
    if (best < 0) continue;
    cur[x] = cur[best]; cur[best] = a; used[x] = 1;
  }
  return cur;
}
