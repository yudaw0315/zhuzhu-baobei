// 音效：Web Audio 即時合成。背景音樂：5 首原創曲（assets/_music），下載解碼後用 Web Audio 播放
// （不用 <audio>：iPhone 的 Safari 對離線快取裡的音檔常常播不出來，解碼後播放最穩，也能離線）
let ctx = null, master, sfxBus, musicBus, noiseBuf;
const on = { sound: true, music: true, vibe: true };

function init() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
  sfxBus = ctx.createGain(); sfxBus.gain.value = on.sound ? 1 : 0; sfxBus.connect(master);
  musicBus = ctx.createGain(); musicBus.gain.value = 0; musicBus.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return true;
}

export function unlockAudio() {
  if (!init()) return;
  if (ctx.state === 'suspended') ctx.resume();
  if (on.music && !src && !loading && performance.now() - lastFail > 15000) startTrack(cur, offset);
}

export function setAudio(opts) {
  const was = on.music;
  Object.assign(on, opts);
  if (!ctx) { emit(); return; }
  sfxBus.gain.setTargetAtTime(on.sound ? 1 : 0, ctx.currentTime, 0.02);
  if (on.music && !was) startTrack(cur, offset);
  if (!on.music && was) pauseMusic();
  emit();
}

export function vibrate(ms) {
  if (!on.vibe || !navigator.vibrate) return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try { navigator.vibrate(ms); } catch (e) { /* 不支援就算了 */ }
}

function tone(freq, dur, o = {}) {
  if (!ctx || (!on.sound && !o.music)) return;
  const t = ctx.currentTime + (o.when || 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(freq, t);
  if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq * o.slide), t + dur);
  const v = o.vol ?? 0.2;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + (o.attack || 0.006));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g); g.connect(o.dest || sfxBus);
  osc.start(t); osc.stop(t + dur + 0.05);
}

function noise(dur, o = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + (o.when || 0);
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = o.ftype || 'highpass'; f.frequency.value = o.freq || 6000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(o.vol ?? 0.15, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(o.dest || sfxBus);
  src.start(t); src.stop(t + dur + 0.02);
}

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const hz = (semi) => 523.25 * Math.pow(2, semi / 12);

export const sfx = {
  tap() { tone(880, 0.06, { type: 'triangle', vol: 0.08 }); },
  pick(n) {
    for (let i = 0; i < Math.min(n, 6); i++) tone(hz(PENTA[i + 1]) / 2, 0.09, { type: 'triangle', vol: 0.09, when: i * 0.03, slide: 1.5 });
  },
  pop(combo) {
    const s = PENTA[Math.min(combo, PENTA.length - 1)];
    tone(hz(s), 0.14, { type: 'sine', vol: 0.2, slide: 1.25 });
    tone(hz(s) * 2, 0.06, { type: 'triangle', vol: 0.05 });
  },
  enter() { tone(1300, 0.03, { type: 'sine', vol: 0.03 }); },
  colorDone() { [0, 4, 7, 12, 16].forEach((s, i) => tone(hz(s), 0.22, { type: 'triangle', vol: 0.12, when: i * 0.07 })); },
  win() {
    [0, 4, 7, 12, 7, 12, 16, 19, 24].forEach((s, i) => tone(hz(s), 0.3, { type: 'triangle', vol: 0.13, when: i * 0.09 }));
    noise(0.5, { when: 0.8, vol: 0.06, freq: 8000 });
  },
  fail() { [7, 4, 0, -5].forEach((s, i) => tone(hz(s) / 2, 0.3, { type: 'sine', vol: 0.14, when: i * 0.16, slide: 0.94 })); },
  wrong() { tone(220, 0.12, { type: 'square', vol: 0.04, slide: 0.8 }); },
  coin() { tone(1568, 0.08, { type: 'square', vol: 0.04 }); tone(2093, 0.16, { type: 'square', vol: 0.04, when: 0.07 }); },
  magic() { for (let i = 0; i < 8; i++) tone(hz(PENTA[i % PENTA.length] + 12), 0.12, { type: 'sine', vol: 0.06, when: i * 0.04 }); },
};

// 跳舞時的「咚 咚 嚓」節奏
export function danceBeat(ms, bpm = 128) {
  if (!ctx || !on.sound) return;
  const beat = 60 / bpm;
  const n = Math.floor(ms / 1000 / (beat / 2));
  for (let i = 0; i < n; i++) {
    const w = i * beat / 2;
    if (i % 4 === 0 || i % 8 === 5) tone(110, 0.18, { slide: 0.4, vol: 0.32, when: w });
    if (i % 4 === 2) noise(0.12, { when: w, vol: 0.13, freq: 1800, ftype: 'bandpass' });
    noise(0.03, { when: w, vol: 0.05, freq: 9000 });
  }
  if (musicBus && on.music) {
    musicBus.gain.setTargetAtTime(level() * 0.25, ctx.currentTime, 0.05);
    musicBus.gain.setTargetAtTime(level(), ctx.currentTime + ms / 1000, 0.3);
  }
}

// ---------- 背景音樂播放器 ----------
const MUSIC_GAIN = 0.55;
let tracks = [], cur = 0, mode = 'all', vol = 0.7;
let src = null, srcGain = null, buf = null, bufIdx = -1, startAt = 0, offset = 0;
let loading = false, loadSeq = 0, lastFail = -1e9, fails = 0;
const listeners = new Set();

function level() { return on.music ? MUSIC_GAIN * vol : 0; }
function emit() { const st = musicState(); listeners.forEach((f) => { try { f(st); } catch (e) { /* 畫面更新失敗不影響播放 */ } }); }
function posNow() {
  if (!src || !buf) return offset;
  return Math.max(0, ctx.currentTime - startAt) % buf.duration;
}
function decode(ab) {
  return new Promise((res, rej) => {
    const p = ctx.decodeAudioData(ab, res, rej); // 舊版 Safari 只支援 callback
    if (p && p.then) p.then(res, rej);
  });
}

export function initMusic(list, opts = {}) {
  tracks = list || [];
  cur = Math.min(Math.max(0, opts.track | 0), Math.max(0, tracks.length - 1));
  mode = opts.mode || 'all';
  vol = opts.vol ?? 0.7;
}
export function onMusicChange(f) { listeners.add(f); return () => listeners.delete(f); }
export function musicState() {
  return {
    tracks, cur, mode, vol, loading, on: on.music, playing: !!src,
    pos: posNow(), dur: bufIdx === cur && buf ? buf.duration : (tracks[cur]?.dur || 0),
  };
}

function stopSrc() {
  if (!src) return;
  offset = posNow();
  const s = src, g = srcGain;
  src = null; srcGain = null;
  s.onended = null;
  const t = ctx.currentTime;
  g.gain.setTargetAtTime(0, t, 0.04); // 淡出，避免「啪」一聲
  try { s.stop(t + 0.25); } catch (e) { /* 已經停了 */ }
  setTimeout(() => { try { s.disconnect(); g.disconnect(); } catch (e) { /* 無妨 */ } }, 400);
}

async function startTrack(i, at = 0) {
  if (!ctx || !tracks.length) return;
  stopSrc();
  cur = ((i % tracks.length) + tracks.length) % tracks.length;
  offset = at;
  const seq = ++loadSeq;
  if (bufIdx !== cur) {
    loading = true; emit();
    try {
      const r = await fetch(tracks[cur].src);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await decode(await r.arrayBuffer());
      if (seq !== loadSeq) return;
      buf = b; bufIdx = cur; fails = 0; // 舊的那首放掉，手機記憶體只留一首
    } catch (e) {
      if (seq !== loadSeq) return;
      loading = false; lastFail = performance.now(); emit();
      if (++fails < tracks.length && on.music) setTimeout(() => { if (seq === loadSeq && on.music) startTrack(cur + 1); }, 500);
      return;
    }
    loading = false;
  }
  if (seq !== loadSeq) return;
  if (!on.music) { offset = at; emit(); return; }
  if (at >= buf.duration - 0.05) at = 0;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = buf; s.loop = mode === 'one';
  g.gain.value = 0; g.gain.setTargetAtTime(1, ctx.currentTime, at > 0 ? 0.08 : 0.01);
  s.connect(g); g.connect(musicBus);
  s.onended = () => { if (src !== s) return; src = null; srcGain = null; offset = 0; nextAuto(); };
  startAt = ctx.currentTime - at;
  s.start(0, at);
  src = s; srcGain = g;
  musicBus.gain.setTargetAtTime(level(), ctx.currentTime, 0.2);
  emit();
}
function randOther() {
  if (tracks.length < 2) return cur;
  let j = cur;
  while (j === cur) j = Math.floor(Math.random() * tracks.length);
  return j;
}
function nextAuto() {
  if (!on.music) { emit(); return; }
  startTrack(mode === 'shuffle' ? randOther() : cur + 1, 0);
}
function pauseMusic() {
  stopSrc();
  loadSeq++; loading = false;
  if (musicBus) musicBus.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
}

// 播放器按鈕用：選歌一定會打開音樂
export function musicPlay(i) {
  on.music = true;
  if (!init()) return;
  if (ctx.state === 'suspended') ctx.resume();
  offset = 0;
  startTrack(i, 0);
}
export function musicNext() { musicPlay(mode === 'shuffle' ? randOther() : cur + 1); }
export function musicPrev() { musicPlay(posNow() > 3 ? cur : cur - 1); }
export function musicSeek(t) {
  const d = bufIdx === cur && buf ? buf.duration : (tracks[cur]?.dur || 0);
  t = Math.max(0, Math.min(d - 0.2, t));
  if (src) startTrack(cur, t); else { offset = t; emit(); }
}
export function setMusicMode(m) { mode = m; if (src) src.loop = m === 'one'; emit(); }
export function setMusicVol(v) {
  vol = Math.max(0, Math.min(1, v));
  if (ctx) musicBus.gain.setTargetAtTime(level(), ctx.currentTime, 0.05);
  emit();
}

document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend(); else ctx.resume();
});
