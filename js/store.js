// 存檔：進度、設定用 localStorage；「我的關卡」圖片用 IndexedDB（只存在這支手機）
const KEY = 'zzbb-v1';

const DEFAULT = {
  coins: 200,
  level: 1,
  settings: { sound: true, music: true, vibe: true, fast: false, track: 0, mmode: 'all', mvol: 0.7 },
  done: {},      // 完成過的圖：id → 時間
  saves: {},     // 關卡 key → 進度
  seen: {},      // 看過的提示
};

let data = null;

export function db() {
  if (data) return data;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    data = Object.assign(JSON.parse(JSON.stringify(DEFAULT)), raw || {});
    data.settings = Object.assign({}, DEFAULT.settings, data.settings || {});
  } catch (e) {
    data = JSON.parse(JSON.stringify(DEFAULT));
  }
  return data;
}

let timer = 0;
export function persist(now = false) {
  clearTimeout(timer);
  const w = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* 空間不足 */ } };
  if (now) w(); else timer = setTimeout(w, 300);
}

export function saveGame(key, snap) {
  const d = db();
  d.saves[key] = { ...snap, t: Date.now() };
  const keys = Object.keys(d.saves).sort((a, b) => d.saves[b].t - d.saves[a].t);
  for (const k of keys.slice(12)) delete d.saves[k];
  persist();
}
export function loadGame(key) { return db().saves[key] || null; }
export function clearGame(key) { delete db().saves[key]; persist(); }

export function addCoins(n) { db().coins = Math.max(0, db().coins + n); persist(); return db().coins; }

export function resetAll() {
  data = JSON.parse(JSON.stringify(DEFAULT));
  persist(true);
}

// ---------- IndexedDB：我的關卡 ----------
let idb = null;
function open() {
  if (idb) return idb;
  idb = new Promise((res, rej) => {
    const r = indexedDB.open('zzbb', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('mine', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return idb;
}
async function tx(mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction('mine', mode);
    const st = t.objectStore('mine');
    const out = fn(st);
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
export const mine = {
  all: () => tx('readonly', (s) => s.getAll()).then((a) => (a || []).sort((x, y) => y.created - x.created)),
  get: (id) => tx('readonly', (s) => s.get(id)),
  put: (rec) => tx('readwrite', (s) => s.put(rec)),
  del: (id) => tx('readwrite', (s) => s.delete(id)),
};

export async function askPersist() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch (e) { /* 不支援 */ }
}
