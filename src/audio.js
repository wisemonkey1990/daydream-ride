// 全部用 WebAudio 合成，无需音频文件
const CHORDS = [
  [220, 277.2, 329.6, 440],
  [196, 246.9, 293.7, 392],
  [261.6, 329.6, 392, 523.3],
  [146.8, 174.6, 220, 293.7],
  [196, 233.1, 293.7, 392]
];

class AudioSys {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('dr-muted') === '1';
    this.biome = -1;
    this.vm = 0.7;
    this.vs = 0.8;
  }
  setVolumes(m, s) {
    this.vm = m;
    this.vs = s;
    if (this.musicG) {
      this.musicG.gain.value = m;
      this.sfxG.gain.value = s;
    }
  }
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);
    this.musicG = ctx.createGain();
    this.sfxG = ctx.createGain();
    this.musicG.connect(this.master);
    this.sfxG.connect(this.master);
    this.musicG.gain.value = this.vm;
    this.sfxG.gain.value = this.vs;

    const pad = ctx.createGain();
    pad.gain.value = 0.05;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    pad.connect(lp).connect(this.musicG);
    this.oscs = CHORDS[0].map((f, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1.5) * 4;
      o.connect(pad);
      o.start();
      return o;
    });
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.12;
    const lg = ctx.createGain();
    lg.gain.value = 0.025;
    lfo.connect(lg).connect(pad.gain);
    lfo.start();

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    this.windF = ctx.createBiquadFilter();
    this.windF.type = 'bandpass';
    this.windF.frequency.value = 500;
    this.windG = ctx.createGain();
    this.windG.gain.value = 0;
    src.connect(this.windF).connect(this.windG).connect(this.musicG);
    src.start();
  }
  setBiome(i) {
    if (!this.ctx || i === this.biome) return;
    this.biome = i;
    const t = this.ctx.currentTime;
    this.oscs.forEach((o, k) => o.frequency.setTargetAtTime(CHORDS[i][k], t, 1.5));
  }
  wind(speed, boost) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.windG.gain.setTargetAtTime(Math.min(0.12, speed * 0.004 + boost * 0.05), t, 0.2);
    this.windF.frequency.setTargetAtTime(350 + speed * 25 + boost * 500, t, 0.2);
  }
  tone(freq, dur, type = 'sine', vol = 0.15, slide = 0, delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfxG);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  orb() { this.tone(880, 0.14, 'sine', 0.13, 1.5); }
  butterfly() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.12, 1, i * 0.07)); }
  hit() { this.tone(160, 0.35, 'square', 0.14, 0.35); this.tone(90, 0.4, 'sawtooth', 0.1, 0.5); }
  win() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, 'sine', 0.14, 1, i * 0.1)); }
  over() { [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.6, 'triangle', 0.13, 1, i * 0.18)); }
  jump() { this.tone(300, 0.18, 'sine', 0.08, 1.8); }
  toggle() {
    this.muted = !this.muted;
    localStorage.setItem('dr-muted', this.muted ? '1' : '0');
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.8;
    return this.muted;
  }
}
export const audio = new AudioSys();
