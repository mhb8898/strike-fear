// All sound is synthesized live with WebAudio: no samples.
// Voices are built from "syllables": a buzzy glottal source (saw + square + breath)
// pushed through three formant filters that glide between vowels, with vibrato,
// jitter and distortion. Every character sound (laughs, sobs, prayers, arias,
// "no-no-no", humming) is a different syllable pattern on that one engine.

const VOWELS = {
  a: [900, 1350, 2850], e: [620, 2100, 2900], i: [320, 2400, 3100], o: [520, 880, 2600],
  u: [380, 800, 2400], ae: [760, 1750, 2650], m: [260, 1100, 2400], n: [260, 1700, 2600],
};
const Q = [7, 9, 11], FG = [1.0, 0.65, 0.35];
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class Sfx {
  constructor() { this.ctx = null; this.voices = 0; this.maxVoices = 9; this.muted = false; this.nextBeat = 0; }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain(); this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 8; comp.attack.value = 0.004; comp.release.value = 0.25;
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 1024;
    this.master.connect(comp).connect(this.analyser).connect(ctx.destination);
    this.dry = ctx.createGain(); this.dry.connect(this.master);
    this.verb = ctx.createConvolver(); this.verb.buffer = this._impulse(3.2, 2.0);
    this.wet = ctx.createGain(); this.wet.gain.value = 0.5;
    this.verb.connect(this.wet).connect(this.master);
    this.noiseBuf = this._noise(2);
    this.brownBuf = this._brown(3);
    this._drone(); this._roller();
    this._whisperLoop();
  }

  setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05); }
  level() {
    if (!this.analyser) return 0;
    const a = new Float32Array(this.analyser.fftSize); this.analyser.getFloatTimeDomainData(a);
    let s = 0; for (const v of a) s += v * v; return Math.sqrt(s / a.length);
  }

  // ------------------------------------------------------------ helpers
  _noise(sec) { const b = this.ctx.createBuffer(1, this.ctx.sampleRate * sec, this.ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
  _brown(sec) { const b = this.ctx.createBuffer(1, this.ctx.sampleRate * sec, this.ctx.sampleRate), d = b.getChannelData(0); let l = 0; for (let i = 0; i < d.length; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } return b; }
  _impulse(sec, decay) {
    const sr = this.ctx.sampleRate, n = sr * sec, b = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
    return b;
  }
  _out(pan = 0, wet = 0.6) {
    const g = this.ctx.createGain(), p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p); p.connect(this.dry);
    const s = this.ctx.createGain(); s.gain.value = wet; p.connect(s).connect(this.verb);
    return g;
  }
  _shaper(amount) {
    const ws = this.ctx.createWaveShaper(), n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i * 2) / n - 1; c[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x)); }
    ws.curve = c; return ws;
  }
  _noiseSrc(rate = 1) { const n = this.ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true; n.playbackRate.value = rate; return n; }

  // ------------------------------------------------------------ syllable voice engine
  /**
   * sylls: [{t, d, f0, f1, v, a, on, vib}] (seconds, Hz, vowel key, amp 0..1, onset 'h'|'m'|'n'|'p')
   * opts: {pan, vol, rasp, breath, wet, delay, voiceless, vibRate}
   */
  utter(sylls, opts = {}) {
    if (!this.ctx || this.voices >= this.maxVoices) return null;
    const ctx = this.ctx, t0 = ctx.currentTime + (opts.delay || 0.01);
    const vol = opts.vol ?? 0.45;
    this.voices++;
    const out = this._out(opts.pan || 0, opts.wet ?? 0.7);
    const env = ctx.createGain(); env.gain.value = 0; env.connect(out);
    const src = ctx.createGain();
    const o1 = ctx.createOscillator(); o1.type = "sawtooth";
    const o2 = ctx.createOscillator(); o2.type = "square"; o2.detune.value = 8;
    const g1 = ctx.createGain(), g2 = ctx.createGain();
    g1.gain.value = opts.voiceless ? 0 : 0.6; g2.gain.value = opts.voiceless ? 0 : 0.22;
    o1.connect(g1).connect(src); o2.connect(g2).connect(src);
    const br = this._noiseSrc(rand(0.8, 1.2));
    const bg = ctx.createGain(); bg.gain.value = opts.voiceless ? 1.2 : (opts.breath ?? 0.22);
    br.connect(bg).connect(src);
    const vib = ctx.createOscillator(); vib.frequency.value = opts.vibRate || rand(5.2, 7.5);
    const vg = ctx.createGain(); vg.gain.value = 0; vib.connect(vg);
    const jit = ctx.createOscillator(); jit.type = "triangle"; jit.frequency.value = rand(11, 20);
    const jg = ctx.createGain(); jit.connect(jg);
    for (const o of [o1, o2]) { vg.connect(o.frequency); jg.connect(o.frequency); }
    const rasp = this._shaper(opts.rasp ?? 4);
    src.connect(rasp);
    const sum = ctx.createGain();
    const bps = [0, 1, 2].map((k) => {
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = Q[k];
      const fg = ctx.createGain(); fg.gain.value = FG[k] * 2.2;
      rasp.connect(bp).connect(fg).connect(sum);
      return bp;
    });
    const hs = ctx.createBiquadFilter(); hs.type = "highshelf"; hs.frequency.value = 3500; hs.gain.value = 3;
    sum.connect(hs).connect(env);

    let end = 0;
    const first = sylls[0];
    for (const o of [o1, o2]) o.frequency.setValueAtTime(first.f0, t0);
    for (const s of sylls) {
      const T = t0 + s.t, d = s.d, f1 = s.f1 ?? s.f0;
      for (const o of [o1, o2]) {
        o.frequency.setValueAtTime(s.f0, T);
        o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), T + d);
      }
      jg.gain.setValueAtTime(s.f0 * 0.018, T);
      vg.gain.setValueAtTime(s.f0 * (s.vib ?? 0.012), T);
      const F = typeof s.v === "string" ? VOWELS[s.v] : s.v;
      const lift = Math.min(1.3, Math.max(1, s.f0 / 650));
      const startF = s.on === "m" ? VOWELS.m : s.on === "n" ? VOWELS.n : F;
      bps.forEach((bp, k) => {
        bp.frequency.setValueAtTime(startF[k] * lift, T);
        bp.frequency.setTargetAtTime(F[k] * lift, T + 0.03, 0.025);
        if (s.v2) bp.frequency.setTargetAtTime(VOWELS[s.v2][k] * lift, T + d * 0.55, 0.06);
      });
      const a = (s.a ?? 1) * vol;
      const att = s.on === "p" ? 0.004 : 0.02;
      env.gain.setTargetAtTime(s.on === "m" || s.on === "n" ? a * 0.4 : a, T, att);
      if (s.on === "m" || s.on === "n") env.gain.setTargetAtTime(a, T + 0.05, 0.02);
      env.gain.setTargetAtTime(0, T + d - 0.02, s.legato ? 0.08 : 0.025);
      if (s.on === "h" || s.on === "p") {
        bg.gain.setValueAtTime(opts.voiceless ? 1.2 : 1.1, T - 0.04);
        bg.gain.setTargetAtTime(opts.voiceless ? 1.2 : (opts.breath ?? 0.22), T + 0.02, 0.03);
      }
      end = Math.max(end, s.t + d);
    }
    const nodes = [o1, o2, br, vib, jit];
    nodes.forEach((n) => n.start(t0));
    nodes.forEach((n) => n.stop(t0 + end + 0.5));
    let done = false;
    o1.onended = () => { if (!done) { done = true; this.voices--; } };
    return {
      cut: () => {
        const now = ctx.currentTime;
        if (now < t0) return;
        for (const o of [o1, o2]) { o.frequency.cancelScheduledValues(now); o.frequency.setValueAtTime(o.frequency.value, now); o.frequency.exponentialRampToValueAtTime(60, now + 0.18); }
        env.gain.cancelScheduledValues(now); env.gain.setValueAtTime(env.gain.value, now); env.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
        nodes.forEach((n) => { try { n.stop(now + 0.3); } catch (e) {} });
      },
    };
  }

  // ------------------------------------------------------------ character vocabulary
  // p = the person's base pitch (Hz), pan = stereo position
  scream(p, pan, opts = {}) {
    const dur = opts.dur || rand(1.6, 2.6);
    const v = opts.vowel || pick(["a", "ae", "e"]);
    const shape = opts.shape || pick(["rise", "wail", "warble"]);
    const s = [{ t: 0, d: 0.22, f0: p * 0.6, f1: p * 1.3, v, a: 0.9 }];
    if (shape === "wail") s.push({ t: 0.22, d: dur, f0: p * 1.3, f1: p * 0.55, v, v2: "o", vib: 0.04, legato: true });
    else if (shape === "warble") for (let i = 0; i < 5; i++) s.push({ t: 0.22 + i * dur / 5, d: dur / 5 + 0.02, f0: p * (i % 2 ? 1.1 : 1.35), f1: p * (i % 2 ? 1.3 : 1.05), v, vib: 0.05, legato: true });
    else s.push({ t: 0.22, d: dur, f0: p * 1.3, f1: p * rand(1.0, 1.5), v, vib: 0.035, legato: true });
    return this.utter(s, { pan, vol: opts.vol ?? 0.5, rasp: opts.rasp ?? 6, delay: opts.delay });
  }
  shriek(p, pan) { return this.utter([{ t: 0, d: 0.5, f0: p * 1.9, f1: p * 2.3, v: "i", vib: 0.05 }], { pan, vol: 0.45, rasp: 4 }); }
  whimper(p, pan) { return this.utter([{ t: 0, d: 0.35, f0: p * 0.8, f1: p * 0.65, v: "u", on: "m" }, { t: 0.45, d: 0.4, f0: p * 0.75, f1: p * 0.6, v: "o" }], { pan, vol: 0.18, rasp: 2 }); }
  laugh(p, pan, hysterical = false) {
    const n = hysterical ? 12 : 6, s = [];
    for (let i = 0; i < n; i++) {
      const r = hysterical ? 1.3 + Math.sin(i * 0.9) * 0.3 : 1.05 - i * 0.04;
      s.push({ t: i * (hysterical ? 0.12 : 0.17), d: hysterical ? 0.09 : 0.11, f0: p * r, f1: p * r * 0.85, v: i % 4 === 3 && hysterical ? "i" : "a", on: "h", a: 0.8 });
    }
    if (hysterical) s.push({ t: n * 0.12, d: 0.7, f0: p * 1.6, f1: p * 0.7, v: "i", v2: "a", on: "h", vib: 0.06 });
    return this.utter(s, { pan, vol: hysterical ? 0.42 : 0.25, rasp: 3, breath: 0.35 });
  }
  sob(p, pan, wail = false) {
    const s = [{ t: 0, d: 0.3, f0: p * 0.9, f1: p * 1.1, v: "i", on: "h", a: 0.25 }];
    let t = 0.4;
    for (let i = 0; i < 3; i++) { s.push({ t, d: 0.16, f0: p * (1 - i * 0.08), f1: p * 0.75, v: "u", v2: "a", on: "h", a: 0.7 }); t += 0.22 + Math.random() * 0.08; }
    if (wail) s.push({ t, d: 1.6, f0: p * 1.2, f1: p * 0.6, v: "a", v2: "o", vib: 0.06, legato: true });
    return this.utter(s, { pan, vol: wail ? 0.45 : 0.28, rasp: 3, breath: 0.4 });
  }
  chant(p, pan, frantic = false) {
    // "plea-se, plea-se, not me, plea-se"
    const vs = ["i", "i", "o", "i", "i", "e", "i"], s = [];
    const step = frantic ? 0.2 : 0.32;
    vs.forEach((v, i) => s.push({ t: i * step, d: step * 0.8, f0: p * (frantic ? 0.75 + i * 0.05 : 0.55), f1: p * (frantic ? 0.8 + i * 0.05 : 0.53), v, on: i % 3 === 2 ? "n" : "p", a: 0.8 }));
    return this.utter(s, { pan, vol: frantic ? 0.38 : 0.22, rasp: 2 });
  }
  yell(p, pan) {
    // "HAAA! C'MON!" in a low, gravelly voice
    const q = p * 0.45;
    return this.utter([
      { t: 0, d: 0.45, f0: q, f1: q * 1.2, v: "a", on: "h" },
      { t: 0.6, d: 0.18, f0: q * 1.1, v: "a", on: "p" },
      { t: 0.8, d: 0.45, f0: q * 1.25, f1: q, v: "o", on: "m" },
    ], { pan, vol: 0.5, rasp: 14 });
  }
  opera(p, pan) {
    const base = p > 500 ? 880 : 440;
    const notes = [0, 4, 7, 12, 16, 12];
    const s = notes.map((n, i) => ({ t: i * 0.32, d: i === notes.length - 1 ? 2.2 : 0.34, f0: base * Math.pow(2, n / 12) * 0.5, v: "a", vib: i === notes.length - 1 ? 0.045 : 0.02, legato: true }));
    return this.utter(s, { pan, vol: 0.4, rasp: 0.6, breath: 0.08, vibRate: 5.5 });
  }
  mama(p, pan, loud = false) {
    const q = p * 1.15;
    return this.utter([
      { t: 0, d: 0.2, f0: q, v: "a", on: "m" }, { t: 0.24, d: loud ? 0.7 : 0.35, f0: q * 1.15, f1: q * (loud ? 1.4 : 0.9), v: "a", on: "m", vib: 0.05 },
    ], { pan, vol: loud ? 0.5 : 0.25, rasp: loud ? 5 : 2 });
  }
  nonono(p, pan, fast = false) {
    const n = fast ? 10 : 5, s = [];
    for (let i = 0; i < n; i++) s.push({ t: i * (fast ? 0.12 : 0.2), d: fast ? 0.1 : 0.15, f0: p * (0.8 + i * (fast ? 0.06 : 0.03)), v: "o", on: "n" });
    return this.utter(s, { pan, vol: fast ? 0.4 : 0.22, rasp: 3 });
  }
  om(p, pan, loud = false) {
    const q = p * 0.33;
    return this.utter([{ t: 0, d: loud ? 3 : 2.2, f0: q, f1: q * 0.98, v: "o", v2: "m", vib: 0.006, legato: true }], { pan, vol: loud ? 0.4 : 0.22, rasp: 1, breath: 0.1, wet: 1 });
  }
  swoon(p, pan) { return this.utter([{ t: 0, d: 1.3, f0: p * 1.1, f1: p * 0.35, v: "o", on: "h", vib: 0.03, legato: true }], { pan, vol: 0.32, rasp: 2, breath: 0.4 }); }
  gasp(p, pan) { return this.utter([{ t: 0, d: 0.25, f0: p, f1: p * 1.3, v: "a", on: "h", a: 0.5 }], { pan, vol: 0.25, breath: 0.9 }); }
  yelp(p, pan) {
    return Math.random() < 0.5
      ? this.utter([{ t: 0, d: 0.28, f0: p * 1.5, f1: p * 0.8, v: "ae" }], { pan, vol: 0.45, rasp: 6 })
      : this.utter([{ t: 0, d: 0.2, f0: p * 0.45, f1: p * 0.3, v: "u", on: "h" }], { pan, vol: 0.5, rasp: 8 });
  }
  gurgle(p, pan) {
    const s = []; for (let i = 0; i < 8; i++) s.push({ t: i * 0.07, d: 0.06, f0: p * 0.25 * rand(0.8, 1.2), v: pick(["o", "u", "a"]), a: rand(0.4, 1) });
    return this.utter(s, { pan, vol: 0.35, rasp: 18, breath: 0.6 });
  }
  whistle(p, pan, breakdown = false) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.01, out = this._out(pan, 0.8);
    const o = ctx.createOscillator(); o.type = "sine";
    const g = ctx.createGain(); g.gain.value = 0;
    const tune = [0, 2, 4, 0, 4, 5, 7, 7]; const base = 1100 + (p % 300);
    tune.forEach((n, i) => {
      const f = base * Math.pow(2, (n + (breakdown ? i * 0.6 : 0)) / 12) * (1 + (Math.random() - 0.5) * 0.03);
      o.frequency.setTargetAtTime(f, t + i * 0.22, 0.02);
      g.gain.setTargetAtTime(0.09, t + i * 0.22, 0.01); g.gain.setTargetAtTime(0.02, t + i * 0.22 + 0.17, 0.02);
    });
    g.gain.setTargetAtTime(0, t + tune.length * 0.22, 0.05);
    const w = ctx.createOscillator(); w.frequency.value = 6; const wg = ctx.createGain(); wg.gain.value = 25; w.connect(wg).connect(o.frequency);
    o.connect(g).connect(out); o.start(t); w.start(t); o.stop(t + tune.length * 0.22 + 0.4); w.stop(t + tune.length * 0.22 + 0.4);
    if (breakdown) setTimeout(() => this.shriek(p, pan), tune.length * 220);
  }
  chatter(pan) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime, out = this._out(pan, 0.3);
    for (let i = 0; i < 22; i++) {
      const t = t0 + i * 0.055 + Math.random() * 0.01;
      const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 3200 + Math.random() * 1500; bp.Q.value = 3;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.015);
      n.connect(bp).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.02);
    }
  }

  // ------------------------------------------------------------ gore
  crack(intensity = 1, pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime, out = this._out(pan, 0.4);
    const n = 3 + Math.floor(intensity * 5);
    for (let i = 0; i < n; i++) {
      const t = t0 + Math.random() * 0.09;
      const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1500 + Math.random() * 2500;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.6 * intensity, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.012 + Math.random() * 0.02);
      s.connect(hp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.05);
    }
    const o = ctx.createOscillator(); o.type = "triangle";
    o.frequency.setValueAtTime(260, t0); o.frequency.exponentialRampToValueAtTime(55, t0 + 0.07);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.7 * intensity, t0); og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
    o.connect(og).connect(out); o.start(t0); o.stop(t0 + 0.12);
  }
  splat(intensity = 1, pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = this._out(pan, 0.5);
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 8;
    lp.frequency.setValueAtTime(2400, t); lp.frequency.exponentialRampToValueAtTime(180, t + 0.18);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.7 * intensity, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    s.connect(lp).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + 0.3);
    for (let i = 0; i < 4; i++) { // drips
      const tt = t + 0.25 + i * rand(0.12, 0.3);
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(rand(900, 1500), tt); o.frequency.exponentialRampToValueAtTime(rand(250, 400), tt + 0.06);
      const og = ctx.createGain(); og.gain.setValueAtTime(0.08 * intensity, tt); og.gain.exponentialRampToValueAtTime(0.001, tt + 0.08);
      o.connect(og).connect(out); o.start(tt); o.stop(tt + 0.1);
    }
  }
  sizzle(pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = this._out(pan, 0.3);
    const s = this._noiseSrc(1.5); const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 4000;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    s.connect(hp).connect(g).connect(out); s.start(t); s.stop(t + 1.3);
  }

  // ------------------------------------------------------------ crowd of spectator pins
  applause(sec = 2.5) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    for (let i = 0; i < 90; i++) {
      const t = t0 + Math.pow(Math.random(), 1.6) * sec;
      const out = this._out(rand(-1, 1), 0.7);
      const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = rand(500, 1400);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.09, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.06);
    }
  }
  groan() {
    for (let i = 0; i < 5; i++) {
      const p = rand(85, 140);
      this.utter([{ t: 0, d: 1.8, f0: p, f1: p * 0.8, v: "o", v2: "u", vib: 0.01, legato: true }], { pan: rand(-0.9, 0.9), vol: 0.12, rasp: 2, delay: i * 0.08, wet: 1 });
    }
  }
  _whisperLoop() {
    const go = () => {
      if (!this.ctx) return;
      if (this.whispers && !this.muted && this.voices < 4) {
        const s = []; let t = 0;
        for (let i = 0; i < 6 + Math.random() * 6; i++) { const d = rand(0.08, 0.2); s.push({ t, d, f0: 200, v: pick(Object.keys(VOWELS)), on: Math.random() < 0.4 ? "h" : null, a: rand(0.5, 1) }); t += d + rand(0.02, 0.1); }
        this.utter(s, { pan: pick([-1, 1]) * rand(0.6, 1), vol: 0.07, voiceless: true, wet: 1.2 });
      }
      setTimeout(go, rand(3500, 9000));
    };
    setTimeout(go, 4000);
  }

  // ------------------------------------------------------------ ambience and machinery
  _drone() {
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.value = 0; g.gain.setTargetAtTime(0.1, t, 3);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 180; lp.Q.value = 4;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 90; lfo.connect(lg).connect(lp.frequency); lfo.start();
    for (const f of [41.2, 41.7, 61.8, 87.3]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.connect(lp); o.start(); }
    const n = this._noiseSrc(); const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 500; bp.Q.value = 0.7;
    const ng = ctx.createGain(); ng.gain.value = 0.025; n.connect(bp).connect(ng).connect(g); n.start();
    lp.connect(g); g.connect(this.dry);
    const s = ctx.createGain(); s.gain.value = 0.5; g.connect(s).connect(this.verb);
  }
  _roller() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.brownBuf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260;
    const g = ctx.createGain(); g.gain.value = 0; src.connect(lp).connect(g).connect(this.dry); src.start();
    this.rollGain = g; this.rollLp = lp;
    // per-ball flavour layers
    const hiss = this._noiseSrc(); const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 3500;
    this.hissG = ctx.createGain(); this.hissG.gain.value = 0; hiss.connect(hp).connect(this.hissG).connect(this.dry); hiss.start();
    const hum = ctx.createOscillator(); hum.type = "sine"; hum.frequency.value = 38;
    const hlfo = ctx.createOscillator(); hlfo.frequency.value = 0.8; const hlg = ctx.createGain(); hlg.gain.value = 14; hlfo.connect(hlg).connect(hum.frequency); hlfo.start();
    this.humG = ctx.createGain(); this.humG.gain.value = 0; hum.connect(this.humG).connect(this.dry); hum.start();
    const sq = this._noiseSrc(0.5); const sbp = ctx.createBiquadFilter(); sbp.type = "bandpass"; sbp.frequency.value = 420; sbp.Q.value = 3;
    const am = ctx.createOscillator(); am.frequency.value = 11; const amg = ctx.createGain(); amg.gain.value = 0.5;
    this.squishG = ctx.createGain(); this.squishG.gain.value = 0; am.connect(amg).connect(this.squishG.gain); am.start();
    sq.connect(sbp).connect(this.squishG).connect(this.dry); sq.start();
  }
  roll(speed, inGutter, kind) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, v = Math.min(1, speed / 22);
    this.rollGain.gain.setTargetAtTime(v * (inGutter ? 0.9 : 0.6), t, 0.05);
    this.rollLp.frequency.setTargetAtTime(inGutter ? 700 : 160 + v * 220, t, 0.05);
    this.hissG.gain.setTargetAtTime(kind === "lava" ? v * 0.12 : 0, t, 0.1);
    this.humG.gain.setTargetAtTime(kind === "void" ? v * 0.5 : 0, t, 0.1);
    this.squishG.gain.setTargetAtTime(kind === "eye" ? v * 0.35 : 0, t, 0.1);
  }
  heartbeat(intensity) {
    if (!this.ctx || intensity < 0.05) return;
    const t = this.ctx.currentTime; if (t < this.nextBeat) return;
    this.nextBeat = t + 1.15 - 0.8 * intensity;
    const vol = 0.25 + 0.6 * intensity;
    this._thump(t, vol); this._thump(t + 0.16 + 0.05 * (1 - intensity), vol * 0.7);
  }
  _thump(t, vol) {
    const o = this.ctx.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g).connect(this.dry); o.start(t); o.stop(t + 0.25);
  }
  thud(intensity = 1, pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = this._out(pan, 0.5);
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500 + 900 * intensity;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5 * intensity, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    n.connect(lp).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.3);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.2);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.6 * intensity, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.3);
  }
  crash(intensity = 1) { for (let i = 0; i < 4; i++) setTimeout(() => this.thud(intensity * (1 - i * 0.18), (Math.random() - 0.5) * 0.8), i * 45); }
  machine(dur = 1.8) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = this._out(0, 0.8);
    const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = 48;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 400;
    const am = ctx.createOscillator(); am.frequency.value = 9; const amg = ctx.createGain(); amg.gain.value = 0.5;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.2); g.gain.setTargetAtTime(0.0001, t + dur - 0.3, 0.1);
    am.connect(amg).connect(g.gain); o.connect(lp).connect(g).connect(out);
    o.start(t); am.start(t); o.stop(t + dur); am.stop(t + dur);
    this.clank(); setTimeout(() => this.clank(), dur * 700);
    // chain rattle for the hooks
    for (let i = 0; i < 30; i++) {
      const tt = t + 0.3 + Math.random() * (dur - 0.4);
      const c = ctx.createOscillator(); c.type = "square"; c.frequency.value = rand(2000, 4200);
      const cg = ctx.createGain(); cg.gain.setValueAtTime(0.025, tt); cg.gain.exponentialRampToValueAtTime(0.0001, tt + 0.03);
      c.connect(cg).connect(out); c.start(tt); c.stop(tt + 0.04);
    }
  }
  clank(pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = this._out(pan, 1);
    for (const f of [520, 1310, 2470]) {
      const o = ctx.createOscillator(); o.type = "square"; o.frequency.value = f * rand(0.97, 1.03);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.5);
    }
  }
  stinger() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = this._out(0, 1);
    for (const f of [110, 116.5, 155.6, 233, 246.9]) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(g).connect(out); o.start(t); o.stop(t + 2.5);
    }
  }
  buzz(on) {
    if (!this.ctx) return;
    if (!this.buzzG) {
      const o = this.ctx.createOscillator(); o.type = "square"; o.frequency.value = 120;
      const lp = this.ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900;
      this.buzzG = this.ctx.createGain(); this.buzzG.gain.value = 0; o.connect(lp).connect(this.buzzG).connect(this.dry); o.start();
    }
    this.buzzG.gain.setTargetAtTime(on ? 0.025 : 0, this.ctx.currentTime, 0.01);
  }

  // ------------------------------------------------------------ music box (plays while you aim)
  musicBox(on) {
    if (!this.ctx) return;
    if (on && !this.mbTimer) {
      const tune = [12, 15, 19, 24, 22, 19, 15, 17, 19, 15, 12, 10, 12, null, 7, 8, 12, 15, 14, 12, 11, 7, 8, null];
      let i = 0, next = this.ctx.currentTime + 0.1;
      const out = this._out(0, 1.4);
      this.mbOut = out; out.gain.value = 0.0; out.gain.setTargetAtTime(1, this.ctx.currentTime, 0.5);
      const tick = () => {
        while (next < this.ctx.currentTime + 0.3) {
          const n = tune[i % tune.length];
          if (n !== null) {
            const f = 440 * Math.pow(2, (n - 12) / 12) * (1 + Math.sin(i * 0.7) * 0.006); // slightly out of tune, like a worn box
            for (const [mul, a] of [[1, 0.07], [4.07, 0.012], [2.01, 0.02]]) {
              const o = this.ctx.createOscillator(); o.type = "sine"; o.frequency.value = f * mul;
              const g = this.ctx.createGain(); g.gain.setValueAtTime(a, next); g.gain.exponentialRampToValueAtTime(0.0001, next + 1.4);
              o.connect(g).connect(out); o.start(next); o.stop(next + 1.5);
            }
          }
          next += 0.34 * (1 + (i % 8 === 7 ? 0.4 : 0));
          i++;
        }
      };
      tick(); this.mbTimer = setInterval(tick, 100);
    } else if (!on && this.mbTimer) {
      clearInterval(this.mbTimer); this.mbTimer = null;
      if (this.mbOut) this.mbOut.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
    }
  }
}
