// 音效與背景音樂：全部用 Web Audio 即時合成，沒有任何音檔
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
  if (on.music && !musicTimer) startMusic();
}

export function setAudio(opts) {
  Object.assign(on, opts);
  if (!ctx) return;
  sfxBus.gain.setTargetAtTime(on.sound ? 1 : 0, ctx.currentTime, 0.02);
  if (on.music) startMusic(); else stopMusic();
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
    musicBus.gain.setTargetAtTime(0.03, ctx.currentTime, 0.05);
    musicBus.gain.setTargetAtTime(0.16, ctx.currentTime + ms / 1000, 0.3);
  }
}

// 背景音樂：音樂盒風格，五聲音階隨機旋律
let musicTimer = null, nextT = 0, step = 0;
const CHORDS = [[0, 4, 7], [-5, -1, 2], [-3, 0, 4], [-7, -3, 0]];
function startMusic() {
  if (!ctx || musicTimer) return;
  musicBus.gain.setTargetAtTime(0.16, ctx.currentTime, 0.5);
  nextT = ctx.currentTime + 0.1; step = 0;
  let last = 4;
  musicTimer = setInterval(() => {
    if (!ctx || ctx.state !== 'running') return;
    const sixteenth = 60 / 92 / 2;
    while (nextT < ctx.currentTime + 0.4) {
      const bar = Math.floor(step / 8) % 4;
      const ch = CHORDS[bar];
      const when = nextT - ctx.currentTime;
      if (step % 8 === 0) tone(hz(ch[0] - 24), 1.4, { type: 'sine', vol: 0.22, when, dest: musicBus, music: true });
      if (step % 4 === 2) tone(hz(ch[1] - 12), 0.5, { type: 'triangle', vol: 0.07, when, dest: musicBus, music: true });
      if (Math.random() < 0.55) {
        last = Math.max(0, Math.min(PENTA.length - 1, last + Math.round((Math.random() - 0.5) * 4)));
        tone(hz(PENTA[last]), 0.5, { type: 'sine', vol: 0.1, when, dest: musicBus, music: true });
        tone(hz(PENTA[last]) * 2, 0.25, { type: 'sine', vol: 0.025, when, dest: musicBus, music: true });
      }
      nextT += sixteenth; step++;
    }
  }, 120);
}
function stopMusic() {
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  if (musicBus) musicBus.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
}

document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend(); else ctx.resume();
});
