// 圖片 → 珠珠格子（自動挑顏色）
import { mulberry32, clamp } from './util.js?v=1212-230926';

const LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function toOklab(r, g, b, out, o) {
  const lr = LUT[r], lg = LUT[g], lb = LUT[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[o] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[o + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[o + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}
// 兩個 RGB 顏色看起來差多少（OKLab 距離，0 = 一樣，約 1 = 黑白）
export function colorDiff(p, q) {
  const a = new Float32Array(6);
  toOklab(p[0], p[1], p[2], a, 0);
  toOklab(q[0], q[1], q[2], a, 3);
  return Math.hypot(a[0] - a[3], a[1] - a[4], a[2] - a[5]);
}

function fromOklab(L, A, B) {
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((c) => {
    c = clamp(c, 0, 1);
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
  });
}

export function loadImage(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('圖片載入失敗：' + src));
    im.src = src;
  });
}

function natSize(img) {
  const w = img.naturalWidth || img.width || 512;
  const h = img.naturalHeight || img.height || 512;
  return [w, h];
}

// 透明背景的圖（emoji、插圖）當作「圖示」，加上底色、留邊
export function isIconImage(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 32, 32);
  const d = x.getImageData(0, 0, 32, 32).data;
  let clear = 0, n = 0;
  for (let i = 0; i < 32; i++) {
    for (const [px, py] of [[i, 0], [i, 31], [0, i], [31, i]]) {
      n++;
      if (d[(py * 32 + px) * 4 + 3] < 128) clear++;
    }
  }
  return clear / n > 0.5;
}

const BGS = [
  [255, 214, 226], [214, 236, 255], [222, 247, 226], [255, 238, 196],
  [233, 222, 255], [204, 240, 240], [255, 226, 207],
];
export function pickBg(seed) {
  return BGS[seed % BGS.length];
}

// 依圖片顏色挑底色：避開跟圖裡主要顏色太像的底色（白色動物就不會跟淺色底混在一起）
const BG2 = [
  [255, 196, 218], [176, 214, 255], [186, 236, 200], [255, 222, 160],
  [214, 196, 255], [168, 226, 226], [255, 206, 180], [255, 238, 196], [222, 247, 226],
];
export function pickBgFor(img, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = 40;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 40, 40);
  const d = x.getImageData(0, 0, 40, 40).data;
  const px = [];
  const lab = new Float32Array(3);
  for (let i = 0; i < 1600; i++) {
    if (d[i * 4 + 3] < 160) continue;
    toOklab(d[i * 4], d[i * 4 + 1], d[i * 4 + 2], lab, 0);
    px.push([lab[0], lab[1], lab[2]]);
  }
  if (!px.length) return pickBg(seed);
  let best = null, bs = Infinity;
  BG2.forEach((bg, k) => {
    toOklab(bg[0], bg[1], bg[2], lab, 0);
    let near = 0;
    for (const p of px) {
      const dl = p[0] - lab[0], da = p[1] - lab[1], db = p[2] - lab[2];
      if (Math.sqrt(dl * dl * 1.4 + da * da + db * db) < 0.13) near++;
    }
    const score = near / px.length + ((k + seed) % BG2.length) * 0.002;
    if (score < bs) { bs = score; best = bg; }
  });
  return best;
}

// 計算裁切範圍與格子大小
function geometry(img, opt) {
  const [iw, ih] = natSize(img);
  let sx = 0, sy = 0, sw = iw, sh = ih, aspect;
  if (opt.crop) {
    sx = opt.crop.x * iw; sy = opt.crop.y * ih; sw = opt.crop.w * iw; sh = opt.crop.h * ih;
    aspect = sw / sh;
  } else if (opt.mode === 'icon') {
    aspect = 0.8;
  } else {
    aspect = sw / sh;
    const lo = 0.62, hi = 1.25;
    if (aspect > hi) { const nw = sh * hi; sx += (sw - nw) / 2; sw = nw; aspect = hi; }
    else if (aspect < lo) { const nh = sw / lo; sy += (sh - nh) / 2; sh = nh; aspect = lo; }
  }
  return { sx, sy, sw, sh, aspect };
}

// 把原圖畫到 (x,y,w,h) 方框裡（跟珠珠版同樣構圖）
export function drawOriginal(ctx, img, opt, x, y, w, h) {
  const g = geometry(img, opt);
  if (opt.mode === 'icon' && !opt.crop) {
    ctx.fillStyle = `rgb(${opt.bg || [255, 255, 255]})`;
    ctx.fillRect(x, y, w, h);
    // 兩色格子布底（跟珠珠版一樣，2×2 顆一格）
    if (opt.bg2 && opt.cols && opt.rows) {
      ctx.fillStyle = `rgb(${opt.bg2})`;
      const cw = w / opt.cols, ch = h / opt.rows;
      for (let by = 0; by < opt.rows; by += 2) for (let bx = 0; bx < opt.cols; bx += 2) {
        if (((bx >> 1) + (by >> 1)) & 1) ctx.fillRect(x + bx * cw, y + by * ch, Math.min(2, opt.cols - bx) * cw + 0.5, Math.min(2, opt.rows - by) * ch + 0.5);
      }
    }
    const pad = 0.1, bw = w * (1 - 2 * pad), bh = h * (1 - 2 * pad);
    const sc = Math.min(bw / g.sw, bh / g.sh), dw = g.sw * sc, dh = g.sh * sc;
    ctx.drawImage(img, g.sx, g.sy, g.sw, g.sh, x + (w - dw) / 2, y + (h - dh) / 2 + h * 0.02, dw, dh);
  } else {
    ctx.drawImage(img, g.sx, g.sy, g.sw, g.sh, x, y, w, h);
  }
}

// 大圖先一半一半縮小，Safari 縮圖才不會鋸齒
function stepDown(img, sx, sy, sw, sh, W, H) {
  let src = img, x0 = sx, y0 = sy, w0 = sw, h0 = sh;
  while (w0 > W * 2.5 && h0 > H * 2.5) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 / 2));
    c.height = Math.max(1, Math.round(h0 / 2));
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, x0, y0, w0, h0, 0, 0, c.width, c.height);
    src = c; x0 = 0; y0 = 0; w0 = c.width; h0 = c.height;
  }
  return [src, x0, y0, w0, h0];
}

export function makeGrid(img, opt) {
  const g = geometry(img, opt);
  const beads = opt.beads || 300;
  let cols = Math.max(6, Math.round(Math.sqrt(beads * g.aspect)));
  let rows = Math.max(6, Math.round(beads / cols));
  cols = Math.min(cols, 34); rows = Math.min(rows, 42);
  const S = 6, W = cols * S, H = rows * S;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (opt.mode === 'icon' && !opt.crop) {
    drawOriginal(ctx, img, opt, 0, 0, W, H);
  } else {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    const [src, x0, y0, w0, h0] = stepDown(img, g.sx, g.sy, g.sw, g.sh, W, H);
    ctx.drawImage(src, x0, y0, w0, h0, 0, 0, W, H);
  }
  const px = ctx.getImageData(0, 0, W, H).data;
  const n = W * H;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) toOklab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], lab, i * 3);

  // k-means（OKLab）
  const target = clamp(opt.colors || 8, 3, 14);
  // 名畫、照片：先多抽幾種顏色，再把最像的合併到目標數量（藍、黃這種少量但重要的顏色才留得住）
  const K = opt.mode === 'icon' ? target : Math.min(18, target + 5);
  const rng = mulberry32((opt.seed || 1) ^ 0x9e3779b9);
  const step = Math.max(1, Math.floor(n / 7000));
  const sample = [];
  for (let i = 0; i < n; i += step) sample.push(i);
  const cen = new Float32Array(K * 3);
  const wL = opt.mode === 'icon' ? 1.4 : 0.8, wC = opt.mode === 'icon' ? 1 : 1.6;
  const d2 = (i, k) => {
    const a = lab[i * 3] - cen[k * 3], b = lab[i * 3 + 1] - cen[k * 3 + 1], c = lab[i * 3 + 2] - cen[k * 3 + 2];
    return a * a * wL + (b * b + c * c) * wC;
  };
  // k-means++ 起始點
  let first = sample[Math.floor(rng() * sample.length)];
  cen.set(lab.subarray(first * 3, first * 3 + 3), 0);
  const best = new Float32Array(sample.length).fill(Infinity);
  for (let k = 1; k < K; k++) {
    let sum = 0;
    for (let s = 0; s < sample.length; s++) {
      const v = d2(sample[s], k - 1);
      if (v < best[s]) best[s] = v;
      sum += best[s];
    }
    let r = rng() * sum, pick = sample[sample.length - 1];
    for (let s = 0; s < sample.length; s++) { r -= best[s]; if (r <= 0) { pick = sample[s]; break; } }
    cen.set(lab.subarray(pick * 3, pick * 3 + 3), k * 3);
  }
  const acc = new Float64Array(K * 4);
  for (let it = 0; it < 14; it++) {
    acc.fill(0);
    for (const i of sample) {
      let bk = 0, bv = Infinity;
      for (let k = 0; k < K; k++) { const v = d2(i, k); if (v < bv) { bv = v; bk = k; } }
      acc[bk * 4] += lab[i * 3]; acc[bk * 4 + 1] += lab[i * 3 + 1]; acc[bk * 4 + 2] += lab[i * 3 + 2]; acc[bk * 4 + 3]++;
    }
    for (let k = 0; k < K; k++) {
      const c = acc[k * 4 + 3];
      if (c) { cen[k * 3] = acc[k * 4] / c; cen[k * 3 + 1] = acc[k * 4 + 1] / c; cen[k * 3 + 2] = acc[k * 4 + 2] / c; }
    }
  }
  // 每顆珠珠取格子裡最多的顏色（邊緣比較俐落）
  const cells = cols * rows;
  const votes = new Uint16Array(cells * K);
  for (let y = 0; y < H; y++) {
    const cy = Math.floor(y / S);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let bk = 0, bv = Infinity;
      for (let k = 0; k < K; k++) { const v = d2(i, k); if (v < bv) { bv = v; bk = k; } }
      votes[(cy * cols + Math.floor(x / S)) * K + bk]++;
    }
  }
  // 少見的顏色（眼睛、嘴巴、輪廓）加權，小細節才不會被大片顏色吃掉
  const share = new Float64Array(K);
  for (let c = 0; c < cells; c++) for (let k = 0; k < K; k++) share[k] += votes[c * K + k];
  const wt = Array.from(share, (s) => clamp(Math.pow(Math.max(s, 1) / n, -0.4), 1, 6));
  const lbl = new Uint8Array(cells);
  for (let c = 0; c < cells; c++) {
    let bk = 0, bv = -1;
    for (let k = 0; k < K; k++) { const v = votes[c * K + k] * wt[k]; if (v > bv) { bv = v; bk = k; } }
    lbl[c] = bk;
  }
  // 合併太像的顏色、去掉太少的顏色
  const count = new Int32Array(K);
  for (const l of lbl) count[l]++;
  const map = Array.from({ length: K }, (_, k) => k);
  const root = (k) => { while (map[k] !== k) k = map[k]; return k; };
  const cdist = (a, b) => {
    const x = cen[a * 3] - cen[b * 3], y = cen[a * 3 + 1] - cen[b * 3 + 1], z = cen[a * 3 + 2] - cen[b * 3 + 2];
    return Math.sqrt(x * x * wL + (y * y + z * z) * wC);
  };
  const mergeD = opt.mode === 'icon' ? 0.085 : 0.07;
  const minCells = Math.max(3, Math.round(cells * 0.008));
  for (let guard = 0; guard < 40; guard++) {
    const alive = [];
    for (let k = 0; k < K; k++) if (root(k) === k && count[k] > 0) alive.push(k);
    if (alive.length <= 2) break;
    let ba = -1, bb = -1, bd = Infinity;
    for (let i = 0; i < alive.length; i++)
      for (let j = i + 1; j < alive.length; j++) {
        const dd = cdist(alive[i], alive[j]);
        if (dd < bd) { bd = dd; ba = alive[i]; bb = alive[j]; }
      }
    let small = -1;
    for (const k of alive) if (count[k] < minCells && (small < 0 || count[k] < count[small])) small = k;
    if (small >= 0) {
      let nb = -1, nd = Infinity;
      for (const k of alive) if (k !== small) { const dd = cdist(small, k); if (dd < nd) { nd = dd; nb = k; } }
      map[small] = nb; count[nb] += count[small]; count[small] = 0;
    } else if (bd < mergeD || alive.length > target) {
      const [big, sm] = count[ba] >= count[bb] ? [ba, bb] : [bb, ba];
      map[sm] = big; count[big] += count[sm]; count[sm] = 0;
    } else break;
  }
  const remap = new Int16Array(K).fill(-1);
  let P = 0;
  for (let k = 0; k < K; k++) if (root(k) === k && count[k] > 0) remap[k] = P++;
  const out = new Uint8Array(cells);
  for (let c = 0; c < cells; c++) out[c] = remap[root(lbl[c])];
  // 照片、名畫：把孤零零的雜點併到周圍顏色，色塊比較清楚、好玩
  if (opt.mode !== 'icon') {
    const cnt = new Int16Array(P);
    for (let pass = 0; pass < 1; pass++) {
      const nx = out.slice();
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        cnt.fill(0);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy, xx = x + dx;
          if ((dx || dy) && yy >= 0 && xx >= 0 && yy < rows && xx < cols) cnt[out[yy * cols + xx]]++;
        }
        const me = out[y * cols + x];
        if (cnt[me] === 0) {
          let bk = me, bv = -1;
          for (let k = 0; k < P; k++) if (cnt[k] > bv) { bv = cnt[k]; bk = k; }
          nx[y * cols + x] = bk;
        }
      }
      out.set(nx);
    }
  }
  // 調色盤：各顏色的平均，再稍微提高鮮豔度
  const sum = new Float64Array(P * 4);
  // （用合併前的歸屬來算，去雜點換掉的格子不能把別的顏色混進來，不然會變灰）
  for (let c = 0; c < cells; c++) {
    const k = root(lbl[c]);
    const p = remap[k];
    sum[p * 4] += cen[k * 3] * 1; sum[p * 4 + 1] += cen[k * 3 + 1]; sum[p * 4 + 2] += cen[k * 3 + 2]; sum[p * 4 + 3]++;
  }
  const boost = opt.mode === 'icon' ? 1.12 : 1.22; // 名畫、照片比較灰，珠珠要鮮豔一點
  const palette = [];
  for (let p = 0; p < P; p++) {
    const c = sum[p * 4 + 3] || 1;
    const L = sum[p * 4] / c, A = sum[p * 4 + 1] / c * boost, B = sum[p * 4 + 2] / c * boost;
    palette.push(fromOklab(clamp(L, 0.12, 0.97), A, B));
  }
  const grid = { cols, rows, cells: out, palette };
  const skip = new Set();
  if (opt.mode === 'icon' && !opt.crop && opt.bg) for (const k of addGingham(grid, opt.bg)) skip.add(k);
  splitDominant(grid, skip);
  return grid;
}

// 格子布第二個底色（比 BG2 鮮豔一點，跟淺色底才分得開）
const BG3 = [
  [255, 160, 190], [130, 185, 255], [130, 215, 160], [255, 200, 90],
  [185, 150, 255], [100, 205, 205], [255, 165, 120], [240, 140, 230],
];
const labOf = (c) => { const a = new Float32Array(3); toOklab(c[0], c[1], c[2], a, 0); return a; };
const labD = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const inChecker = (x, y) => ((x >> 1) + (y >> 1)) & 1;

// 圖示的底色常常佔一大半；同一種顏色超過一半，就沒辦法「每顆都放錯」。
// 所以把底色鋪成兩色格子布（2×2 顆一格），每種顏色都不會超過一半
function addGingham(grid, bg) {
  const { cols, rows, cells, palette } = grid;
  const pl = palette.map(labOf), bl = labOf(bg);
  let bi = 0;
  for (let k = 1; k < pl.length; k++) if (labD(pl[k], bl) < labD(pl[bi], bl)) bi = k;
  let n = 0;
  for (const c of cells) if (c === bi) n++;
  if (n < cells.length * 0.3) return []; // 底色不多就不用
  // 第二個底色：先要跟第一個底色差很多（放錯才看得出來），再盡量不像圖裡其他顏色
  let best = BG3[0], bs = -Infinity;
  for (const cand of BG3) {
    const cl = labOf(cand);
    let m = Infinity;
    for (let k = 0; k < pl.length; k++) if (k !== bi) m = Math.min(m, labD(cl, pl[k]));
    const s = Math.min(labD(cl, pl[bi]), 0.2) * 2 + Math.min(m, 0.15);
    if (s > bs) { bs = s; best = cand; }
  }
  const k2 = palette.length;
  palette.push(best.slice());
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = y * cols + x;
    if (cells[i] === bi && inChecker(x, y)) cells[i] = k2;
  }
  grid.bg2 = best;
  return [bi, k2]; // 格子布的兩個顏色本來就分得很開，不用再拆
}

// 某個顏色佔太多（例如大片天空、深色背景）：那個顏色的一半格子換成深一點／淺一點的同色，
// 不然全部錯開以後，這個顏色的珠珠會在別的地方連成一大片
function splitDominant(grid, skip) {
  const { cols, rows, cells, palette } = grid;
  const N = cells.length;
  const K0 = palette.length;
  for (let k = 0; k < K0; k++) {
    if (skip.has(k)) continue;
    let n = 0, n1 = 0, n2 = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (cells[y * cols + x] !== k) continue;
      n++;
      if (inChecker(x, y)) n1++;
      if ((y >> 1) & 1) n2++;
    }
    if (n <= N * 0.3) continue;
    // 用 2×2 棋盤格分；分得太不平均就改用每兩排分
    const useChecker = Math.abs(n1 - n / 2) <= Math.abs(n2 - n / 2);
    const a = labOf(palette[k]);
    const L = a[0] > 0.6 ? a[0] - 0.13 : a[0] + 0.13;
    const k2 = palette.length;
    palette.push(fromOklab(L, a[1], a[2]));
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (cells[i] === k && (useChecker ? inChecker(x, y) : (y >> 1) & 1)) cells[i] = k2;
    }
  }
}

// 用珠珠畫縮圖
export function drawGridThumb(canvas, grid, cssSize) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cs = Math.max(2, Math.floor((cssSize * dpr) / Math.max(grid.cols, grid.rows)));
  canvas.width = grid.cols * cs;
  canvas.height = grid.rows * cs;
  const x = canvas.getContext('2d');
  x.fillStyle = '#ece6f6';
  x.fillRect(0, 0, canvas.width, canvas.height);
  const css = grid.palette.map((p) => `rgb(${p})`);
  x.lineWidth = Math.max(0.6, cs * 0.07);
  x.strokeStyle = 'rgba(80,50,120,.16)';
  for (let i = 0; i < grid.cells.length; i++) {
    const c = grid.cells[i];
    x.fillStyle = css[c];
    x.beginPath();
    x.arc((i % grid.cols + 0.5) * cs, (Math.floor(i / grid.cols) + 0.5) * cs, cs * 0.45, 0, Math.PI * 2);
    x.fill();
    if (cs >= 4) x.stroke();
  }
}

// 教學關用的小雞圖（程式畫的，五官畫大一點，珠珠才看得出來）
export function chickPicture() {
  const c = document.createElement('canvas');
  c.width = 200; c.height = 200;
  const x = c.getContext('2d');
  x.fillStyle = '#ffc61a';
  x.beginPath(); x.ellipse(88, 34, 12, 24, -0.4, 0, Math.PI * 2); x.ellipse(112, 32, 11, 22, 0.4, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ffd84d';
  x.beginPath(); x.arc(100, 114, 78, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#3b2f4a';
  x.beginPath(); x.arc(70, 100, 17, 0, Math.PI * 2); x.arc(130, 100, 17, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ff8fa3';
  x.beginPath(); x.ellipse(50, 136, 17, 12, 0, 0, Math.PI * 2); x.ellipse(150, 136, 17, 12, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ff8a1f';
  x.beginPath(); x.moveTo(78, 124); x.lineTo(122, 124); x.lineTo(100, 156); x.closePath(); x.fill();
  return c;
}
