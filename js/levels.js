// 關卡難度與「調包」產生器
import { clamp, mulberry32, shuffle } from './util.js?v=1212-141138';
import { colorDiff } from './beads.js?v=1212-141138';

export const CAMP_N = 999;

// 闖關第 L 關的參數（第 1 關是教學）
export function campaignParams(L) {
  if (L <= 1) return { beads: 600, colors: 10, gmin: 3, gmax: 5, pairs: 10, cap: 32 };
  const t = L - 2;
  const beads = Math.round(Math.min(900, 170 + 730 * (1 - Math.exp(-t / 90))));
  const colors = clamp(5 + Math.floor(t / 12), 5, 10);
  const gmax = clamp(Math.round(3 + t / 9), 3, 12);
  const gmin = clamp(Math.round(gmax * 0.4), 2, 5);
  // 放錯的比例：一開始約 1/4，越後面越多（最多約 2/5）
  const frac = 0.24 + 0.16 * (1 - Math.exp(-t / 90));
  const slack = Math.round(8 + 28 * Math.exp(-t / 60));
  return { beads, colors, gmin, gmax, frac, cap: 2 * gmax + slack };
}

export const SIZES = {
  s: { name: '小', beads: 230, colors: 6, gmin: 2, gmax: 5, frac: 0.26, cap: 34 },
  m: { name: '中', beads: 430, colors: 8, gmin: 3, gmax: 8, frac: 0.3, cap: 36 },
  l: { name: '大', beads: 720, colors: 10, gmin: 3, gmax: 11, frac: 0.34, cap: 38 },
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

// 把成對、同樣大小的兩塊互換顏色。不同對之間不相鄰，所以每一串大小都 ≤ gmax
// 只交換「看起來差很多」的兩種顏色，而且換過去的顏色跟周圍也要差很多，
// 這樣放錯的珠珠一定看得出來，靠眼力和腦袋找，不用任何提示
export function scramble(grid, p, seed) {
  const { cols, rows, cells, palette } = grid;
  const N = cols * rows;
  const K = palette.length;
  const rng = mulberry32(seed);
  const cur = Int8Array.from(cells);
  const blocked = new Uint8Array(N); // 已換過的格子＋旁邊一圈（嚴格階段用）
  const used = new Uint8Array(N);    // 已換過的格子（寬鬆階段用）
  const dist = Array.from({ length: K }, (_, a) => Array.from({ length: K }, (_, b) => (a === b ? 0 : colorDiff(palette[a], palette[b]))));
  const avg = (p.gmin + p.gmax) / 2;
  const want = p.pairs || Math.max(1, Math.round((p.frac * N) / (2 * avg)));
  const nbs = (i) => {
    const x = i % cols, out = [];
    if (x > 0) out.push(i - 1);
    if (x < cols - 1) out.push(i + 1);
    if (i >= cols) out.push(i - cols);
    if (i + cols < N) out.push(i + cols);
    return out;
  };
  const block = (i) => { used[i] = 1; blocked[i] = 1; for (const j of nbs(i)) blocked[j] = 1; };
  // 區塊換成顏色 c 之後，跟它旁邊（區塊外）原本的顏色都要差夠多
  const standsOut = (R, c, T) => {
    const inR = new Set(R);
    for (const i of R) for (const j of nbs(i)) if (!inR.has(j) && dist[c][cells[j]] < T) return false;
    return true;
  };
  // 換完之後不能跟「同顏色、也放錯」的珠珠黏在一起（不然會變成一大串）
  const noMerge = (R, c) => {
    const inR = new Set(R);
    for (const i of R) for (const j of nbs(i)) if (!inR.has(j) && cur[j] === c && cells[j] !== c) return false;
    return true;
  };
  let made = 0;
  // 先用很嚴格的「差很多、四周乾淨」，不夠多才放寬。
  // 最後兩段（loose）：每格底下有正確顏色的方塊，放錯的一定看得出來，所以放錯的可以靠近彼此
  for (const [T, nf, loose] of [[0.24, 0.85], [0.19, 0.85], [0.15, 0.8], [0.12, 0.7], [0.15, 0, true], [0.1, 0, true]]) {
    const busy = loose ? used : blocked;
    for (let tries = 0; made < want && tries < want * 150; tries++) {
      const s1 = Math.floor(rng() * N);
      if (busy[s1]) continue;
      const c1 = cells[s1];
      const size = p.gmin + Math.floor(rng() * (p.gmax - p.gmin + 1));
      const R1 = grow(s1, (j) => !busy[j] && cells[j] === c1, size, cols, rows, rng);
      if (R1.length < p.gmin) continue;
      const in1 = new Set(R1);
      const rad = Math.max(4, p.gmax + 2);
      const x1 = s1 % cols, y1 = (s1 / cols) | 0;
      const cand = [];
      const local = rng() < (T > 0.14 ? 0.85 : 0.5);
      for (let y = 0; y < rows; y++) {
        if (local && Math.abs(y - y1) > rad) continue;
        for (let x = 0; x < cols; x++) {
          if (local && Math.abs(x - x1) > rad) continue;
          const j = y * cols + x;
          if (!busy[j] && !in1.has(j) && dist[c1][cells[j]] >= T) cand.push(j);
        }
      }
      if (!cand.length) continue;
      const s2 = cand[Math.floor(rng() * cand.length)];
      const c2 = cells[s2];
      const R2 = grow(s2, (j) => !busy[j] && !in1.has(j) && cells[j] === c2, R1.length, cols, rows, rng);
      if (R2.length < p.gmin) continue;
      const m = Math.min(R1.length, R2.length);
      const A = R1.slice(0, m), B = R2.slice(0, m);
      if (!standsOut(A, c2, T * nf) || !standsOut(B, c1, T * nf)) continue;
      if (loose && (!noMerge(A, c2) || !noMerge(B, c1))) continue;
      // 兩塊也不能碰在一起（不然看起來只是邊界移動）
      const inA = new Set(A);
      if (B.some((i) => nbs(i).some((j) => inA.has(j)))) continue;
      for (const i of A) cur[i] = c2;
      for (const i of B) cur[i] = c1;
      for (const i of A) block(i);
      for (const i of B) block(i);
      made++;
    }
    if (made >= want) break;
  }
  return cur;
}
