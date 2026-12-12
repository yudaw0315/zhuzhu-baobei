// 「我的關卡」：從手機相簿選圖 → 裁切 → 存在本機（不會上傳）
import { $, clamp, esc } from './util.js?v=1212-180753';
import { mine, db, askPersist } from './store.js?v=1212-180753';
import { loadImage, makeGrid, drawGridThumb } from './beads.js?v=1212-180753';
import { SIZES } from './levels.js?v=1212-180753';

let ui = null;           // main.js 給的介面工具
const urls = new Map();  // id → blob URL

export function blobUrl(rec) {
  if (!urls.has(rec.id)) urls.set(rec.id, URL.createObjectURL(rec.blob));
  return urls.get(rec.id);
}

// 照片縮到長邊 1280，存成 JPEG
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth, h = img.naturalHeight;
    const k = Math.min(1, 1280 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return { blob, w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}

function centerCrop(w, h, ratio) {
  let cw = w, ch = w / ratio;
  if (ch > h) { ch = h; cw = h * ratio; }
  return { x: (w - cw) / 2 / w, y: (h - ch) / 2 / h, w: cw / w, h: ch / h };
}

export function initMine(api) {
  ui = api;
  const input = $('#mineFile');
  $('#mineAdd').addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const files = [...input.files].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|heic|webp|gif)$/i.test(f.name));
    input.value = '';
    if (!files.length) return;
    askPersist();
    const all = await mine.all();
    let n = all.length;
    if (files.length === 1) {
      const s = await shrink(files[0]).catch(() => null);
      if (!s) return ui.toast('這張圖讀不到，換一張試試');
      openEditor({ id: 'm' + Date.now().toString(36), name: '照片 ' + (n + 1), blob: s.blob, w: s.w, h: s.h, crop: centerCrop(s.w, s.h, 0.8), ratio: 0.8, created: Date.now() }, true);
      return;
    }
    let ok = 0;
    for (const f of files) {
      ui.toast(`正在加入 ${ok + 1} / ${files.length}…`, 60000);
      const s = await shrink(f).catch(() => null);
      if (!s) continue;
      n++; ok++;
      await mine.put({ id: 'm' + Date.now().toString(36) + ok, name: '照片 ' + n, blob: s.blob, w: s.w, h: s.h, crop: centerCrop(s.w, s.h, 0.8), ratio: 0.8, created: Date.now() + ok });
    }
    ui.toast(`加入了 ${ok} 張！點圖片可以調整裁切`);
    renderMine();
  });
  initEditor();
}

export async function renderMine() {
  const grid = $('#mineGrid');
  const list = await mine.all();
  $('#mineEmpty').hidden = list.length > 0;
  grid.innerHTML = '';
  const done = db().done;
  for (const rec of list) {
    const b = document.createElement('button');
    b.className = 'thumb';
    b.innerHTML = `<canvas></canvas><span>${esc(rec.name)}</span>${done['m:' + rec.id] ? '<i class="tick">✓</i>' : ''}`;
    b.addEventListener('click', () => mineMenu(rec));
    grid.appendChild(b);
    thumbOf(rec).then((g) => g && drawGridThumb(b.querySelector('canvas'), g, 120));
  }
}

const thumbCache = new Map();
async function thumbOf(rec) {
  const key = rec.id + JSON.stringify(rec.crop);
  if (thumbCache.has(key)) return thumbCache.get(key);
  try {
    const img = await loadImage(blobUrl(rec));
    const g = makeGrid(img, { beads: 260, colors: 8, mode: 'photo', crop: rec.crop, seed: 7 });
    thumbCache.set(key, g);
    return g;
  } catch (e) { return null; }
}

function mineMenu(rec) {
  ui.modal({
    title: rec.name,
    html: '<p class="muted">選一個大小開始玩</p>',
    buttons: [
      ...Object.entries(SIZES).map(([k, s]) => ({ label: `${s.name}（約 ${s.beads} 顆）`, onClick: () => ui.playMine(rec, k) })),
      { label: '✂️ 調整裁切／改名', cls: 'ghost', onClick: () => openEditor(rec, false) },
      { label: '🗑️ 刪除', cls: 'ghost danger', onClick: () => confirmDel(rec) },
    ],
  });
}

function confirmDel(rec) {
  ui.modal({
    title: '刪除這張？',
    html: `<p>「${esc(rec.name)}」會從遊戲裡刪掉。<br>手機相簿裡的原照片不會受影響。</p>`,
    buttons: [
      { label: '刪除', cls: 'danger', onClick: async () => { await mine.del(rec.id); renderMine(); ui.toast('刪掉了'); } },
      { label: '取消', cls: 'ghost' },
    ],
  });
}

// ---------- 裁切編輯器 ----------
const E = { rec: null, img: null, s: 1, px: 0, py: 0, ratio: 0.8, ptr: new Map(), isNew: false };

function frameRect() {
  const st = $('#cropStage').getBoundingClientRect();
  const fw = Math.min(st.width * 0.88, st.height * 0.88 * E.ratio);
  const fh = fw / E.ratio;
  return { x: (st.width - fw) / 2, y: (st.height - fh) / 2, w: fw, h: fh };
}
function fit(keep) {
  const f = frameRect();
  const iw = E.img.naturalWidth, ih = E.img.naturalHeight;
  const min = Math.max(f.w / iw, f.h / ih);
  if (!keep) {
    const c = E.rec.crop;
    E.s = Math.max(min, f.w / (c.w * iw));
    E.px = f.x - c.x * iw * E.s;
    E.py = f.y - c.y * ih * E.s;
  }
  E.s = clamp(E.s, min, min * 6);
  E.px = clamp(E.px, f.x + f.w - iw * E.s, f.x);
  E.py = clamp(E.py, f.y + f.h - ih * E.s, f.y);
  const fr = $('#cropFrame');
  Object.assign(fr.style, { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' });
  $('#cropImg').style.transform = `translate(${E.px}px,${E.py}px) scale(${E.s})`;
  schedulePreview();
}
function cropNow() {
  const f = frameRect();
  const iw = E.img.naturalWidth * E.s, ih = E.img.naturalHeight * E.s;
  return { x: (f.x - E.px) / iw, y: (f.y - E.py) / ih, w: f.w / iw, h: f.h / ih };
}
let pvT = 0;
function schedulePreview() {
  clearTimeout(pvT);
  pvT = setTimeout(() => {
    const g = makeGrid(E.img, { beads: SIZES.m.beads, colors: 8, mode: 'photo', crop: cropNow(), seed: 7 });
    drawGridThumb($('#minePreview'), g, 150);
  }, 180);
}

async function openEditor(rec, isNew) {
  E.rec = { ...rec }; E.isNew = isNew; E.ratio = rec.ratio || 0.8;
  E.img = await loadImage(blobUrl(rec));
  const im = $('#cropImg');
  im.src = blobUrl(rec);
  im.style.width = E.img.naturalWidth + 'px';
  im.style.height = E.img.naturalHeight + 'px';
  $('#mineName').value = rec.name;
  document.querySelectorAll('#ratioSeg button').forEach((b) => b.classList.toggle('on', +b.dataset.r === E.ratio));
  ui.show('editor');
  requestAnimationFrame(() => fit(false));
}

function initEditor() {
  const st = $('#cropStage');
  st.addEventListener('pointerdown', (e) => { st.setPointerCapture(e.pointerId); E.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  const end = (e) => E.ptr.delete(e.pointerId);
  st.addEventListener('pointerup', end);
  st.addEventListener('pointercancel', end);
  st.addEventListener('pointermove', (e) => {
    if (!E.ptr.has(e.pointerId) || !E.img) return;
    const prev = E.ptr.get(e.pointerId);
    const pts = [...E.ptr.values()];
    if (E.ptr.size === 1) {
      E.px += e.clientX - prev.x; E.py += e.clientY - prev.y;
    } else if (E.ptr.size === 2) {
      const other = pts.find((p) => p !== prev);
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (d0 > 10) zoomAt((other.x + e.clientX) / 2, (other.y + e.clientY) / 2, d1 / d0);
    }
    E.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    fit(true);
  });
  st.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 0.9); fit(true); }, { passive: false });
  document.querySelectorAll('#ratioSeg button').forEach((b) => b.addEventListener('click', () => {
    E.rec.crop = cropNow();
    E.ratio = +b.dataset.r;
    document.querySelectorAll('#ratioSeg button').forEach((x) => x.classList.toggle('on', x === b));
    const c = E.rec.crop, iw = E.img.naturalWidth, ih = E.img.naturalHeight;
    // 保持中心點，換比例
    const cx = (c.x + c.w / 2) * iw, cy = (c.y + c.h / 2) * ih;
    let w = c.w * iw, h = w / E.ratio;
    if (h > ih) { h = ih; w = h * E.ratio; }
    if (w > iw) { w = iw; h = w / E.ratio; }
    E.rec.crop = { x: clamp(cx - w / 2, 0, iw - w) / iw, y: clamp(cy - h / 2, 0, ih - h) / ih, w: w / iw, h: h / ih };
    fit(false);
  }));
  $('#mineSave').addEventListener('click', async () => {
    const rec = { ...E.rec, crop: cropNow(), ratio: E.ratio, name: ($('#mineName').value || '').trim() || E.rec.name };
    await mine.put(rec);
    delete db().saves['m:' + rec.id];
    ui.toast('存好了！');
    ui.show('mine');
    renderMine();
  });
  document.querySelectorAll('[data-act="editor-cancel"]').forEach((b) => b.addEventListener('click', () => ui.show('mine')));
  window.addEventListener('resize', () => { if (E.img && $('#editor').classList.contains('on')) fit(true); });
}
function zoomAt(cx, cy, k) {
  const r = $('#cropStage').getBoundingClientRect();
  const x = cx - r.left, y = cy - r.top;
  const ns = E.s * k;
  E.px = x - ((x - E.px) * ns) / E.s;
  E.py = y - ((y - E.py) * ns) / E.s;
  E.s = ns;
}
