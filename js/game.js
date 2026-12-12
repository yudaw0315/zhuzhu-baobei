// 遊戲本體：盤面、點一串、入口盒、逆時針轉盤、自動送回、容量、過關／失敗
import { clamp, lerp, easeOutCubic, easeOutBack, roundRect } from './util.js?v=1212-180753';
import { sfx, vibrate } from './audio.js?v=1212-180753';
import { drawOriginal } from './beads.js?v=1212-180753';

const LAP_SEC = 7.5;
const PANEL = '#fffaf3';
// 每格底下墊一塊「正確顏色」的方塊；珠珠比格子小一點（四個角露出底色），放錯的珠珠和底色不同，一眼就看得出來
const BEAD = 0.9;

function mix(c, t, k) {
  return `rgb(${Math.round(lerp(c[0], t[0], k))},${Math.round(lerp(c[1], t[1], k))},${Math.round(lerp(c[2], t[2], k))})`;
}

export class Game {
  constructor(canvas, hooks = {}) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.hooks = hooks;
    this.layer = document.createElement('canvas');
    this.lctx = this.layer.getContext('2d');
    this.sprites = new Map();
    this.running = false;
    this.speed = 1;
    this.fancy = true;   // 珠珠閃亮動態（設定可以關）
    this._loop = this._loop.bind(this);
    canvas.addEventListener('pointerdown', (e) => this._pointer(e));
  }

  // ---------- 載入 ----------
  load(level, saved) {
    const g = level.grid;
    this.level = level;
    this.cols = g.cols; this.rows = g.rows; this.N = g.cols * g.rows;
    this.target = g.cells;
    this.pal = g.palette;
    this.K = g.palette.length;
    this.cap = saved?.cap ?? level.cap;
    this.cur = Int8Array.from(saved?.cur ?? level.cur);
    this.reserved = new Uint8Array(this.N);
    this.slots = new Int8Array(this.cap).fill(-1);
    if (saved?.slots) saved.slots.forEach((c, i) => { if (i < this.cap) this.slots[i] = c; });
    this.inlet = saved?.inlet ? saved.inlet.slice() : [];
    this.phase = saved?.phase ?? 0;
    this.elapsed = saved?.elapsed ?? 0;
    this.flyers = []; this.fx = []; this.anim = new Map();
    this.incoming = 0; this.combo = 0; this.lastDrop = 0;
    this.hint = null; this.over = false; this.winT = 0;
    this.twinkles = []; this.nextTw = 0;
    this.ver = 1; this.checked = 0; this.stuckT = 0; this.warned = false;
    this.now = performance.now() / 1000;
    this.waveT0 = this.now + 3; this.waveCyc = -1; this.waveD = -1;
    this.tut = level.tutorial && !saved ? { step: 0 } : null;
    this.colorLeft = new Int32Array(this.K);
    this.colorHad = new Uint8Array(this.K);
    this.wrong = 0;
    for (let i = 0; i < this.N; i++) {
      if (level.cur[i] !== this.target[i]) this.colorHad[this.target[i]] = 1;
      if (this.cur[i] !== this.target[i]) { this.wrong++; this.colorLeft[this.target[i]]++; }
    }
    // 送回時優先找離「⌃⌃」近的空位
    const mid = (this.cols - 1) / 2;
    this.order = Array.from({ length: this.N }, (_, i) => i).sort((a, b) => {
      const da = (this.rows - 1 - ((a / this.cols) | 0)) ** 2 * 1.5 + (a % this.cols - mid) ** 2;
      const db = (this.rows - 1 - ((b / this.cols) | 0)) ** 2 * 1.5 + (b % this.cols - mid) ** 2;
      return da - db;
    });
    this.resize();
    if (this.tut) this._tutStep();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastT = 0;
    requestAnimationFrame(this._loop);
  }
  stop() { this.running = false; }

  // ---------- 版面 ----------
  resize() {
    const host = this.cv.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.dpr = dpr; this.W = host.width; this.H = host.height;
    this.cv.width = Math.round(this.W * dpr); this.cv.height = Math.round(this.H * dpr);
    this.layer.width = this.cv.width; this.layer.height = this.cv.height;
    const beltH = clamp(this.H * 0.25, 112, 168);
    const pad = 10, top = 8, bottom = this.H - beltH - 30;
    const bw = this.W - pad * 2 - 12, bh = bottom - top - 12;
    this.cs = Math.min(bw / this.cols, bh / this.rows);
    const gw = this.cs * this.cols, gh = this.cs * this.rows;
    this.bx = (this.W - gw) / 2;
    this.by = top + 6 + (bh - gh) / 2;
    this.panel = { x: this.bx - 6, y: this.by - 6, w: gw + 12, h: gh + 12 };
    this._layoutBelt(Math.min(this.W - pad * 2, 540), beltH - 10, this.W / 2, this.H - beltH / 2 - 4);
    this.sprites.clear();
    this._drawLayer();
  }

  _layoutBelt(w, h, cx, cy) {
    let d = 16, B;
    for (let it = 0; it < 4; it++) {
      const lane = d * 1.45;
      const R = Math.max(10, (h - lane) / 2);
      const a = Math.max(20, (w - lane) / 2 - R);
      const P = 4 * a + 2 * Math.PI * R;
      B = { cx, cy, a, R, lane, P, w, h, d };
      d = clamp((P / this.cap) * 0.84, 7, Math.min(this.cs * 1.15, 24));
    }
    B.d = d; B.lane = d * 1.45;
    B.uIn = B.a;               // 入口：上排最左邊
    B.fIn = (B.uIn / B.P) * this.cap;
    const pin = this.beltPoint(B, B.uIn);
    B.box = { x: pin.x - d * 0.2, y: pin.y - d * 1.55, w: d * 1.7, h: d * 2.3 };
    B.drop = this.beltPoint(B, 0);
    this.belt = B;
  }

  // 逆時針：從正上方往左 → 左半圓往下 → 下排往右 → 右半圓往上 → 回到正上方
  beltPoint(B, u) {
    const { cx, cy, a, R, P } = B;
    u = ((u % P) + P) % P;
    if (u < a) return { x: cx - u, y: cy - R };
    u -= a;
    const half = Math.PI * R;
    if (u < half) { const t = u / R; return { x: cx - a - Math.sin(t) * R, y: cy - Math.cos(t) * R }; }
    u -= half;
    if (u < 2 * a) return { x: cx - a + u, y: cy + R };
    u -= 2 * a;
    if (u < half) { const t = u / R; return { x: cx + a + Math.sin(t) * R, y: cy + Math.cos(t) * R }; }
    u -= half;
    return { x: cx + a - u, y: cy - R };
  }
  slotPos(k) { return this.beltPoint(this.belt, ((k + this.phase) / this.cap) * this.belt.P); }
  cellXY(i) { return { x: this.bx + (i % this.cols + 0.5) * this.cs, y: this.by + (((i / this.cols) | 0) + 0.5) * this.cs }; }

  // ---------- 珠珠圖樣 ----------
  // 糖果玻璃珠：柔和陰影、亮面、底部透光、一個小亮點（畫一次就存起來，每幀只是貼圖）
  _sprite(c, size) {
    const key = c * 10000 + Math.round(size * this.dpr * 4);
    let s = this.sprites.get(key);
    if (s) return s;
    const px = Math.max(4, Math.round(size * this.dpr));
    const pad = Math.ceil(px * 0.24);
    const cv = document.createElement('canvas');
    cv.width = cv.height = px + pad * 2;
    const x = cv.getContext('2d');
    const r = px / 2, cx = pad + r, cy = pad + r, br = r * 0.93;
    const col = this.pal[c];
    const rgba = (q, a) => `rgba(${q[0]},${q[1]},${q[2]},${a})`;
    const tint = (t, k) => col.map((v, j) => Math.round(lerp(v, t[j], k)));
    const circle = (rr) => { x.beginPath(); x.arc(cx, cy, rr, 0, Math.PI * 2); };
    // 柔和的落地陰影
    x.save();
    x.shadowColor = 'rgba(60,30,90,.32)'; x.shadowBlur = r * 0.3; x.shadowOffsetY = r * 0.14;
    x.fillStyle = `rgb(${col})`; circle(br); x.fill();
    x.restore();
    // 球體：左上亮、右下暗
    const gr = x.createRadialGradient(cx - r * 0.32, cy - r * 0.38, r * 0.04, cx + r * 0.04, cy + r * 0.06, r * 1.02);
    gr.addColorStop(0, mix(col, [255, 255, 255], 0.55));
    gr.addColorStop(0.3, mix(col, [255, 255, 255], 0.14));
    gr.addColorStop(0.7, `rgb(${col})`);
    gr.addColorStop(1, mix(col, [35, 18, 55], 0.4));
    x.fillStyle = gr; circle(br); x.fill();
    // 底部透光（像玻璃珠）
    x.save(); circle(br); x.clip();
    const lt = tint([255, 255, 255], 0.5);
    const g2 = x.createRadialGradient(cx + r * 0.12, cy + r * 1.0, 0, cx + r * 0.12, cy + r * 1.0, r * 0.78);
    g2.addColorStop(0, rgba(lt, 0.6)); g2.addColorStop(1, rgba(lt, 0));
    x.fillStyle = g2; x.fillRect(0, 0, cv.width, cv.height);
    x.restore();
    // 細細的深色邊，和同色底塊分得開
    x.strokeStyle = rgba(tint([30, 15, 50], 0.5), 0.45); x.lineWidth = Math.max(0.6, r * 0.07);
    circle(br - x.lineWidth / 2); x.stroke();
    // 亮面
    x.save();
    x.translate(cx - r * 0.3, cy - r * 0.4); x.rotate(-0.6); x.scale(1, 0.62);
    const g3 = x.createRadialGradient(0, 0, 0, 0, 0, r * 0.44);
    g3.addColorStop(0, 'rgba(255,255,255,.85)'); g3.addColorStop(0.55, 'rgba(255,255,255,.3)'); g3.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g3; x.beginPath(); x.arc(0, 0, r * 0.44, 0, Math.PI * 2); x.fill();
    x.restore();
    // 小亮點
    x.fillStyle = 'rgba(255,255,255,.95)';
    x.beginPath(); x.arc(cx - r * 0.36, cy - r * 0.44, Math.max(0.7, r * 0.1), 0, Math.PI * 2); x.fill();
    s = { cv, full: (px + pad * 2) / this.dpr / size };
    this.sprites.set(key, s);
    return s;
  }
  bead(ctx, c, x, y, size, scale = 1, alpha = 1) {
    const s = this._sprite(c, size);
    const f = size * s.full * scale;
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.drawImage(s.cv, x - f / 2, y - f / 2, f, f);
    if (alpha !== 1) ctx.globalAlpha = 1;
  }
  // 壓扁／拉長（果凍彈跳用）
  beadXY(ctx, c, x, y, size, sx, sy) {
    const s = this._sprite(c, size);
    const f = size * s.full;
    ctx.drawImage(s.cv, x - (f * sx) / 2, y - (f * sy) / 2, f * sx, f * sy);
  }
  // 沿著飛的方向拉長（像軟糖被甩出去）
  beadDir(ctx, c, x, y, size, ang, st, scale = 1, alpha = 1) {
    const s = this._sprite(c, size);
    const f = size * s.full * scale;
    ctx.save();
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.translate(x, y); ctx.rotate(ang); ctx.scale(1 + st, 1 - st * 0.55); ctx.rotate(-ang);
    ctx.drawImage(s.cv, -f / 2, -f / 2, f, f);
    ctx.restore();
  }

  // ---------- 果凍 Q 彈 ----------
  // 彈簧：先壓扁、再拉長、來回晃幾下慢慢停住（底部貼著格子，像果凍放在桌上）
  _drawJelly(ctx, c, px, py, size, t, a) {
    const r = size * 0.465;
    let sx = 1, sy = 1, y = py;
    const hopT = a.hop ? 0.26 : 0;
    if (t < hopT) {
      // 跳起來的時候變瘦長
      const k = Math.sin((t / hopT) * Math.PI);
      y -= a.hop * this.cs * k;
      sx = 1 - 0.1 * k; sy = 1 + 0.15 * k;
    } else {
      const tt = t - hopT;
      const w = a.amp * Math.exp(-tt * 5.2) * Math.sin(tt * Math.PI * 2 * 3.3);
      sx = 1 + w; sy = 1 / (1 + w);
      y += r * (1 - sy);
    }
    this.beadXY(ctx, c, px, y, size, sx, sy);
    if (a.flash && t < 0.55) {
      ctx.fillStyle = `rgba(255,255,255,${0.45 * Math.sin((t / 0.55) * Math.PI)})`;
      ctx.beginPath(); ctx.ellipse(px, y, r * sx, r * sy, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
  // 讓一顆珠珠 Q 彈一下
  _jellyAt(i, o) {
    const hop = o.hop || 0;
    this.anim.set(i, { kind: 'jelly', t0: this.now + (o.delay || 0), dur: (hop ? 0.26 : 0) + (o.dur || 0.9), amp: o.amp, hop, flash: !!o.flash });
    this.redraw(i);
  }
  // 旁邊的珠珠跟著抖一抖（整盤像一大塊果凍）
  _ripple(cells, amp, reach = 2) {
    const inG = new Set(cells), near = new Map();
    for (const i of cells) {
      const cx = i % this.cols, cy = (i / this.cols) | 0;
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const d = Math.abs(dx) + Math.abs(dy);
        if (!d || d > reach) continue;
        const xx = cx + dx, yy = cy + dy;
        if (xx < 0 || yy < 0 || xx >= this.cols || yy >= this.rows) continue;
        const j = yy * this.cols + xx;
        if (!inG.has(j) && (!near.has(j) || near.get(j) > d)) near.set(j, d);
      }
    }
    for (const [j, d] of near) {
      if (this.cur[j] < 0 || this.anim.has(j)) continue;
      this._jellyAt(j, { amp: amp / d, delay: 0.04 * d, dur: 0.75 });
    }
  }
  // 閒著的時候，每隔幾秒一道果凍波從左上滾到右下：珠珠輪流輕輕跳一下、Q 彈一下
  // （對錯珠珠都一樣，不會洩漏答案）
  _waveTick() {
    const PERIOD = 7, DUR = 1.5;
    const el = this.now - this.waveT0;
    if (el < 0) return;
    const cyc = Math.floor(el / PERIOD), pos = el - cyc * PERIOD;
    if (cyc !== this.waveCyc) { this.waveCyc = cyc; this.waveD = -1; }
    const maxD = this.cols + this.rows - 2;
    const front = Math.min(maxD, Math.floor((pos / DUR) * (maxD + 1)));
    while (this.waveD < front) {
      const d = ++this.waveD;
      for (let r = Math.max(0, d - this.cols + 1); r <= Math.min(this.rows - 1, d); r++) {
        const i = r * this.cols + (d - r);
        if (this.cur[i] >= 0 && !this.anim.has(i)) this._jellyAt(i, { amp: 0.1, hop: 0.13, dur: 0.6 });
      }
    }
  }

  // ---------- 盤面圖層 ----------
  _drawLayer() {
    const x = this.lctx;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, this.W, this.H);
    const p = this.panel;
    x.save();
    x.shadowColor = 'rgba(120,80,170,.25)'; x.shadowBlur = 18; x.shadowOffsetY = 6;
    roundRect(x, p.x, p.y, p.w, p.h, 16);
    x.fillStyle = PANEL; x.fill();
    x.restore();
    for (let i = 0; i < this.N; i++) this._paintTile(x, i);
    for (let i = 0; i < this.N; i++) this._paintCell(x, i);
  }
  // 方塊底色＝這一格正確的顏色（稍微壓暗一點，珠珠的邊才看得出來）
  _paintTile(x, i) {
    const { x: cx, y: cy } = this.cellXY(i);
    const h = this.cs / 2, t = this.pal[this.target[i]];
    x.fillStyle = mix(t, [45, 30, 60], 0.14);
    x.fillRect(cx - h - 0.3, cy - h - 0.3, this.cs + 0.6, this.cs + 0.6);
  }
  _paintCell(x, i) {
    const { x: cx, y: cy } = this.cellXY(i);
    const c = this.cur[i];
    if (c < 0 || this.anim.has(i)) {
      if (c < 0) {
        // 空格：方塊中間一個凹槽
        const t = this.pal[this.target[i]];
        x.fillStyle = mix(t, [30, 20, 45], 0.35);
        x.beginPath(); x.arc(cx, cy, this.cs * 0.3, 0, Math.PI * 2); x.fill();
        x.fillStyle = 'rgba(255,255,255,.18)';
        x.beginPath(); x.arc(cx, cy + this.cs * 0.06, this.cs * 0.26, 0, Math.PI); x.fill();
      }
      return;
    }
    this.bead(x, c, cx, cy, this.cs * BEAD);
  }
  // 重畫一格（連同旁邊溢出的陰影）
  redraw(i) {
    const x = this.lctx;
    const { x: cx, y: cy } = this.cellXY(i);
    const h = this.cs / 2;
    x.save();
    x.beginPath(); x.rect(cx - h, cy - h, this.cs, this.cs); x.clip();
    this._paintTile(x, i);
    const col = i % this.cols, row = (i / this.cols) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const r = row + dy, c = col + dx;
      if (r < 0 || c < 0 || r >= this.rows || c >= this.cols) continue;
      this._paintCell(x, r * this.cols + c);
    }
    x.restore();
  }

  // ---------- 規則 ----------
  beltCount() { let n = 0; for (const s of this.slots) if (s >= 0) n++; return n; }
  load_() { return this.beltCount() + this.inlet.length + this.incoming; }
  free() { return this.cap - this.load_(); }

  groupAt(i) {
    const c = this.cur[i];
    if (c < 0 || c === this.target[i]) return null;
    const out = [i], seen = new Set(out);
    for (let h = 0; h < out.length; h++) {
      const j = out[h], x = j % this.cols;
      const nb = [];
      if (x > 0) nb.push(j - 1);
      if (x < this.cols - 1) nb.push(j + 1);
      if (j >= this.cols) nb.push(j - this.cols);
      if (j + this.cols < this.N) nb.push(j + this.cols);
      for (const k of nb) if (!seen.has(k) && this.cur[k] === c && this.target[k] !== c) { seen.add(k); out.push(k); }
    }
    return out;
  }
  allGroups() {
    const seen = new Uint8Array(this.N), out = [];
    for (let i = 0; i < this.N; i++) {
      if (seen[i]) continue;
      const g = this.groupAt(i);
      if (!g) continue;
      for (const j of g) seen[j] = 1;
      out.push(g);
    }
    return out;
  }
  holesFree() {
    const h = new Int32Array(this.K);
    for (let i = 0; i < this.N; i++) if (this.cur[i] < 0 && !this.reserved[i]) h[this.target[i]]++;
    return h;
  }
  findHole(c) {
    for (const i of this.order) if (this.cur[i] < 0 && this.target[i] === c && !this.reserved[i]) return i;
    return -1;
  }
  isStuck() {
    if (this.over || this.flyers.length || this.incoming) return false;
    const holes = this.holesFree();
    for (const s of this.slots) if (s >= 0 && holes[s] > 0) return false;
    for (const c of this.inlet) if (holes[c] > 0) return false;
    if (!this.beltCount() && !this.inlet.length) return false;
    const free = this.free();
    for (const g of this.allGroups()) if (g.length <= free) return false;
    return true;
  }

  tap(i) {
    if (this.over) return;
    const g = this.groupAt(i);
    if (!g) {
      if (this.cur[i] >= 0) { this._wiggle(i); sfx.wrong(); }
      return;
    }
    if (this.tut && this.tut.want && !this.tut.want.includes(i)) {
      this.hooks.say?.('先點發亮的那一串喔！');
      return;
    }
    if (g.length > this.free()) {
      for (const j of g) this._wiggle(j);
      sfx.wrong(); vibrate(30);
      this.hooks.toast?.(`轉盤放不下 ${g.length} 顆了`);
      return;
    }
    this.pick(g);
  }

  pick(g) {
    const c = this.cur[g[0]];
    const box = this.belt.box;
    const to = { x: box.x + box.w / 2, y: box.y + box.h * 0.3 };
    g.sort((a, b) => {
      const pa = this.cellXY(a), pb = this.cellXY(b);
      return Math.hypot(pa.x - to.x, pa.y - to.y) - Math.hypot(pb.x - to.x, pb.y - to.y);
    });
    g.forEach((i, k) => {
      const from = this.cellXY(i);
      this.cur[i] = -1;
      this.redraw(i);
      this.incoming++;
      const dist = Math.hypot(from.x - to.x, from.y - to.y);
      // 先壓扁 0.1 秒（蓄力），再彈出去
      this.flyers.push({ kind: 'in', c, from, to, t0: this.now + 0.1 + k * 0.035, pre: 0.1, dur: 0.38 + dist / 1600, s0: this.cs * BEAD, s1: this.belt.d, arc: -60 - dist * 0.15 });
    });
    if (this.fancy) this._ripple(g, 0.16, 1);
    this.hint = null;
    this.ver++;
    sfx.pick(g.length); vibrate(12);
    this.hooks.picked?.();
    this.hooks.change?.();
    if (this.tut) this._tutAfterPick();
  }

  _land(f) {
    const i = f.cell;
    this.cur[i] = f.c;
    this.reserved[i] = 0;
    this.wrong--;
    this.colorLeft[f.c]--;
    this._jellyAt(i, { amp: 0.34 });          // 落地：壓扁 → 彈回來 → 晃幾下
    if (this.fancy) this._ripple([i], 0.15, 2); // 旁邊的珠珠也跟著抖
    this.fx.push({ kind: 'ring', x: f.to.x, y: f.to.y, t0: this.now, dur: 0.45, c: f.c, r: this.cs });
    if (this.now - this.lastDrop < 1.1) this.combo++; else this.combo = 0;
    this.lastDrop = this.now;
    sfx.pop(this.combo); vibrate(6);
    this.ver++;
    if (this.colorLeft[f.c] === 0 && this.colorHad[f.c]) this._colorDone(f.c, i);
    if (this.wrong === 0) this._win();
    else this.hooks.change?.();
    if (this.tut && this.tut.step === 2) this._tutDone();
  }

  _colorDone(c, from) {
    const p0 = this.cellXY(from);
    for (let i = 0; i < this.N; i++) {
      if (this.target[i] !== c) continue;
      const p = this.cellXY(i);
      const dist = Math.hypot(p.x - p0.x, p.y - p0.y) / this.cs;
      this._jellyAt(i, { amp: 0.16, hop: 0.32, flash: true, delay: 0.15 + dist * 0.025, dur: 0.75 });
    }
    for (let k = 0; k < 10; k++) {
      this.fx.push({ kind: 'star', x: p0.x, y: p0.y, vx: (Math.random() - 0.5) * 340, vy: -Math.random() * 300 - 80, t0: this.now, dur: 1, rot: Math.random() * 6 });
    }
    sfx.colorDone(); vibrate(20);
    if (this.wrong > 0) this.hooks.colorDone?.(c);
  }

  _win() {
    this.over = true;
    this.winT = this.now;
    this.hint = null;
    const mid = { x: this.bx + this.cs * this.cols / 2, y: this.by + this.cs * this.rows / 2 };
    for (let i = 0; i < this.N; i++) {
      const p = this.cellXY(i);
      const dist = Math.hypot(p.x - mid.x, p.y - mid.y) / this.cs;
      this.anim.set(i, { kind: 'jelly', t0: this.now + 0.1 + dist * 0.03, dur: 0.26 + 0.8, amp: 0.15, hop: 0.3, flash: true });
    }
    this._drawLayer();
    const cols = ['#ff8fb8', '#ffd84d', '#6fe3c1', '#7cc8ff', '#b69cff', '#ffa86b'];
    for (let k = 0; k < 90; k++) {
      this.fx.push({ kind: 'conf', x: this.W * Math.random(), y: -20 - Math.random() * 200, vx: (Math.random() - 0.5) * 80, vy: 120 + Math.random() * 160, t0: this.now, dur: 3.2, rot: Math.random() * 6, col: cols[k % cols.length] });
    }
    sfx.win(); vibrate(60);
    this.hooks.change?.();
    const lvl = this.level;
    setTimeout(() => { if (this.level === lvl && this.over && this.wrong === 0) this.hooks.win?.({ elapsed: this.elapsed }); }, 800);
  }

  _fail() {
    this.over = true;
    sfx.fail(); vibrate(80);
    this.hooks.fail?.();
  }
  continueWith(extra) {
    this.addCap(extra);
    this.over = false;
    this.stuckT = 0;
    this.ver++;
  }
  addCap(n) {
    const old = this.slots, oc = this.cap, nc = oc + n;
    const ns = new Int8Array(nc).fill(-1);
    for (let k = 0; k < oc; k++) {
      if (old[k] < 0) continue;
      let j = Math.round((k * nc) / oc) % nc;
      while (ns[j] >= 0) j = (j + 1) % nc;
      ns[j] = old[k];
    }
    this.phase = (this.phase * nc) / oc;
    this.slots = ns; this.cap = nc;
    this._layoutBelt(this.belt.w, this.belt.h, this.belt.cx, this.belt.cy);
    this.ver++;
    sfx.magic();
    this.hooks.change?.();
  }

  // ---------- 道具 ----------
  findHint() {
    const holes = this.holesFree();
    const belt = new Int32Array(this.K);
    for (const s of this.slots) if (s >= 0) belt[s]++;
    for (const c of this.inlet) belt[c]++;
    const free = this.free();
    let best = null, bs = -1;
    for (const g of this.allGroups()) {
      if (g.length > free) continue;
      const c = this.cur[g[0]], t = this.target[g[0]];
      const s = Math.min(g.length, holes[c]) * 2 + Math.min(g.length, belt[t]) * 2 + 1 / g.length;
      if (s > bs) { bs = s; best = g; }
    }
    return best;
  }
  showHint() {
    const g = this.findHint();
    if (!g) return false;
    this.hint = { cells: g, t0: this.now };
    return true;
  }

  // 磁鐵：轉盤上能回家的立刻回家，再把盤面上放錯的直接吸回去
  magnet(maxMoves = 14) {
    if (this.over) return false;
    let moved = 0;
    for (let k = 0; k < this.cap; k++) {
      const c = this.slots[k];
      if (c < 0) continue;
      const h = this.findHole(c);
      if (h < 0) continue;
      this.slots[k] = -1;
      this._send(c, this.slotPos(k), h, 0.45 + moved * 0.02);
      moved++;
    }
    let steps = 0;
    while (steps < maxMoves) {
      let did = false;
      for (let i = 0; i < this.N && steps < maxMoves; i++) {
        const c = this.cur[i];
        if (c < 0 || c === this.target[i] || this.reserved[i]) continue;
        const h = this.findHole(c);
        if (h >= 0) {
          this.cur[i] = -1; this.redraw(i);
          this._send(c, this.cellXY(i), h, 0.5 + steps * 0.03);
          steps++; did = true; continue;
        }
        let j = -1;
        for (let q = 0; q < this.N; q++) {
          if (q !== i && !this.reserved[q] && this.cur[q] === this.target[i] && this.target[q] === c) { j = q; break; }
        }
        if (j >= 0) {
          const cj = this.cur[j];
          this.cur[i] = -1; this.cur[j] = -1;
          this.redraw(i); this.redraw(j);
          this._send(c, this.cellXY(i), j, 0.5 + steps * 0.03);
          this._send(cj, this.cellXY(j), i, 0.5 + steps * 0.03);
          steps += 2; did = true;
        }
      }
      if (!did) break;
    }
    if (moved + steps === 0) return false;
    this.hint = null;
    this.ver++;
    sfx.magic();
    return true;
  }
  _send(c, from, cell, dur) {
    this.reserved[cell] = 1;
    const to = this.cellXY(cell);
    this.flyers.push({ kind: 'home', c, from, to, cell, t0: this.now, dur, s0: this.cs * BEAD, s1: this.cs * BEAD, arc: -40 - Math.random() * 60 });
  }

  // ---------- 存檔 ----------
  snapshot() {
    const cur = Array.from(this.cur);
    const inlet = this.inlet.slice();
    for (const f of this.flyers) {
      if (f.kind === 'in') inlet.push(f.c);
      else cur[f.cell] = f.c;
    }
    return { cap: this.cap, cur, slots: Array.from(this.slots), inlet, phase: this.phase, elapsed: this.elapsed };
  }

  // ---------- 教學 ----------
  _tutStep() {
    const gs = this.allGroups();
    if (!gs.length) return;
    const a = gs[0];
    this.tut.a = a;
    const want = gs.find((g) => this.cur[g[0]] === this.target[a[0]]) || gs[1] || a;
    this.tut.b = want;
    this.tut.want = a;
    this.hint = { cells: a, t0: 0, tut: true };
    this.hooks.say?.('珠珠和底下方塊顏色不一樣，就是放錯了！點它，整串會一起被拿起來', 6500);
  }
  _tutAfterPick() {
    const t = this.tut;
    if (t.step === 0) {
      t.step = 1;
      t.want = t.b;
      setTimeout(() => {
        if (!this.tut) return;
        this.hint = { cells: t.b, t0: 0, tut: true };
        this.hooks.say?.('珠珠會跑上轉盤。再點這一串，幫它們空出位置！', 6000);
      }, 900);
    } else if (t.step === 1) {
      t.step = 2;
      t.want = null;
      this.hooks.say?.('看！轉到上面 ⌃⌃ 的時候，有空位就會自己飛回家～', 6000);
    }
  }
  _tutDone() {
    this.tut = null;
    setTimeout(() => this.hooks.say?.('就是這樣！把整張圖修好就過關囉 🎉', 4000), 600);
  }

  // ---------- 動畫 ----------
  _wiggle(i) {
    if (this.anim.has(i)) return;
    this.anim.set(i, { t0: this.now, dur: 0.35, kind: 'wiggle' });
    this.redraw(i);
  }

  _pointer(e) {
    e.preventDefault();
    const r = this.cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const col = Math.floor((x - this.bx) / this.cs), row = Math.floor((y - this.by) / this.cs);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return;
    this.hooks.firstTap?.();
    this.tap(row * this.cols + col);
  }

  _loop(ts) {
    if (!this.running) return;
    const t = ts / 1000;
    const dt = this.lastT ? Math.min(0.05, t - this.lastT) : 0;
    this.lastT = t; this.now = t;
    this._update(dt);
    this._render();
    requestAnimationFrame(this._loop);
  }

  _update(dt) {
    if (!this.over && !document.hidden) {
      const before = Math.floor(this.elapsed);
      this.elapsed += dt;
      if (Math.floor(this.elapsed) !== before) this.hooks.tick?.(this.elapsed);
    }
    // 轉盤
    const delta = (dt * this.cap * this.speed) / LAP_SEC;
    const a = this.phase, b = a + delta, cap = this.cap, fIn = this.belt.fIn;
    for (let k = 0; k < cap; k++) {
      if (Math.floor((k + b - fIn) / cap) > Math.floor((k + a - fIn) / cap) && this.slots[k] < 0 && this.inlet.length) {
        this.slots[k] = this.inlet.shift();
        sfx.enter();
      }
      if (Math.floor((k + b) / cap) > Math.floor((k + a) / cap) && this.slots[k] >= 0 && !this.over) {
        const c = this.slots[k];
        const h = this.findHole(c);
        if (h >= 0) {
          this.slots[k] = -1;
          this.reserved[h] = 1;
          this.flyers.push({ kind: 'home', c, from: { ...this.belt.drop }, to: this.cellXY(h), cell: h, t0: this.now, dur: 0.5, s0: this.belt.d, s1: this.cs * BEAD, arc: -30 });
        }
      }
    }
    this.phase = b % cap;
    // 飛行中的珠珠
    for (let n = this.flyers.length - 1; n >= 0; n--) {
      const f = this.flyers[n];
      if (this.now - f.t0 < f.dur) continue;
      this.flyers.splice(n, 1);
      if (f.kind === 'in') {
        this.incoming--;
        this.inlet.push(f.c);
        this.boxBump = this.now;
      } else {
        this._land(f);
      }
    }
    // 卡住檢查
    if (this.ver !== this.checked && !this.flyers.length && !this.incoming) {
      this.checked = this.ver;
      if (this.isStuck()) this.stuckT = this.now;
      else {
        this.stuckT = 0;
        if (!this.warned && this.load_() >= this.cap * 0.75) {
          const holes = this.holesFree();
          let ok = false;
          for (const s of this.slots) if (s >= 0 && holes[s] > 0) ok = true;
          if (!ok) { this.warned = true; this.hooks.warn?.(); }
        }
      }
    }
    if (this.stuckT && !this.over && this.now - this.stuckT > 0.9) { this.stuckT = 0; this._fail(); }
    if (this.fancy && !this.over) this._waveTick();
    // 動畫結束
    for (const [i, a2] of this.anim) {
      if (this.now - a2.t0 >= a2.dur) { this.anim.delete(i); if (!this.over || this.now - this.winT > 0) this.redraw(i); }
    }
    for (let n = this.fx.length - 1; n >= 0; n--) if (this.now - this.fx[n].t0 > this.fx[n].dur) this.fx.splice(n, 1);
  }

  _render() {
    const x = this.ctx;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, this.W, this.H);
    x.drawImage(this.layer, 0, 0, this.W, this.H);
    const now = this.now;
    const fancy = this.fancy && !this.over;
    // 有動畫的珠珠
    const bsz = this.cs * BEAD;
    for (const [i, a] of this.anim) {
      const c = this.cur[i];
      if (c < 0) continue;
      const p = this.cellXY(i);
      if (a.kind === 'jelly') { this._drawJelly(x, c, p.x, p.y, bsz, Math.max(0, now - a.t0), a); continue; }
      // 點錯：左右搖頭，同時軟軟地變形
      const u = clamp((now - a.t0) / a.dur, 0, 1);
      const dx = Math.sin(u * Math.PI * 6) * this.cs * 0.12 * (1 - u);
      const w = Math.sin(u * Math.PI * 6 + 1.2) * 0.16 * (1 - u);
      this.beadXY(x, c, p.x + dx, p.y, bsz, 1 + w, 1 - w);
    }
    if (fancy) this._renderTwinkles(x, now);
    // 提示光圈
    if (this.hint) {
      const k = 0.5 + 0.5 * Math.sin(now * 7);
      x.strokeStyle = `rgba(255,255,255,${0.6 + 0.4 * k})`;
      x.lineWidth = Math.max(2, this.cs * 0.12);
      x.shadowColor = '#ff5fa2'; x.shadowBlur = 10;
      for (const i of this.hint.cells) {
        const p = this.cellXY(i);
        x.beginPath(); x.arc(p.x, p.y, this.cs * (0.5 + 0.06 * k), 0, Math.PI * 2); x.stroke();
      }
      x.shadowBlur = 0;
      if (this.hint.tut) {
        const p = this.cellXY(this.hint.cells[Math.floor(this.hint.cells.length / 2)]);
        x.font = `${Math.max(28, this.cs * 1.6)}px sans-serif`;
        x.textAlign = 'center'; x.textBaseline = 'top';
        x.fillText('👆', p.x + this.cs * 0.3, p.y + this.cs * 0.3 + Math.abs(Math.sin(now * 4)) * 10);
      }
      if (!this.hint.tut && now - this.hint.t0 > 6) this.hint = null;
    }
    this._renderBelt(x, now);
    // 飛行中的珠珠
    for (const f of this.flyers) {
      let t = (now - f.t0) / f.dur;
      if (t < 0) {
        if (f.kind === 'in') {
          // 蓄力：先往下壓扁，放開就彈出去
          const u = f.pre ? (now - (f.t0 - f.pre)) / f.pre : -1;
          if (u >= 0) {
            const k = (u < 0.75 ? Math.sin((u / 0.75) * Math.PI / 2) : 1 - (u - 0.75) / 0.25) * 0.3;
            this.beadXY(x, f.c, f.from.x, f.from.y + f.s0 * 0.465 * k, f.s0, 1 + k, 1 - k);
          } else this.bead(x, f.c, f.from.x, f.from.y, f.s0);
        }
        continue;
      }
      const raw = Math.min(1, t);
      const mx = (f.from.x + f.to.x) / 2, my = Math.min(f.from.y, f.to.y) + f.arc;
      // 飛上轉盤：一開始最快（被彈出去）；飛回家：越掉越快，撞到格子再 Q 彈
      const ease = f.kind === 'in' ? easeOutCubic : (v) => v * (0.5 + 0.5 * v);
      const at = (tt) => {
        tt = ease(clamp(tt, 0, 1));
        return [(1 - tt) * (1 - tt) * f.from.x + 2 * (1 - tt) * tt * mx + tt * tt * f.to.x,
          (1 - tt) * (1 - tt) * f.from.y + 2 * (1 - tt) * tt * my + tt * tt * f.to.y, tt];
      };
      // 淡淡的殘影
      if (this.fancy) for (let j = 2; j >= 1; j--) {
        if (raw - j * 0.06 <= 0) continue;
        const [qx, qy, qt] = at(raw - j * 0.06);
        this.bead(x, f.c, qx, qy, lerp(f.s0, f.s1, qt), 1 - j * 0.12, 0.34 / j);
      }
      const [px, py, et] = at(raw);
      // 飛得越快拉得越長
      const [qx, qy] = at(raw + 0.03);
      const sz = lerp(f.s0, f.s1, et);
      const st = clamp((Math.hypot(qx - px, qy - py) / sz) * 0.2, 0, 0.38);
      this.beadDir(x, f.c, px, py, sz, Math.atan2(qy - py, qx - px), st, 1 + Math.sin(et * Math.PI) * 0.18);
    }
    // 特效
    for (const e of this.fx) {
      const t = (now - e.t0) / e.dur;
      if (t < 0) continue;
      if (e.kind === 'ring') {
        x.strokeStyle = `rgba(${this.pal[e.c]},${1 - t})`;
        x.lineWidth = 3 * (1 - t) + 0.5;
        x.beginPath(); x.arc(e.x, e.y, e.r * (0.4 + t * 0.9), 0, Math.PI * 2); x.stroke();
      } else if (e.kind === 'star') {
        const el = now - e.t0;
        const sx = e.x + e.vx * el, sy = e.y + e.vy * el + 420 * el * el;
        this._star(x, sx, sy, 9 * (1 - t) + 3, e.rot + el * 6, `rgba(255,214,70,${1 - t})`);
      } else if (e.kind === 'conf') {
        const el = now - e.t0;
        const sx = e.x + e.vx * el + Math.sin(el * 3 + e.rot) * 20, sy = e.y + e.vy * el;
        x.save(); x.translate(sx, sy); x.rotate(e.rot + el * 4);
        x.fillStyle = e.col; x.globalAlpha = Math.min(1, (1 - t) * 3);
        x.fillRect(-5, -3, 10, 6); x.restore();
      }
    }
    // 完成後淡入原圖
    if (this.over && this.winT && now - this.winT > 1.3 && this.level.img) {
      const k = clamp((now - this.winT - 1.3) / 0.8, 0, 1);
      const p = this.panel;
      x.save();
      x.globalAlpha = k;
      roundRect(x, p.x, p.y, p.w, p.h, 16); x.clip();
      drawOriginal(x, this.level.img, this.level.opt, this.bx, this.by, this.cs * this.cols, this.cs * this.rows);
      x.restore();
    }
  }

  // 隨機幾顆珠珠的亮點閃一下星光
  _renderTwinkles(x, now) {
    const tw = this.twinkles;
    if (now >= this.nextTw) {
      this.nextTw = now + 0.35 + Math.random() * 0.45;
      if (tw.length < 4) {
        const i = (Math.random() * this.N) | 0;
        if (this.cur[i] >= 0) tw.push({ i, t0: now, dur: 0.7 + Math.random() * 0.4, rot: Math.random() * 0.6 });
      }
    }
    const r = (this.cs * BEAD) / 2;
    for (let n = tw.length - 1; n >= 0; n--) {
      const w = tw[n], t = (now - w.t0) / w.dur;
      if (t >= 1 || this.cur[w.i] < 0) { tw.splice(n, 1); continue; }
      if (this.anim.has(w.i)) continue;
      const k = Math.sin(t * Math.PI);
      const p = this.cellXY(w.i);
      this._sparkle(x, p.x - r * 0.36, p.y - r * 0.44, Math.max(4, this.cs * 0.6) * k, w.rot + t * 0.8, k);
    }
  }

  // 四角星光
  _sparkle(x, cx, cy, s, rot, a) {
    if (s <= 0.3) return;
    x.save(); x.translate(cx, cy); x.rotate(rot);
    x.fillStyle = `rgba(255,255,255,${0.95 * a})`;
    x.beginPath();
    for (let j = 0; j < 4; j++) {
      const an = (j * Math.PI) / 2;
      x.lineTo(Math.cos(an) * s, Math.sin(an) * s);
      x.lineTo(Math.cos(an + Math.PI / 4) * s * 0.18, Math.sin(an + Math.PI / 4) * s * 0.18);
    }
    x.closePath(); x.fill();
    x.fillStyle = `rgba(255,250,220,${0.6 * a})`;
    x.beginPath(); x.arc(0, 0, s * 0.22, 0, Math.PI * 2); x.fill();
    x.restore();
  }

  _star(x, cx, cy, r, rot, col) {
    x.save(); x.translate(cx, cy); x.rotate(rot); x.fillStyle = col; x.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r, a = (i * Math.PI) / 5;
      x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    x.closePath(); x.fill(); x.restore();
  }

  _renderBelt(x, now) {
    const B = this.belt;
    const path = () => {
      x.beginPath();
      x.moveTo(B.cx - B.a, B.cy - B.R);
      x.arc(B.cx - B.a, B.cy, B.R, -Math.PI / 2, Math.PI / 2, true);
      x.lineTo(B.cx + B.a, B.cy + B.R);
      x.arc(B.cx + B.a, B.cy, B.R, Math.PI / 2, -Math.PI / 2, true);
      x.closePath();
    };
    x.lineJoin = 'round';
    path();
    x.save();
    x.shadowColor = 'rgba(120,80,170,.28)'; x.shadowBlur = 14; x.shadowOffsetY = 5;
    x.strokeStyle = '#ffffff'; x.lineWidth = B.lane + 14; x.stroke();
    x.restore();
    x.fillStyle = 'rgba(255,255,255,.88)'; x.fill();
    path(); x.strokeStyle = '#ebe3ff'; x.lineWidth = B.lane; x.stroke();
    // 流動的小箭頭
    x.fillStyle = 'rgba(160,140,210,.35)';
    const n = Math.round(B.P / 34), off = ((this.phase / this.cap) * B.P) % (B.P / n);
    for (let i = 0; i < n; i++) {
      const u = i * (B.P / n) + off;
      const p = this.beltPoint(B, u), q = this.beltPoint(B, u + 4);
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      x.save(); x.translate(p.x, p.y); x.rotate(ang);
      x.beginPath(); x.moveTo(3, 0); x.lineTo(-2, -3); x.lineTo(-2, 3); x.closePath(); x.fill();
      x.restore();
    }
    // 空格小點 + 珠珠
    for (let k = 0; k < this.cap; k++) {
      const p = this.slotPos(k);
      const c = this.slots[k];
      if (c >= 0) {
        if (this.fancy) {
          // 在轉盤上一路蹦蹦跳：碰到地面時壓扁
          const h = Math.abs(Math.sin(now * 5 + k * 0.9));
          const sq = Math.pow(1 - h, 5) * 0.26;
          this.beadXY(x, c, p.x, p.y - h * B.d * 0.17 + sq * B.d * 0.465, B.d, 1 + sq, 1 - sq);
        } else this.bead(x, c, p.x, p.y, B.d);
      }
      else { x.fillStyle = 'rgba(150,130,200,.22)'; x.beginPath(); x.arc(p.x, p.y, B.d * 0.12, 0, Math.PI * 2); x.fill(); }
    }
    // 正上方送回標記 ⌃⌃
    const dp = B.drop;
    const bob = Math.sin(now * 5) * 2;
    x.strokeStyle = '#ff7fb0'; x.lineWidth = 3; x.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const y = dp.y - B.lane / 2 - 8 - i * 7 + bob;
      x.beginPath(); x.moveTo(dp.x - 7, y + 4); x.lineTo(dp.x, y - 2); x.lineTo(dp.x + 7, y + 4); x.stroke();
    }
    // 入口盒
    const bx = B.box;
    const bump = this.boxBump ? Math.max(0, 1 - (now - this.boxBump) / 0.2) : 0;
    x.save();
    x.translate(bx.x + bx.w / 2, bx.y + bx.h);
    x.scale(1 + bump * 0.08, 1 - bump * 0.08);
    x.shadowColor = 'rgba(120,80,170,.3)'; x.shadowBlur = 8; x.shadowOffsetY = 3;
    roundRect(x, -bx.w / 2, -bx.h, bx.w, bx.h, B.d * 0.45);
    x.fillStyle = '#ffffff'; x.fill();
    x.shadowBlur = 0;
    x.lineWidth = 2.5; x.strokeStyle = '#ffb3cf'; x.stroke();
    const show = Math.min(this.inlet.length, 3);
    for (let i = 0; i < show; i++) this.bead(x, this.inlet[i], 0, -B.d * (0.6 + i * 0.55), B.d * 0.95);
    x.restore();
    if (this.inlet.length > 3) {
      x.font = `bold ${Math.round(B.d * 0.7)}px sans-serif`;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = '#ff5fa2';
      x.fillText('+' + (this.inlet.length - 3), bx.x + bx.w / 2, bx.y - B.d * 0.5);
    }
    // 中間的容量
    const used = this.load_();
    const full = used / this.cap;
    x.font = `800 ${Math.round(clamp(B.R * 0.55, 15, 26))}px system-ui, sans-serif`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = full >= 0.85 ? '#ff4f7b' : full >= 0.65 ? '#ff9a3c' : '#7a6aa8';
    x.fillText(`${used} / ${this.cap}`, B.cx, B.cy);
  }
}
