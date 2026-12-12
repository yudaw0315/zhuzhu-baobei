// 珠珠寶貝：畫面切換、關卡流程
import { $, $$, esc, fmtTime, hashStr, hashArr, mulberry32, shuffle } from './util.js?v=1212-180753';
import { db, persist, saveGame, loadGame, clearGame, addCoins, resetAll, mine } from './store.js?v=1212-180753';
import { loadImage, makeGrid, isIconImage, pickBgFor, drawGridThumb, chickPicture } from './beads.js?v=1212-180753';
import { campaignParams, SIZES, CAMP_N, scramble } from './levels.js?v=1212-180753';
import { Game } from './game.js?v=1212-180753';
import { Chick } from './chick.js?v=1212-180753';
import { sfx, unlockAudio, setAudio, initMusic, onMusicChange, musicState, musicPlay, musicNext, musicPrev, musicSeek, setMusicMode, setMusicVol } from './audio.js?v=1212-180753';
import { setupUpdates, tryApply, VERSION } from './update.js?v=1212-180753';
import { initMine, renderMine, blobUrl } from './mine.js?v=1212-180753';
import { CATALOG, MUSIC } from './catalog.js?v=1212-180753';

const COST = { hint: 30, magnet: 60, cap: 80 };
const D = db();
let screen = 'home';
let current = null;       // 目前關卡 spec
let game = null;
let homeChick, gameChick;
let lastPick = 0; // 上次拿起放錯珠珠的時間（5 秒沒動作，小雞就跳舞打氣）
const CHEERS = ['加油加油！💪', '找找看，哪顆珠珠和底下方塊顏色不一樣？', '有些珠珠跑錯家了，仔細看～', '你可以的！我幫你跳舞 💃', '慢慢來，一串一串拿～', '先拿能送回家的顏色！'];
function cheer() {
  lastPick = performance.now();
  if (!game.tut) gameChick.say(CHEERS[Math.floor(Math.random() * CHEERS.length)], 2600);
  gameChick.dance('random', { cycles: 1, label: false, beat: false });
}

// ---------- 小工具 ----------
function show(name) {
  hideWin();
  screen = name;
  $$('.screen').forEach((s) => s.classList.toggle('on', s.id === name));
  if (name !== 'game' && game) { game.stop(); }
  if (name === 'home') { refreshHome(); tryApply(); }
  window.scrollTo(0, 0);
}
let toastT = 0;
function toast(msg, ms = 2000) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms);
}
function modal({ title, html = '', buttons = [], dismiss = true }) {
  const m = $('#modal');
  m.querySelector('.m-title').textContent = title || '';
  m.querySelector('.m-body').innerHTML = html;
  const box = m.querySelector('.m-btns');
  box.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.className = 'btn ' + (b.cls || '');
    el.innerHTML = b.label;
    el.addEventListener('click', () => { sfx.tap(); if (b.keep) { b.onClick?.(); return; } closeModal(); b.onClick?.(); });
    box.appendChild(el);
  }
  m.dataset.dismiss = dismiss ? '1' : '';
  m.hidden = false;
  return m;
}
function closeModal() { $('#modal').hidden = true; }
function setCoins() { $$('.coinN').forEach((e) => { e.textContent = D.coins; }); }
function applySettings() {
  setAudio({ sound: D.settings.sound, music: D.settings.music, vibe: D.settings.vibe });
  if (game) { game.speed = D.settings.fast ? 1.6 : 1; game.fancy = D.settings.fx !== false; }
  document.body.classList.toggle('night', !!D.settings.night);
}

// ---------- 圖庫 ----------
const THEMES = CATALOG.themes.filter((t) => t.items.length);
const ALL = THEMES.flatMap((t) => t.items.map((it) => ({ ...it, theme: t.name })));
const ICONS = ALL.filter((it) => it.icon);
const ARTS = ALL.filter((it) => !it.icon);
const TUTORIAL_ART = '戴珍珠耳環的少女';
const TUTORIAL_CROP = { x: 0.17, y: 0.04, w: 0.8, h: 0.8 }; // 只取臉和頭巾，珠珠版比較認得出來

// 闖關用哪張圖：名畫／卡通 和 動物／甜點 輪流出現（skip：那張太簡單時換下一張）
function campaignItem(L, skip = 0) {
  if (!ALL.length) return null;
  const rng = mulberry32(20261212);
  const icons = shuffle(ICONS.slice(), rng);
  const arts = shuffle(ARTS.filter((it) => it.name !== TUTORIAL_ART), rng);
  const n = L - 2;
  const useArt = arts.length && (!icons.length || n % 2 === 1);
  const list = useArt ? arts : icons;
  return list[(Math.floor(n / 2) + skip * 11) % list.length];
}

// 名畫、卡通細節多：珠珠至少 480 顆、8 種顏色才認得出來；放錯的數量照原本難度算
function artParams(p) {
  if (p.pairs) return { ...p, beads: Math.max(p.beads, 400), colors: Math.max(p.colors, 8) };
  const avg = (p.gmin + p.gmax) / 2;
  const pairs = Math.max(4, Math.round((p.frac * Math.max(p.beads, 480)) / (2 * avg)));
  return { ...p, beads: Math.max(p.beads, 400), colors: Math.max(p.colors, 8), pairs };
}

// 這張圖打亂後放錯的珠珠夠不夠多（太簡單的圖，能換的地方太少，玩起來無聊）
function richness(level, p) {
  const { grid, cur } = level;
  let wrong = 0;
  for (let i = 0; i < cur.length; i++) if (cur[i] !== grid.cells[i]) wrong++;
  const avg = (p.gmin + p.gmax) / 2;
  const want = (p.pairs || Math.max(1, Math.round((p.frac * cur.length) / (2 * avg)))) * 2 * avg;
  return (grid.palette.length >= 4 ? 1 : 0.5) * Math.min(1, wrong / want);
}
async function buildCampaign(spec) {
  let best = [spec, await buildLevel(spec)];
  let score = richness(best[1], spec.p);
  for (let skip = 1; skip <= 6 && score < 0.7; skip++) {
    const s2 = campaignSpec(spec.L, skip);
    try {
      const l2 = await buildLevel(s2);
      const sc = richness(l2, s2.p);
      if (sc > score) { best = [s2, l2]; score = sc; }
    } catch (e) { /* 這張載不到就跳過 */ }
  }
  return best;
}

const imgCache = new Map();
function getImg(src) {
  if (!imgCache.has(src)) imgCache.set(src, loadImage(src));
  return imgCache.get(src);
}

// 關卡規格 → 可以玩的關卡
async function buildLevel(spec) {
  const img = spec.picture || (await getImg(spec.src));
  const seed = hashStr(spec.key);
  const icon = spec.crop ? false : spec.icon ?? isIconImage(img);
  const opt = { mode: icon ? 'icon' : 'photo', bg: icon ? pickBgFor(img, seed) : null, crop: spec.crop || null };
  const grid = makeGrid(img, { ...opt, beads: spec.p.beads, colors: spec.p.colors, seed });
  const cur = scramble(grid, spec.p, seed);
  return { key: spec.key, grid, cur, cap: spec.p.cap, img, opt, tutorial: !!spec.tutorial, sig: hashArr(grid.cells) ^ grid.cols };
}

function campaignSpec(L, skip = 0) {
  let p = campaignParams(L);
  if (L <= 1) {
    // 教學關：戴珍珠耳環的少女（找不到圖才用小雞）
    const pearl = ALL.find((it) => it.name === TUTORIAL_ART);
    if (pearl) return { key: 'c1', kind: 'camp', L, title: '第 1 關・教學', src: pearl.src, icon: false, crop: TUTORIAL_CROP, p, tutorial: true, id: pearl.id, name: pearl.name };
    return { key: 'c1', kind: 'camp', L, title: '第 1 關・教學', picture: chickPicture(), icon: true, p, tutorial: true, id: 'tut' };
  }
  const it = campaignItem(L, skip);
  if (!it) return { key: 'c' + L, kind: 'camp', L, title: `第 ${L} 關`, picture: chickPicture(), icon: true, p, id: 'tut' };
  if (!it.icon) p = artParams(p);
  return { key: 'c' + L, kind: 'camp', L, title: `第 ${L} 關`, src: it.src, icon: it.icon, p, id: it.id, name: it.name };
}

// ---------- Netlify 小標籤 ----------
// 免費方案會在右下角放「Powered by Netlify」（關掉要付費），量出它佔多高，讓畫面底部讓開
function watchBadge() {
  let last = -1, watched = null;
  const apply = () => {
    const f = document.getElementById('nl-badge-frame');
    let h = 0;
    if (f) {
      const r = f.getBoundingClientRect();
      if (r.width && r.height && getComputedStyle(f).display !== 'none' && getComputedStyle(f).visibility !== 'hidden') {
        const m = (f.style.clipPath || '').match(/M\s*[\d.]+[\s,]+([\d.]+).*?V\s*([\d.]+)/);
        const top = m ? Math.min(+m[1], +m[2]) : 0;
        const bottom = m ? Math.max(+m[1], +m[2]) : r.height;
        if (bottom - top > 4) h = Math.round(innerHeight - (r.top + top));
        if (h < 0 || h > 140) h = 0;
      }
      if (watched !== f) {
        watched = f;
        new MutationObserver(apply).observe(f, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
      }
    }
    if (h !== last) {
      last = h;
      document.documentElement.style.setProperty('--badge-h', h + 'px');
      if (game && screen === 'game') requestAnimationFrame(() => game.resize());
    }
  };
  new MutationObserver(apply).observe(document.body, { childList: true });
  window.addEventListener('resize', apply);
  apply();
  setTimeout(apply, 1500);
}

// ---------- 開始一關 ----------
async function play(spec) {
  current = spec;
  show('game');
  $('#gTitle').textContent = spec.title;
  $('#gTimer').textContent = '00:00';
  $('#loading').hidden = false;
  let level;
  try {
    if (spec.kind === 'camp' && !spec.tutorial && !spec.picture) [spec, level] = await buildCampaign(spec);
    else level = await buildLevel(spec);
  } catch (e) { $('#loading').hidden = true; toast('圖片載入失敗，請稍後再試'); show('home'); return; }
  current = spec;
  $('#loading').hidden = true;
  let saved = loadGame(spec.key);
  if (saved && saved.sig !== level.sig) saved = null;
  if (!game) game = new Game($('#cv'), hooks);
  game.load(level, saved);
  game.speed = D.settings.fast ? 1.6 : 1;
  game.fancy = D.settings.fx !== false;
  game.start();
  lastPick = performance.now();
  $('#gTimer').textContent = fmtTime(game.elapsed);
  refreshBoosters();
  if (!spec.tutorial) {
    const tips = ['珠珠和方塊顏色不一樣的，就是放錯的！', '轉到上面 ⌃⌃ 就會飛回家喔', '先拿能送回家的顏色比較不會塞滿！', '我在旁邊幫你跳舞加油 💃'];
    setTimeout(() => gameChick.say(saved ? '歡迎回來，接著玩吧！' : tips[Math.floor(Math.random() * tips.length)]), 500);
  }
}

const hooks = {
  say: (t, ms) => gameChick.say(t, ms),
  toast,
  firstTap: () => unlockAudio(),
  picked: () => { lastPick = performance.now(); },
  tick: (s) => { $('#gTimer').textContent = fmtTime(s); },
  change: () => {
    if (!current || !game || game.over) return;
    saveGame(current.key, { ...game.snapshot(), sig: game.level.sig });
    refreshBoosters();
  },
  colorDone: () => { if (!gameChick.busy) gameChick.dance('random', { cycles: 1 }); },
  warn: () => { gameChick.say('轉盤快滿了！先拿能送回家的顏色～', 3500); gameChick.mood('sad'); setTimeout(() => gameChick.mood(null), 1500); },
  win: onWin,
  fail: onFail,
};

function reward(spec) {
  if (spec.kind === 'camp') return 20 + Math.floor(spec.L / 5);
  return 15;
}

function onWin({ elapsed }) {
  const spec = current;
  clearGame(spec.key);
  const gain = reward(spec);
  addCoins(gain);
  D.done[spec.kind === 'mine' ? 'm:' + spec.id : spec.id] = Date.now();
  if (spec.kind === 'camp' && spec.L >= D.level) D.level = Math.min(CAMP_N, spec.L + 1);
  persist(true);
  setCoins();
  gameChick.combo();
  sfx.coin();
  const next = spec.kind === 'camp' && spec.L < CAMP_N;
  if (screen !== 'game') return; // 已經離開遊戲畫面：獎勵照給，不再跳出過關畫面
  if (next) {
    // 闖關：完成的圖停 5 秒（含前面 0.8 秒），時間到自動進下一關；點一下馬上進下一關
    const w = $('#winTap');
    $('#wcTime').textContent = fmtTime(elapsed);
    $('#wcGain').textContent = '+' + gain;
    $('#wcName').textContent = spec.name || '';
    const shown = performance.now();
    const go = () => { if (w.hidden) return; hideWin(); if (!tryApply()) play(campaignSpec(spec.L + 1)); };
    w.style.setProperty('--win-ms', WIN_MS + 'ms');
    w.classList.remove('run'); w.hidden = false; void w.offsetWidth; w.classList.add('run');
    w.onclick = () => { if (performance.now() - shown > 350) { sfx.tap(); go(); } };
    winTimer = setTimeout(go, WIN_MS);
    return;
  }
  setTimeout(() => screen === 'game' && modal({
    title: '🎉 完成了！',
    html: `<div class="win-stats"><div><b>${fmtTime(elapsed)}</b><span>時間</span></div><div><b>+${gain}</b><span>🪙 金幣</span></div></div>
      ${spec.name ? `<p class="muted">${esc(spec.name)}</p>` : ''}`,
    dismiss: false,
    buttons: [
      next ? { label: `下一關 ▶`, onClick: () => { if (!tryApply()) play(campaignSpec(spec.L + 1)); } } : { label: '再選一張', onClick: () => show(spec.kind === 'mine' ? 'mine' : 'albums') },
      { label: '回首頁', cls: 'ghost', onClick: () => show('home') },
    ],
  }), 1500);
}
const WIN_MS = 4200;
let winTimer = 0;
function hideWin() {
  clearTimeout(winTimer); winTimer = 0;
  const w = $('#winTap');
  if (w) { w.hidden = true; w.classList.remove('run'); w.onclick = null; }
}

function onFail() {
  gameChick.mood('sad');
  gameChick.say('轉盤塞滿了…', 3000);
  const can = D.coins >= COST.cap;
  modal({
    title: '轉盤塞滿了！',
    html: `<p>轉盤上的珠珠都回不了家，圖上也拿不起更多了。</p><p class="muted">花 ${COST.cap} 金幣多 12 格就能繼續（你有 ${D.coins} 🪙）</p>`,
    dismiss: false,
    buttons: [
      { label: `＋12 格繼續（${COST.cap} 🪙）`, cls: can ? '' : 'disabled', keep: !can, onClick: () => {
        if (!can) { toast('金幣不夠，重來一次吧！'); return; }
        addCoins(-COST.cap); setCoins();
        gameChick.mood(null);
        game.continueWith(12);
        hooks.change();
        gameChick.dance('shan', { cycles: 1 });
      } },
      { label: '重來這一關', cls: 'ghost', onClick: () => { clearGame(current.key); gameChick.mood(null); play(current); } },
      { label: '回首頁', cls: 'ghost', onClick: () => { clearGame(current.key); gameChick.mood(null); show('home'); } },
    ],
  });
}

function refreshBoosters() {
  setCoins();
  $$('[data-boost]').forEach((b) => b.classList.toggle('poor', D.coins < COST[b.dataset.boost]));
}

function useBoost(kind) {
  if (!game || game.over) return;
  unlockAudio();
  if (D.coins < COST[kind]) { toast('金幣不夠了，過關可以賺金幣喔'); sfx.wrong(); return; }
  let ok = false;
  if (kind === 'hint') { ok = game.showHint(); if (ok) gameChick.say('試試發亮的這一串！'); else toast('現在沒有放得下的一串，等轉盤送回一些吧'); }
  if (kind === 'magnet') { ok = game.magnet(); if (ok) { gameChick.dance('bear', {}); } else toast('現在沒有可以吸回去的珠珠'); }
  if (kind === 'cap') { game.addCap(12); ok = true; gameChick.say('轉盤變大了！'); }
  if (ok) { addCoins(-COST[kind]); sfx.coin(); hooks.change(); refreshBoosters(); }
}

// ---------- 首頁 ----------
function refreshHome() {
  setCoins();
  const L = D.level;
  $('#homeLevel').textContent = `第 ${L} 關` + (loadGame('c' + L) ? '・繼續' : '');
  $('#ver').textContent = `版本 ${VERSION} · ${THEMES.length} 個主題 · ${ALL.length} 張圖`;
}

// ---------- 主題圖庫 ----------
const thumbGrid = new Map();
const io = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => {
  for (const e of ents) if (e.isIntersecting) { io.unobserve(e.target); e.target._draw?.(); }
}, { rootMargin: '200px' }) : null;

function lazyThumb(canvas, item, size) {
  canvas._draw = async () => {
    try {
      let g = thumbGrid.get(item.id);
      if (!g) {
        const img = await getImg(item.src);
        const icon = item.icon ?? isIconImage(img);
        g = makeGrid(img, { mode: icon ? 'icon' : 'photo', bg: icon ? pickBgFor(img, hashStr(item.id)) : null, beads: 300, colors: 8, seed: 3 });
        thumbGrid.set(item.id, g);
      }
      drawGridThumb(canvas, g, size);
    } catch (e) { /* 圖壞掉就留白 */ }
  };
  if (io) io.observe(canvas); else canvas._draw();
}

function renderThemes() {
  const box = $('#themeList');
  box.innerHTML = '';
  if (!THEMES.length) { box.innerHTML = '<p class="muted center">圖庫還在準備中…</p>'; return; }
  for (const t of THEMES) {
    const done = t.items.filter((it) => D.done[it.id]).length;
    const b = document.createElement('button');
    b.className = 'theme-card';
    b.innerHTML = `<canvas></canvas><div><b>${esc(t.name)}</b><span>${done} / ${t.items.length}</span><i style="--p:${(done / t.items.length) * 100}%"></i></div>`;
    b.addEventListener('click', () => { sfx.tap(); openAlbum(t); });
    box.appendChild(b);
    lazyThumb(b.querySelector('canvas'), t.items[0], 64);
  }
}

function openAlbum(t) {
  $('#albumTitle').textContent = t.name;
  const box = $('#albumGrid');
  box.innerHTML = '';
  for (const it of t.items) {
    const b = document.createElement('button');
    b.className = 'thumb';
    b.innerHTML = `<canvas></canvas><span>${esc(it.name)}</span>${D.done[it.id] ? '<i class="tick">✓</i>' : ''}`;
    b.addEventListener('click', () => { sfx.tap(); pickSize(it, t); });
    box.appendChild(b);
    lazyThumb(b.querySelector('canvas'), it, 110);
  }
  show('album');
}

function pickSize(it, t) {
  modal({
    title: it.name,
    html: '<p class="muted">選一個大小</p>',
    buttons: Object.entries(SIZES).map(([k, s]) => ({
      label: `${s.name}（約 ${s.beads} 顆）`,
      onClick: () => play({ key: `a:${it.id}:${k}`, kind: 'album', title: it.name, src: it.src, icon: it.icon, p: s, id: it.id, name: it.name }),
    })).concat([{ label: '取消', cls: 'ghost' }]),
  });
}

function playMine(rec, k) {
  const s = SIZES[k] || SIZES.m;
  play({ key: `m:${rec.id}:${k}:${hashStr(JSON.stringify(rec.crop))}`, kind: 'mine', title: rec.name, src: blobUrl(rec), crop: rec.crop, p: s, id: rec.id, name: rec.name });
}

// ---------- 收藏冊 ----------
async function renderCollection() {
  const box = $('#collGrid');
  box.innerHTML = '';
  const items = ALL.filter((it) => D.done[it.id]).map((it) => ({ ...it, t: D.done[it.id] }));
  for (const rec of await mine.all()) if (D.done['m:' + rec.id]) items.push({ id: 'm:' + rec.id, name: rec.name, src: blobUrl(rec), crop: rec.crop, icon: false, t: D.done['m:' + rec.id] });
  items.sort((a, b) => b.t - a.t);
  $('#collEmpty').hidden = items.length > 0;
  $('#collCount').textContent = `${items.length} 張`;
  for (const it of items) {
    const b = document.createElement('button');
    b.className = 'thumb';
    b.innerHTML = `<img alt="" loading="lazy"><span>${esc(it.name)}</span>`;
    const img = b.querySelector('img');
    img.src = it.src;
    if (it.crop) img.style.objectFit = 'cover';
    b.addEventListener('click', () => modal({ title: it.name, html: `<img class="big-pic" src="${it.src}" alt="">`, buttons: [{ label: '關閉', cls: 'ghost' }] }));
    box.appendChild(b);
  }
}

// ---------- 設定 ----------
function openSettings() {
  const s = D.settings;
  const row = (k, label) => `<label class="switch"><span>${label}</span><input type="checkbox" data-set="${k}" ${s[k] ? 'checked' : ''}><i></i></label>`;
  modal({
    title: '設定',
    html: row('sound', '🔊 音效') + row('music', '🎵 背景音樂') + row('vibe', '📳 震動（Android）') + row('fast', '⏩ 轉盤轉快一點') + row('fx', '✨ 珠珠閃亮動態') + row('night', '🌙 夜間模式'),
    buttons: [
      { label: '🎵 選背景音樂', cls: 'ghost', onClick: openPlayer },
      { label: '📜 素材來源', cls: 'ghost', onClick: openCredits },
      { label: '🔄 重新開始教學', cls: 'ghost', onClick: () => play(campaignSpec(1)) },
      { label: '🧹 清除所有進度', cls: 'ghost danger', onClick: confirmReset },
      { label: '完成' },
    ],
  });
  $$('#modal [data-set]').forEach((el) => el.addEventListener('change', () => {
    D.settings[el.dataset.set] = el.checked;
    persist(); applySettings();
  }));
}

// ---------- 背景音樂播放器 ----------
const MODES = [['all', '🔁 輪播'], ['one', '🔂 單曲'], ['shuffle', '🔀 隨機']];
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
let plTimer = 0;
function openPlayer() {
  const st = musicState();
  if (!st.tracks.length) { toast('這個版本沒有背景音樂'); return; }
  const list = st.tracks.map((t, i) => `<li><button data-track="${i}"><span class="pl-n">${i + 1}</span><span class="pl-t"><b>${esc(t.name)}</b><small>${esc(t.desc)}</small></span><span class="pl-d">${mmss(t.dur)}</span></button></li>`).join('');
  modal({
    title: '🎵 背景音樂',
    html: `<div class="player">
      <div class="pl-now"><div class="pl-disc">♪</div><div class="pl-info"><b class="pl-name"></b><small class="pl-desc"></small></div></div>
      <div class="pl-prog"><i></i></div>
      <div class="pl-time"><span class="pl-pos">0:00</span><span class="pl-dur">0:00</span></div>
      <div class="pl-ctrl"><button data-pl="prev" aria-label="上一首">⏮</button><button data-pl="toggle" class="pl-main" aria-label="播放或暫停">▶</button><button data-pl="next" aria-label="下一首">⏭</button></div>
      <div class="seg pl-mode">${MODES.map(([k, l]) => `<button data-mode="${k}">${l}</button>`).join('')}</div>
      <label class="pl-vol"><span>🔈</span><input type="range" min="0" max="100" step="5" aria-label="音量"><span>🔊</span></label>
      <ol class="pl-list">${list}</ol>
    </div>`,
    buttons: [{ label: '關閉', cls: 'ghost' }],
  });
  const box = $('#modal .player');
  box.querySelector('.pl-vol input').value = Math.round(st.vol * 100);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    sfx.tap();
    if (b.dataset.track) { musicOn(); musicPlay(+b.dataset.track); }
    else if (b.dataset.pl === 'prev') { musicOn(); musicPrev(); }
    else if (b.dataset.pl === 'next') { musicOn(); musicNext(); }
    else if (b.dataset.pl === 'toggle') { D.settings.music = !D.settings.music; persist(); applySettings(); unlockAudio(); }
    else if (b.dataset.mode) { D.settings.mmode = b.dataset.mode; persist(); setMusicMode(b.dataset.mode); }
  });
  box.querySelector('.pl-prog').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    musicSeek((e.clientX - r.left) / r.width * musicState().dur);
  });
  box.querySelector('.pl-vol input').addEventListener('input', (e) => { D.settings.mvol = e.target.value / 100; setMusicVol(D.settings.mvol); });
  box.querySelector('.pl-vol input').addEventListener('change', () => persist());
  drawPlayer(st);
  clearInterval(plTimer);
  plTimer = setInterval(() => {
    if ($('#modal').hidden || !$('#modal .player')) { clearInterval(plTimer); return; }
    drawPlayer(musicState());
  }, 250);
}
function musicOn() { if (!D.settings.music) { D.settings.music = true; persist(); } }
function drawPlayer(st) {
  const box = $('#modal .player');
  if (!box || $('#modal').hidden) return;
  const t = st.tracks[st.cur];
  box.querySelector('.pl-name').textContent = t ? t.name : '';
  box.querySelector('.pl-desc').textContent = st.loading ? '載入中…' : (t ? t.desc : '');
  box.querySelector('.pl-pos').textContent = mmss(st.pos);
  box.querySelector('.pl-dur').textContent = mmss(st.dur);
  box.querySelector('.pl-prog i').style.transform = `scaleX(${st.dur ? Math.min(1, st.pos / st.dur) : 0})`;
  box.querySelector('.pl-main').textContent = st.on ? '⏸' : '▶';
  box.classList.toggle('playing', st.playing);
  box.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.mode));
  box.querySelectorAll('[data-track]').forEach((b) => b.classList.toggle('on', +b.dataset.track === st.cur));
}
function syncMusicUI(st) {
  if (D.settings.track !== st.cur) { D.settings.track = st.cur; persist(); }
  $$('[data-act="music"]').forEach((b) => { b.classList.toggle('playing', st.playing); b.classList.toggle('off', !st.on); });
  drawPlayer(st);
}

async function openCredits() {
  let list = [];
  try { list = await (await fetch('assets/credits.json', { cache: 'no-cache' })).json(); } catch (e) { /* 沒有就算了 */ }
  const li = (c) => `<li><b>${esc(c.title || c.file)}</b> — ${esc(c.author || '')}<br><small>${c.license_url ? `<a href="${esc(c.license_url)}" target="_blank" rel="noopener">${esc(c.license || '')}</a>` : esc(c.license || '')}${c.source ? ` · <a href="${esc(c.source)}" target="_blank" rel="noopener">出處</a>` : ''}</small></li>`;
  const items = list.map(li).join('');
  const music = (MUSIC.credits || []).map(li).join('');
  modal({
    title: '素材來源',
    html: `<p class="muted">內建圖片都是公有領域、CC0 或 MIT 授權。背景音樂是專業編曲的純音樂（真人樂團演奏），CC BY 授權，從 Openverse 找到，作者和授權列在下面；本遊戲只剪掉頭尾空白、柔化高音和統一音量。音效由程式即時合成。小雞是原創角色。</p>${music ? `<h4 class="cr-h">🎵 背景音樂素材</h4><ul class="credits">${music}</ul><h4 class="cr-h">🖼️ 圖片</h4>` : ''}<ul class="credits">${items || '<li>（尚無資料）</li>'}</ul>`,
    buttons: [{ label: '關閉', cls: 'ghost' }],
  });
}

function confirmReset() {
  modal({
    title: '清除所有進度？',
    html: '<p>關卡進度、金幣、收藏冊都會歸零。<br>「我的關卡」的圖片會保留。</p>',
    buttons: [
      { label: '清除', cls: 'danger', onClick: () => { resetAll(); location.reload(); } },
      { label: '取消', cls: 'ghost' },
    ],
  });
}

// ---------- 啟動 ----------
function boot() {
  homeChick = new Chick($('#homeChick'));
  gameChick = new Chick($('#gameChick'));
  homeChick.onTap = gameChick.onTap = () => unlockAudio();
  setInterval(() => {
    if (screen !== 'game' || !game || game.over || game.wrong <= 0 || document.hidden || !$('#modal').hidden) { lastPick = performance.now(); return; }
    if (performance.now() - lastPick > 5000 && !gameChick.busy) cheer();
  }, 400);
  initMusic(MUSIC.tracks, { track: D.settings.track, mode: D.settings.mmode, vol: D.settings.mvol });
  onMusicChange(syncMusicUI);
  applySettings();
  refreshHome();

  document.addEventListener('pointerdown', () => unlockAudio(), { once: false, passive: true });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    sfx.tap();
    const act = a.dataset.act;
    if (act === 'play') play(campaignSpec(D.level));
    else if (act === 'albums') { renderThemes(); show('albums'); }
    else if (act === 'mine') { renderMine(); show('mine'); }
    else if (act === 'collection') { renderCollection(); show('collection'); }
    else if (act === 'settings') openSettings();
    else if (act === 'music') openPlayer();
    else if (act === 'home') show('home');
    else if (act === 'back-albums') show('albums');
    else if (act === 'quit') { hooks.change(); show(current && current.kind === 'album' ? 'album' : current && current.kind === 'mine' ? 'mine' : 'home'); }
  });
  $$('[data-boost]').forEach((b) => b.addEventListener('click', () => useBoost(b.dataset.boost)));
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' && $('#modal').dataset.dismiss) closeModal(); });
  window.addEventListener('resize', () => { if (game && screen === 'game') game.resize(); });
  watchBadge();
  document.addEventListener('visibilitychange', () => { if (document.hidden && game && screen === 'game') hooks.change(); });

  initMine({ show, toast, modal, playMine });
  setupUpdates({
    isIdle: () => screen !== 'game' && $('#modal').hidden,
    notify: () => toast('有新版本，回到首頁就會自動更新', 3000),
  });

  // 首頁小雞偶爾跳舞
  setTimeout(() => homeChick.dance('head', { cycles: 2, beat: false }), 900);
  setInterval(() => { if (screen === 'home' && !document.hidden && !homeChick.busy && Math.random() < 0.5) homeChick.dance('random', { cycles: 1, beat: false }); }, 7000);
  show('home');

  // 測試用
  window.__zz = { get game() { return game; }, play, campaignSpec, D };
}

boot();
