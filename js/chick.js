// 加油小雞：會跳閃身步、浪子踢球、狗熊哆嗦毛、搖頭晃腦
import { danceBeat } from './audio.js?v=1212-150505';

const SVG = `
<svg class="chick" viewBox="-80 -155 160 165" aria-hidden="true">
  <defs>
    <radialGradient id="ckBody" cx="40%" cy="35%" r="70%">
      <stop offset="0" stop-color="#fff3a6"/><stop offset=".6" stop-color="#ffd84d"/><stop offset="1" stop-color="#f6b928"/>
    </radialGradient>
    <radialGradient id="ckHead" cx="40%" cy="35%" r="70%">
      <stop offset="0" stop-color="#fff6bd"/><stop offset=".65" stop-color="#ffdc55"/><stop offset="1" stop-color="#f4b62a"/>
    </radialGradient>
  </defs>
  <ellipse class="ck-shadow" cx="0" cy="3" rx="36" ry="6"/>
  <g class="ck-all">
    <g class="ck-drops">
      <circle r="4" style="--dx:-46px;--dy:-30px" cx="-20" cy="-70"/>
      <circle r="3" style="--dx:44px;--dy:-38px" cx="20" cy="-80"/>
      <circle r="3.5" style="--dx:-40px;--dy:16px" cx="-26" cy="-50"/>
      <circle r="3" style="--dx:48px;--dy:10px" cx="26" cy="-46"/>
      <circle r="2.5" style="--dx:-10px;--dy:-52px" cx="-6" cy="-120"/>
      <circle r="2.5" style="--dx:16px;--dy:-50px" cx="8" cy="-124"/>
    </g>
    <g class="ck-ball"><circle r="8" class="ball"/><circle r="3" cx="-2.5" cy="-2.5" fill="#fff" opacity=".7"/></g>
    <g transform="translate(-13 -26)"><g class="ck-legL">
      <path class="leg" d="M0 0 L0 22 M0 22 L-8 27 M0 22 L0 29 M0 22 L8 27"/>
    </g></g>
    <g transform="translate(13 -26)"><g class="ck-legR">
      <path class="leg" d="M0 0 L0 22 M0 22 L-8 27 M0 22 L0 29 M0 22 L8 27"/>
    </g></g>
    <g transform="translate(0 -28)"><g class="ck-body">
      <g transform="translate(-33 -40)"><g class="ck-wingL">
        <path class="wing" d="M2 -2 C-14 2 -22 22 -8 32 C2 28 8 14 2 -2Z"/>
      </g></g>
      <g transform="translate(33 -40)"><g class="ck-wingR">
        <path class="wing" d="M-2 -2 C14 2 22 22 8 32 C-2 28 -8 14 -2 -2Z"/>
      </g></g>
      <ellipse cx="0" cy="-36" rx="38" ry="36" fill="url(#ckBody)"/>
      <ellipse cx="0" cy="-24" rx="23" ry="19" class="belly"/>
      <g transform="translate(0 -64)"><g class="ck-head">
        <path class="tuft" d="M-3 -50 C-12 -62 -6 -70 2 -66 C0 -60 4 -56 6 -54 C8 -64 16 -66 18 -60 C10 -58 8 -52 6 -48Z"/>
        <circle cx="0" cy="-26" r="28" fill="url(#ckHead)"/>
        <g class="eyes">
          <g class="eye-open">
            <ellipse cx="-11" cy="-30" rx="4.4" ry="5.6"/><ellipse cx="11" cy="-30" rx="4.4" ry="5.6"/>
            <circle cx="-9.4" cy="-32.2" r="1.7" fill="#fff"/><circle cx="12.6" cy="-32.2" r="1.7" fill="#fff"/>
          </g>
          <path class="eye-happy" d="M-16 -28 Q-11 -36 -6 -28 M6 -28 Q11 -36 16 -28"/>
          <path class="eye-sad" d="M-16 -33 L-7 -29 M16 -33 L7 -29"/>
        </g>
        <ellipse class="blush" cx="-19" cy="-18" rx="6" ry="3.6"/>
        <ellipse class="blush" cx="19" cy="-18" rx="6" ry="3.6"/>
        <path class="beak" d="M-6.5 -22 Q0 -24 6.5 -22 L0 -13.5Z"/>
      </g></g>
    </g></g>
  </g>
</svg>`;

export const DANCES = {
  shan: { label: '閃身步！', ms: 1000 },
  kick: { label: '浪子踢球！', ms: 1000 },
  bear: { label: '狗熊哆嗦毛！', ms: 1600 },
  head: { label: '搖頭晃腦～', ms: 800 },
};
const NAMES = Object.keys(DANCES);

export class Chick {
  static n = 0;
  constructor(host, { tapDance = true } = {}) {
    this.host = host;
    host.classList.add('chick-host');
    const uid = 'ck' + (++Chick.n);
    host.innerHTML = SVG.replace(/ckBody|ckHead/g, (m) => m + uid) + '<div class="bubble" hidden></div>';
    this.svg = host.querySelector('svg');
    this.bubble = host.querySelector('.bubble');
    this.busy = false;
    this._sayT = 0;
    this._blink();
    if (tapDance) host.addEventListener('click', () => { this.onTap?.(); this.dance(); });
  }

  _blink() {
    clearTimeout(this._bt);
    this._bt = setTimeout(() => {
      if (!document.hidden) {
        this.svg.classList.add('blink');
        setTimeout(() => this.svg.classList.remove('blink'), 140);
      }
      this._blink();
    }, 2500 + Math.random() * 3000);
  }

  say(text, ms = 2600) {
    clearTimeout(this._sayT);
    this.bubble.textContent = text;
    this.bubble.hidden = false;
    this.bubble.classList.remove('pop');
    void this.bubble.offsetWidth;
    this.bubble.classList.add('pop');
    this._sayT = setTimeout(() => { this.bubble.hidden = true; }, ms);
  }

  mood(m) {
    this.svg.classList.remove('sad', 'cheer');
    if (m) this.svg.classList.add(m);
  }

  // name: 'shan' | 'kick' | 'bear' | 'head' | 'random'
  dance(name = 'random', { cycles = 2, label = true, beat = true } = {}) {
    if (name === 'random') name = NAMES[Math.floor(Math.random() * NAMES.length)];
    const d = DANCES[name];
    if (name === 'bear') cycles = 1;
    const ms = d.ms * cycles;
    this.mood(null);
    NAMES.forEach((n) => this.svg.classList.remove('d-' + n));
    void this.svg.getBoundingClientRect();
    this.svg.style.setProperty('--cy', cycles);
    this.svg.style.setProperty('--cy2', cycles * 2);
    this.svg.classList.add('d-' + name);
    if (label) this.say(d.label, ms + 300);
    if (beat) danceBeat(ms);
    this.busy = true;
    clearTimeout(this._dt);
    return new Promise((res) => {
      this._dt = setTimeout(() => {
        this.svg.classList.remove('d-' + name);
        this.busy = false;
        res();
      }, ms + 30);
    });
  }

  async combo() {
    for (const n of ['shan', 'kick', 'bear', 'head']) await this.dance(n, { cycles: 2 });
  }

  jump() {
    this.svg.classList.remove('d-jump');
    void this.svg.getBoundingClientRect();
    this.svg.classList.add('d-jump');
    setTimeout(() => this.svg.classList.remove('d-jump'), 650);
  }
}
