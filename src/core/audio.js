import { settings } from './settings.js';

// Everything here is synthesised, so the game ships without audio files.
class Audio {
  constructor() { this.ctx = null; this.amb = null; this.pad = null; }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    this.ctx = new C();
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = settings.get('sound') === 'on' ? 0.9 : 0;
    this.comp = c.createDynamicsCompressor();
    this.master.connect(this.comp).connect(c.destination);
    this.verb = c.createConvolver();
    this.verb.buffer = this._impulse(3.2, 2.6);
    this.verbIn = c.createGain(); this.verbIn.gain.value = 0.5;
    this.verbIn.connect(this.verb).connect(this.master);
    this.noiseBuf = this._noise(4);
    this.brownBuf = this._noise(4, true);
  }

  setEnabled(on) { if (this.master) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.2); }

  _impulse(sec, decay) {
    const c = this.ctx, len = c.sampleRate * sec, b = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
    return b;
  }
  _noise(sec, brown) {
    const c = this.ctx, len = c.sampleRate * sec, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
    return b;
  }
  _src(buf, loop = true) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s; }

  // Long-running bed of sound for a place.
  ambience(kind) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    if (this.amb) { const old = this.amb; old.out.gain.setTargetAtTime(0, t, 0.6); setTimeout(() => old.stop(), 3000); this.amb = null; }
    if (!kind) return;
    const out = c.createGain(); out.gain.value = 0; out.connect(this.master);
    const nodes = [];
    const stopFns = [];
    const noise = (buf, type, freq, q, gain) => {
      const s = this._src(buf); const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = gain; s.connect(f).connect(g).connect(out); s.start(); nodes.push(s); return { s, f, g };
    };
    if (kind === 'water') {
      noise(this.brownBuf, 'lowpass', 380, 0.7, 0.9);
      const hi = noise(this.noiseBuf, 'bandpass', 900, 0.6, 0.05);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.08; lg.gain.value = 260; lfo.connect(lg).connect(hi.f.frequency); lfo.start(); nodes.push(lfo);
      const iv = setInterval(() => this.bubble(0.05 + Math.random() * 0.05), 900);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'wind') {
      const w = noise(this.noiseBuf, 'bandpass', 520, 0.5, 0.35);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.06; lg.gain.value = 300; lfo.connect(lg).connect(w.f.frequency); lfo.start(); nodes.push(lfo);
      noise(this.brownBuf, 'lowpass', 160, 0.7, 0.5);
      const iv = setInterval(() => { if (Math.random() < 0.5) this.insect(); }, 1500);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'jungle') {
      noise(this.noiseBuf, 'bandpass', 2400, 0.4, 0.04);
      noise(this.brownBuf, 'lowpass', 220, 0.7, 0.45);
      const iv = setInterval(() => { if (Math.random() < 0.7) this.bird(); }, 1100);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'storm') {
      noise(this.noiseBuf, 'highpass', 1800, 0.5, 0.22);
      noise(this.noiseBuf, 'bandpass', 700, 0.4, 0.16);
      noise(this.brownBuf, 'lowpass', 180, 0.7, 0.6);
    } else if (kind === 'deep') {
      noise(this.brownBuf, 'lowpass', 140, 0.7, 1.1);
    } else if (kind === 'foundry') {
      noise(this.brownBuf, 'lowpass', 110, 0.7, 0.75);
      noise(this.noiseBuf, 'bandpass', 3200, 0.8, 0.018);
      const o = c.createOscillator(); o.frequency.value = 50; const g = c.createGain(); g.gain.value = 0.035; o.connect(g).connect(out); o.start(); nodes.push(o);
      const o2 = c.createOscillator(); o2.frequency.value = 100.6; const g2 = c.createGain(); g2.gain.value = 0.012; o2.connect(g2).connect(out); o2.start(); nodes.push(o2);
      // distant machinery: a clank or a hiss every few seconds
      const iv = setInterval(() => { const r = Math.random(); if (r < 0.35) this.thud?.(0.25); else if (r < 0.55) this.creak?.(); }, 2300);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'city') {
      // a river quarter after the water: lapping, a far road, birds by day and crickets after dark
      const lap = noise(this.brownBuf, 'bandpass', 260, 0.8, 0.5);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.21; lg.gain.value = 0.25; lfo.connect(lg).connect(lap.g.gain); lfo.start(); nodes.push(lfo);
      noise(this.brownBuf, 'lowpass', 140, 0.7, 0.42);
      noise(this.noiseBuf, 'bandpass', 1400, 0.4, 0.012);
      const iv = setInterval(() => { const r = Math.random(); if (this.night) { if (r < 0.7) this.insect(); } else if (r < 0.45) this.bird(); else if (r < 0.52) this.whistle(900 + Math.random() * 500, true); }, 1300);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'marsh') {
      // still water, reeds in a light wind; birds by day, insects and far frogs after dark
      const lap = noise(this.brownBuf, 'bandpass', 300, 0.8, 0.35);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.17; lg.gain.value = 0.18; lfo.connect(lg).connect(lap.g.gain); lfo.start(); nodes.push(lfo);
      noise(this.noiseBuf, 'bandpass', 1900, 0.5, 0.02);
      noise(this.brownBuf, 'lowpass', 150, 0.7, 0.3);
      const iv = setInterval(() => {
        const r = Math.random();
        if (this.night) { if (r < 0.6) this.insect(); else if (r < 0.85) this.croak(140 + Math.random() * 120, 0, 0.012); }
        else if (r < 0.35) this.bird(); else if (r < 0.5) this.insect(); else if (r < 0.6) this.croak(160 + Math.random() * 90, 0, 0.01);
      }, 1200);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'scrub') {
      // dry wind through grass, cicadas by day, crickets after dark; a fire bed that
      // stays silent until fireLevel() turns it up
      const w = noise(this.noiseBuf, 'bandpass', 640, 0.45, 0.22);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 320; lfo.connect(lg).connect(w.f.frequency); lfo.start(); nodes.push(lfo);
      noise(this.brownBuf, 'lowpass', 150, 0.7, 0.35);
      const roar = noise(this.brownBuf, 'lowpass', 420, 0.6, 0);
      const crack = noise(this.noiseBuf, 'highpass', 2600, 0.4, 0);
      this._fire = { roar: roar.g.gain, crack: crack.g.gain, v: 0 };
      const iv = setInterval(() => {
        const r = Math.random(), f = this._fire?.v ?? 0;
        if (f > 0.05) { for (let i = 0; i < 1 + f * 5; i++) if (Math.random() < 0.7) this._burst(0.03 + Math.random() * 0.05, 1800 + Math.random() * 2500, 3, 0.05 + f * 0.25, 'bandpass'); }
        else if (this.night) { if (r < 0.7) this.insect(); }
        else if (r < 0.3) this.cicada(); else if (r < 0.55) this.bird();
      }, 260);
      stopFns.push(() => { clearInterval(iv); this._fire = null; });
    } else if (kind === 'surf') {
      // waves rolling in on a slow beat, a hiss of foam running up the sand; crickets
      // at night, gulls by day. surfUnder() muffles it all when the camera goes under
      const rum = noise(this.brownBuf, 'lowpass', 260, 0.7, 0.55);
      const wash = noise(this.noiseBuf, 'bandpass', 1100, 0.35, 0.0);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.19; lg.gain.value = 0.16; lfo.connect(lg).connect(wash.g.gain); lfo.start(); nodes.push(lfo);
      const lg2 = c.createGain(); lg2.gain.value = 0.25; lfo.connect(lg2).connect(rum.g.gain);
      wash.g.gain.value = 0.17;
      this._surf = { rum: rum.f, wash: wash.f };
      const iv = setInterval(() => { const r = Math.random(); if (this._surfUnder > 0.5) { if (r < 0.4) this.bubble(0.03); } else if (this.night) { if (r < 0.55) this.insect(); } else if (r < 0.3) this.gull(); }, 1400);
      stopFns.push(() => { clearInterval(iv); this._surf = null; });
    } else if (kind === 'river') {
      // a broad slow river: a low current, water chuckling on snags, the forest
      // all round; howler-ish birds by day, frogs and insects at dusk
      const rum = noise(this.brownBuf, 'lowpass', 240, 0.7, 0.5);
      const wash = noise(this.noiseBuf, 'bandpass', 900, 0.5, 0.06);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.11; lg.gain.value = 0.04; lfo.connect(lg).connect(wash.g.gain); lfo.start(); nodes.push(lfo);
      noise(this.noiseBuf, 'bandpass', 2400, 0.6, 0.015);
      this._surf = { rum: rum.f, wash: wash.f };
      const iv = setInterval(() => {
        const r = Math.random();
        if (this._surfUnder > 0.5) { if (r < 0.5) this.bubble(0.03); return; }
        if (r < 0.25) this.bubble(0.025);
        if (this.night) { if (r < 0.5) this.insect(); else if (r < 0.7) this.croak(150 + Math.random() * 100, 0, 0.01); }
        else if (r < 0.35) this.bird(); else if (r < 0.5) this.insect();
      }, 1300);
      stopFns.push(() => { clearInterval(iv); this._surf = null; });
    } else if (kind === 'snow') {
      // winter wood: wind through bare branches that rises and falls, the odd creak,
      // another owl a long way off. windLevel() drives it for the storm
      const w = noise(this.noiseBuf, 'bandpass', 420, 0.45, 0.16);
      const lfo = c.createOscillator(); const lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 0.08; lfo.connect(lg).connect(w.g.gain); lfo.start(); nodes.push(lfo);
      noise(this.brownBuf, 'lowpass', 120, 0.7, 0.35);
      this._wind = { g: w.g, f: w.f, k: 0 };
      const iv = setInterval(() => { const r = Math.random(); if (r < 0.25) this.creak(); else if (r < 0.33) this.hoot(); }, 2600);
      stopFns.push(() => { clearInterval(iv); this._wind = null; });
    } else if (kind === 'barn') {
      // the inside of an old wooden barn: a low room tone, the boards settling,
      // crickets outside at night and sparrows under the eaves by day
      noise(this.brownBuf, 'lowpass', 160, 0.7, 0.3);
      noise(this.noiseBuf, 'bandpass', 900, 0.5, 0.012);
      const iv = setInterval(() => { const r = Math.random(); if (r < 0.18) this.creak(); else if (this.night) { if (r < 0.75) this.cricket(); } else if (r < 0.5) this.bird(); }, 1500);
      stopFns.push(() => clearInterval(iv));
    } else if (kind === 'hum') {
      noise(this.brownBuf, 'lowpass', 120, 0.7, 0.6);
      const o = c.createOscillator(); o.frequency.value = 55; const g = c.createGain(); g.gain.value = 0.05; o.connect(g).connect(out); o.start(); nodes.push(o);
    }
    out.gain.setTargetAtTime(0.55, t, 1.2);
    this.amb = { out, stop: () => { nodes.forEach(n => { try { n.stop(); } catch {} }); stopFns.forEach(f => f()); out.disconnect(); } };
  }

  // Slow chord pad; root in Hz, chord as semitone offsets.
  music(root = 110, chords = [[0, 7, 12, 16], [5, 12, 17, 21], [3, 10, 15, 19], [-2, 7, 14, 17]], vol = 0.05) {
    if (!this.ctx) return;
    const c = this.ctx;
    if (this.pad) { const old = this.pad; old.out.gain.setTargetAtTime(0, c.currentTime, 1); setTimeout(() => old.stop(), 4000); this.pad = null; }
    if (!chords) return;
    const out = c.createGain(); out.gain.value = 0; out.connect(this.master); out.connect(this.verbIn);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.connect(out);
    const voices = [];
    for (let i = 0; i < 4; i++) {
      const o1 = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
      o1.type = 'sawtooth'; o2.type = 'triangle'; o2.detune.value = 7; g.gain.value = 0.18;
      o1.connect(g); o2.connect(g); g.connect(lp); o1.start(); o2.start(); voices.push([o1, o2]);
    }
    let step = 0;
    const play = () => {
      const ch = chords[step++ % chords.length], t = c.currentTime;
      voices.forEach(([a, b], i) => { const f = root * Math.pow(2, ch[i] / 12); a.frequency.setTargetAtTime(f, t, 0.8); b.frequency.setTargetAtTime(f, t, 0.8); });
      lp.frequency.setTargetAtTime(600 + Math.random() * 700, t, 2);
    };
    play();
    const iv = setInterval(play, 8000);
    out.gain.setTargetAtTime(vol, c.currentTime, 3);
    this.pad = { out, stop: () => { clearInterval(iv); voices.flat().forEach(o => o.stop()); out.disconnect(); } };
  }

  _env(node, t, a, peak, d) { node.gain.setValueAtTime(0.0001, t); node.gain.exponentialRampToValueAtTime(peak, t + a); node.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  // a send panned left or right, for sounds the player has to place by ear
  _pan(pan) {
    if (!pan || !this.ctx.createStereoPanner) return this.master;
    const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.master);
    setTimeout(() => p.disconnect(), 4000);
    return p;
  }
  _tone(freq, type, dur, vol, slideTo, wet = 0.3, delay = 0, dest = null) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    this._env(g, t, 0.005, vol, dur);
    o.connect(g); g.connect(dest || this.master);
    if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w).connect(this.verbIn); }
    o.start(t); o.stop(t + dur + 0.05);
  }
  _burst(dur, freq, q, vol, type = 'bandpass', slide, dest = null, delay = 0) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime + delay, s = this._src(this.noiseBuf, false), f = c.createBiquadFilter(), g = c.createGain();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (slide) f.frequency.exponentialRampToValueAtTime(slide, t + dur);
    this._env(g, t, 0.01, vol, dur);
    s.connect(f).connect(g).connect(dest || this.master); s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
  }

  ui() { this._tone(880, 'sine', 0.08, 0.05, 1200, 0.1); }
  hover() { this._tone(1400, 'sine', 0.04, 0.015, null, 0); }
  eat(n = 0) { const f = 520 * Math.pow(2, (n % 7) / 12 * 2); this._tone(f, 'sine', 0.18, 0.12, f * 1.5); this._tone(f * 2, 'triangle', 0.12, 0.03, null, 0.4); }
  bubble(v = 0.06) { const f = 300 + Math.random() * 500; this._tone(f, 'sine', 0.09, v, f * 2.6, 0.5); }
  dash() { this._burst(0.45, 700, 0.8, 0.35, 'bandpass', 2600); this._tone(140, 'sine', 0.3, 0.12, 70, 0.2); }
  hurt() { this._tone(110, 'sine', 0.5, 0.4, 45, 0.3); this._burst(0.3, 400, 1, 0.3, 'lowpass', 120); }
  chime(base = 660) { [0, 4, 7, 12].forEach((s, i) => this._tone(base * Math.pow(2, s / 12), 'sine', 1.6, 0.06, null, 0.8, i * 0.09)); }
  alert() { this._tone(73, 'sawtooth', 1.2, 0.09, 98, 0.6); this._tone(110, 'sine', 1.2, 0.1, 147, 0.6); }
  whoosh() { this._burst(1.4, 300, 0.6, 0.25, 'bandpass', 3000); }
  swell() { this._burst(3, 200, 0.5, 0.25, 'lowpass', 4000); this._tone(55, 'sine', 3, 0.15, 110, 0.9); }
  splash() { this._burst(0.8, 1800, 0.5, 0.35, 'highpass', 500); this._burst(0.5, 600, 0.7, 0.3, 'bandpass', 200); }
  insect() { const f = 3200 + Math.random() * 1500; for (let i = 0; i < 6; i++) this._tone(f, 'square', 0.03, 0.006, null, 0.2, i * 0.06); }
  bird() { const f = 1600 + Math.random() * 1600, n = 1 + (Math.random() * 3 | 0); for (let i = 0; i < n; i++) this._tone(f, 'sine', 0.12, 0.02, f * (0.7 + Math.random() * 0.8), 0.6, i * 0.16); }
  step() { this._burst(0.08, 900 + Math.random() * 400, 1.2, 0.08, 'bandpass'); }
  grab() { this._burst(0.12, 500, 1.5, 0.25, 'bandpass'); this._tone(220, 'triangle', 0.1, 0.06, 160, 0.1); }
  ping() { this._tone(2200, 'sine', 0.9, 0.08, 1800, 0.9); }
  crack() { this._burst(0.09, 2400, 2, 0.5, 'bandpass', 900); this._burst(0.25, 500, 0.8, 0.3, 'lowpass', 150); this._tone(180, 'triangle', 0.12, 0.12, 90, 0.2); }
  thud() { this._tone(90, 'sine', 0.3, 0.3, 45, 0.15); this._burst(0.15, 300, 1, 0.25, 'lowpass', 90); }
  thunder() { this._burst(3.2, 220, 0.4, 0.55, 'lowpass', 50); this._tone(42, 'sine', 2.4, 0.2, 30, 0.9); }
  creak() { const f = 160 + Math.random() * 90; this._tone(f, 'sawtooth', 0.35, 0.015, f * 0.8, 0.4); }
  squeak() { const f = 1800 + Math.random() * 600; this._tone(f, 'sine', 0.08, 0.05, f * 1.4, 0.2); this._tone(f * 1.2, 'sine', 0.1, 0.04, f * 0.9, 0.2, 0.09); }
  hoot() { [0, 0.18, 0.34].forEach((d, i) => this._tone(420 + i * 90, 'sine', 0.16, 0.06, 560 + i * 120, 0.5, d)); }
  // dolphin sounds: a train of sonar clicks, a whistle, a breath at the surface
  clicks(n = 9) { for (let i = 0; i < n; i++) this._tone(2600 + Math.random() * 900, 'square', 0.012, 0.035, null, 0.6, i * (0.045 - i * 0.0025)); }
  whistle(f = 1400, far = false) { const v = far ? 0.018 : 0.05; this._tone(f, 'sine', 0.42, v, f * 1.9, 0.8); this._tone(f * 1.9, 'sine', 0.3, v * 0.7, f * 1.2, 0.8, 0.42); }
  blow() { this._burst(0.5, 900, 0.5, 0.4, 'bandpass', 300); this._burst(0.7, 260, 0.7, 0.25, 'lowpass', 120); }
  // machine sounds for the foundry
  servo() { const f = 200 + Math.random() * 60; this._tone(f, 'sawtooth', 0.18, 0.018, f * 1.6, 0.1); }
  hiss(v = 0.22) { this._burst(0.5, 5200, 0.6, v, 'highpass', 2400); }
  clank(v = 1) { [340, 517, 731, 1120].forEach((f, i) => this._tone(f * (0.97 + Math.random() * 0.06), 'triangle', 0.5 - i * 0.08, 0.09 * v, null, 0.45)); this._burst(0.08, 1800, 1, 0.3 * v, 'bandpass', 600); }
  powerUp() { this._tone(70, 'sawtooth', 0.9, 0.05, 260, 0.3); this._tone(140, 'sine', 0.9, 0.08, 520, 0.4); }
  scan() { this._tone(1500, 'sine', 0.55, 0.07, 420, 0.6); this._tone(3000, 'sine', 0.12, 0.03, null, 0.6, 0.02); }
  drain() { this._burst(4, 260, 0.5, 0.35, 'lowpass', 90); this._burst(3, 900, 0.4, 0.12, 'bandpass', 400); }
  cheer() { for (let i = 0; i < 7; i++) setTimeout(() => this._burst(1.6 + Math.random(), 700 + Math.random() * 900, 0.5, 0.06, 'bandpass', 500), i * 120); [0, 500, 1100].forEach(d => setTimeout(() => this.whistle(1500 + Math.random() * 600), d)); }
  voice(f = 300) { for (let i = 0; i < 3; i++) { const g = f * (0.9 + Math.random() * 0.3); this._tone(g, 'triangle', 0.14, 0.025, g * (0.8 + Math.random() * 0.4), 0.4, i * 0.15); } }
  // a tree frog's call: a short burst of pulses, each one a falling buzz
  croak(f = 200, delay = 0, v = 0.05, pulses = 4) {
    for (let i = 0; i < pulses; i++) {
      this._tone(f * (1 + i * 0.015), 'sawtooth', 0.045, v, f * 0.72, 0.35, delay + i * 0.055);
      this._tone(f * 2.01, 'square', 0.03, v * 0.25, f * 1.5, 0.35, delay + i * 0.055);
    }
  }
  fireLevel(v) { const f = this._fire; if (!f || !this.ctx) return; v = Math.max(0, Math.min(1, v)); if (Math.abs(v - f.v) < 0.02) return; f.v = v; const t = this.ctx.currentTime; f.roar.setTargetAtTime(v * 0.9, t, 0.4); f.crack.setTargetAtTime(v * 0.06, t, 0.4); }
  cicada() { if (Math.random() < 0.55) return; const f = 4200 + Math.random() * 1500; for (let i = 0; i < 18; i++) this._tone(f, 'square', 0.025, 0.004, f * 0.97, 0.3, i * 0.035); }
  dig() { this._burst(0.12, 700 + Math.random() * 500, 0.9, 0.16, 'bandpass', 300); this._burst(0.05, 2600, 1.5, 0.05, 'highpass'); }
  sniff() { [0, 130, 260].forEach(d => setTimeout(() => this._burst(0.09, 3200, 0.8, 0.07, 'bandpass', 2000 + Math.random() * 600), d)); }
  // a giant otter's call: a hoarse rising scream with a snort on the end
  otterCall(v = 1, pitch = 1) {
    if (!this.ctx) return;
    const f = 620 * pitch;
    this._tone(f, 'sawtooth', 0.32, 0.05 * v, f * 1.45, 0.25);
    this._tone(f * 1.5, 'square', 0.28, 0.018 * v, f * 2.1, 0.25);
    this._burst(0.3, 1600 * pitch, 1.4, 0.12 * v, 'bandpass', 2400 * pitch);
    this._burst(0.12, 700, 1, 0.1 * v, 'bandpass', 300, null, 0.34);
  }
  // a howler monkey's roar: a low hollow wind that rolls on for seconds
  howl(v = 1) {
    if (!this.ctx) return;
    for (let i = 0; i < 5; i++) {
      const d = i * 0.42 + Math.random() * 0.1, f = 150 + Math.random() * 30;
      this._tone(f, 'sawtooth', 0.5, 0.03 * v, f * 0.8, 0.6, d);
      this._burst(0.5, 420 + Math.random() * 80, 2.2, 0.08 * v, 'bandpass', 300, null, d);
    }
  }
  // bush dogs keep in touch in tall grass with thin rising squeaks
  dogWhistle(pan = 0, v = 1, f = 2300) {
    if (!this.ctx) return;
    const d = this._pan(pan);
    this._tone(f, 'sine', 0.16, 0.05 * v, f * 1.35, 0.5, 0, d);
    this._tone(f * 1.02, 'sine', 0.14, 0.04 * v, f * 1.5, 0.5, 0.2, d);
  }
  yip(pan = 0, v = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan), f = 900 + Math.random() * 300;
    this._tone(f, 'sawtooth', 0.08, 0.025 * v, f * 0.6, 0.3, 0, d);
    this._burst(0.07, 1500, 1.2, 0.06 * v, 'bandpass', 900, d);
  }
  // macaws: a harsh rolling squawk, pitched per bird
  squawk(pan = 0, v = 1, pitch = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan), f = (620 + Math.random() * 120) * pitch;
    this._tone(f, 'sawtooth', 0.32, 0.03 * v, f * 0.72, 0.4, 0, d);
    this._tone(f * 1.51, 'square', 0.28, 0.008 * v, f * 1.1, 0.4, 0.02, d);
    this._burst(0.3, 1700 * pitch, 2.4, 0.09 * v, 'bandpass', 1100 * pitch, d);
  }
  // sky alarm: three sharp rising shrieks, everyone drops into cover
  alarmSky(pan = 0, v = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan);
    [0, 0.17, 0.34].forEach(t => { this._tone(1500, 'sawtooth', 0.13, 0.03 * v, 2300, 0.3, t, d); this._burst(0.12, 3200, 3, 0.1 * v, 'bandpass', 4200, d, t); });
  }
  // ground alarm: a low grating rattle, everyone goes up
  alarmGround(pan = 0, v = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan);
    for (let i = 0; i < 7; i++) { this._tone(340, 'sawtooth', 0.07, 0.03 * v, 290, 0.2, i * 0.075, d); this._burst(0.06, 900, 1.5, 0.08 * v, 'bandpass', 700, d, i * 0.075); }
  }
  // small parakeets passing over: quick thin chatter
  chatter(pan = 0, v = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan);
    for (let i = 0; i < 6; i++) { const f = 2400 + Math.random() * 900; this._tone(f, 'triangle', 0.06, 0.012 * v, f * 1.3, 0.3, i * 0.09 + Math.random() * 0.04, d); }
  }
  // peccaries clacking their teeth
  clack() { if (!this.ctx) return; for (let i = 0; i < 4 + (Math.random() * 4 | 0); i++) this._burst(0.025, 2600 + Math.random() * 900, 2, 0.11, 'bandpass', null, null, i * (0.06 + Math.random() * 0.03)); }
  growl(v = 0.12) { this._tone(70, 'sawtooth', 0.9, v * 0.4, 58, 0.3); this._burst(0.8, 180, 1.2, v, 'bandpass', 120); }
  roll() { this._tone(120, 'sine', 0.25, 0.12, 80, 0.2); this._burst(0.2, 400, 1, 0.12, 'lowpass', 160); }
  gull() { const f = 900 + Math.random() * 500; for (let i = 0; i < 2 + (Math.random() * 3 | 0); i++) this._tone(f, 'triangle', 0.22, 0.018, f * 1.45, 0.5, i * 0.26); }
  surfUnder(k) { const s = this._surf; if (!s || !this.ctx) return; k = k > 0.5 ? 1 : 0; if (this._surfUnder === k) return; this._surfUnder = k; const t = this.ctx.currentTime; s.rum.frequency.setTargetAtTime(k ? 120 : 260, t, 0.2); s.wash.frequency.setTargetAtTime(k ? 300 : 1100, t, 0.2); }
  // the night wood: wingbeats, something small moving under the snow, crows, owlets begging
  flap(v = 1) { this._burst(0.2, 420, 0.8, 0.16 * v, 'lowpass', 120); this._burst(0.12, 2200, 0.6, 0.025 * v, 'highpass'); }
  rustle(pan = 0, v = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan);
    for (let i = 0; i < 3; i++) this._burst(0.06 + Math.random() * 0.04, 3600 + Math.random() * 1800, 1.4, 0.05 * v, 'bandpass', 2200, d, i * (0.07 + Math.random() * 0.05));
    this._tone(5200 + Math.random() * 900, 'sine', 0.05, 0.006 * v, null, 0.1, 0.12, d);
  }
  caw(pan = 0, v = 1) {
    if (!this.ctx) return;
    const d = this._pan(pan), n = 2 + (Math.random() * 2 | 0), f = 520 + Math.random() * 120;
    for (let i = 0; i < n; i++) { this._tone(f, 'sawtooth', 0.2, 0.03 * v, f * 0.72, 0.4, i * 0.27, d); this._burst(0.18, 1100, 1.5, 0.06 * v, 'bandpass', 700, d, i * 0.27); }
  }
  owlet(pan = 0, v = 1) { if (!this.ctx) return; const d = this._pan(pan); this._burst(0.55, 5400, 3, 0.05 * v, 'bandpass', 4300, d); this._burst(0.4, 5800, 4, 0.03 * v, 'bandpass', 5000, d, 0.7); }
  plunge() { this._burst(0.4, 1900, 0.5, 0.32, 'highpass', 500); this._burst(0.25, 500, 0.8, 0.25, 'lowpass', 120); this._tone(95, 'sine', 0.25, 0.2, 50, 0.2); }
  bigHoot(pan = 0, v = 1) { if (!this.ctx) return; const d = this._pan(pan); [0, 0.32, 0.62, 0.8].forEach((dl, i) => this._tone(150 - i * 6, 'sine', i === 0 ? 0.45 : 0.22, 0.09 * v, 132 - i * 5, 0.8, dl, d)); }
  windLevel(k) { const w = this._wind; if (!w || !this.ctx) return; k = Math.max(0, Math.min(1.5, k)); if (Math.abs(k - w.k) < 0.03) return; w.k = k; const t = this.ctx.currentTime; w.g.gain.setTargetAtTime(0.12 + k * 0.42, t, 0.5); w.f.frequency.setTargetAtTime(380 + k * 420, t, 0.6); }
  cricket() { const f = 4300 + Math.random() * 300; for (let i = 0; i < 3; i++) this._tone(f, 'sine', 0.06, 0.012, f * 0.98, 0.3, i * 0.11); }
  snap(near = 1) { this._burst(0.06, 3800, 1.4, 0.55 * near, 'bandpass', 1400); this._tone(1250, 'triangle', 0.35, 0.05 * near, 1180, 0.5); this._tone(95, 'sine', 0.2, 0.25 * near, 50, 0.2); }
  screech(pan = 0, v = 1) { if (!this.ctx) return; const d = this._pan(pan); this._burst(1.1, 2600, 1.6, 0.16 * v, 'bandpass', 1500, d); this._burst(0.9, 5200, 2.5, 0.06 * v, 'bandpass', 3600, d, 0.05); }
  scurry(v = 1) { for (let i = 0; i < 4; i++) this._burst(0.03, 2600 + Math.random() * 1400, 1.5, 0.045 * v, 'bandpass', null, null, i * 0.035); }
  nibble() { for (let i = 0; i < 5; i++) this._burst(0.025, 3400 + Math.random() * 900, 2, 0.08, 'bandpass', null, null, i * 0.07); }
  sick() { this._tone(180, 'sine', 1.4, 0.12, 120, 0.6); this._tone(186, 'sine', 1.4, 0.08, 117, 0.6); }
  drip(v = 1) { const f = 900 + Math.random() * 700; this._tone(f, 'sine', 0.09, 0.05 * v, f * 1.9, 0.7); }
  beep(f = 880) { this._tone(f, 'square', 0.07, 0.03, null, 0.1); }
}

export const audio = new Audio();
