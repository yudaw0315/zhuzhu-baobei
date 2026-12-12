// 自動更新：每次打開／切回 App 時檢查 version.json，有新版就在安全的時機自動重新載入
import { VERSION } from './version.js?v=1212-135329';

let reg = null, pending = null, opts = { isIdle: () => true, notify: () => {} };

export function setupUpdates(o) {
  opts = Object.assign(opts, o);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then((r) => { reg = r; }).catch(() => {});
  }
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 20 * 60 * 1000);
}

async function check() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    if (!j.v || j.v === VERSION) return;
    if (sessionStorage.getItem('zzbb-reloaded') === j.v) return; // 已經重新載入過，避免一直重來
    pending = j.v;
    try { reg && reg.update(); } catch (e) { /* 沒關係 */ }
    opts.notify(j.v);
    tryApply();
  } catch (e) { /* 離線時略過 */ }
}

// 在首頁、或剛過關時呼叫：有新版就更新
export function tryApply() {
  if (!pending || !opts.isIdle()) return false;
  sessionStorage.setItem('zzbb-reloaded', pending);
  const bar = document.getElementById('updateBar');
  if (bar) bar.hidden = false;
  // 換一個網址重新打開，避免瀏覽器拿快取裡的舊頁面
  setTimeout(() => location.replace(location.pathname + '?v=' + encodeURIComponent(pending)), 900);
  return true;
}

export function hasPending() { return !!pending; }
export { VERSION };
