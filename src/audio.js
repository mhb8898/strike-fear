// All sound is synthesized live with WebAudio: no samples.
// Screams are a buzzy glottal source (saw + square + breath noise) with vibrato
// and jitter, pushed through vowel formant filters and a little distortion.

const VOWELS = {
  // [freq, Q, gain] for F1..F3
  a: [[900, 7, 1.0], [1350, 9, 0.7], [2850, 11, 0.4]],   // "AAAH"
  e: [[620, 7, 1.0], [2100, 10, 0.6], [2900, 12, 0.35]], // "EEEH"
  o: [[520, 6, 1.0], [880, 8, 0.6], [2600, 12, 0.2]],    // "OHH"
  u: [[380, 6, 1.0], [800, 8, 0.4], [2400, 12, 0.15]],   // "OOH"
};

export class Sfx {
  constructor() {
    this.ctx = null;
    this.voices = 0;
    this.maxVoices = 7;
    this.muted = false;
    this.nextBeat = 0;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 8;
    comp.attack.value = 0.004; comp.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.master.connect(comp).connect(this.analyser).connect(ctx.destination);

    // dry bus + a long dark reverb (the empty alley)
    this.dry = ctx.createGain(); this.dry.connect(this.master);
    this.verb = ctx.createConvolver();
    this.verb.buffer = this._impulse(2.8, 2.2);
    this.wet = ctx.createGain(); this.wet.gain.value = 0.45;
    this.verb.connect(this.wet).connect(this.master);

    this.noiseBuf = this._noise(2);
    this.brownBuf = this._brown(3);
    this._drone();
    this._roller();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  level() {
    if (!this.analyser) return 0;
    const a = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(a);
    let s = 0; for (const v of a) s += v * v;
    return Math.sqrt(s / a.length);
  }

  // ------------------------------------------------------------ helpers
  _noise(sec) {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * sec, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  _brown(sec) {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * sec, this.ctx.sampleRate);
    const d = b.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    return b;
  }
  _impulse(sec, decay) {
    const sr = this.ctx.sampleRate, n = sr * sec;
    const b = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
    }
    return b;
  }
  _out(pan = 0, wet = 0.6) {
    const g = this.ctx.createGain();
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p);
    p.connect(this.dry);
    const s = this.ctx.createGain(); s.gain.value = wet;
    p.connect(s).connect(this.verb);
    return g;
  }
  _shaper(amount) {
    const ws = this.ctx.createWaveShaper(), n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i * 2) / n - 1; c[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x)); }
    ws.curve = c;
    return ws;
  }

  // ------------------------------------------------------------ ambience
  _drone() {
    const ctx = this.ctx, t = ctx.currentTime;
    const g = ctx.createGain(); g.gain.value = 0.0;
    g.gain.setTargetAtTime(0.11, t, 3);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 180; lp.Q.value = 4;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 90; lfo.connect(lg).connect(lp.frequency); lfo.start();
    for (const f of [41.2, 41.7, 61.8, 87.3]) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f;
      o.connect(lp); o.start();
    }
    // wind / air handler hiss
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 500; bp.Q.value = 0.7;
    const ng = ctx.createGain(); ng.gain.value = 0.025;
    n.connect(bp).connect(ng).connect(g); n.start();
    lp.connect(g);
    g.connect(this.dry);
    const s = ctx.createGain(); s.gain.value = 0.5; g.connect(s).connect(this.verb);
    this.droneGain = g;
  }

  _roller() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.brownBuf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(lp).connect(g);
    g.connect(this.dry);
    src.start();
    this.rollGain = g; this.rollLp = lp;
  }

  roll(speed, inGutter) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.min(1, speed / 22);
    this.rollGain.gain.setTargetAtTime(v * (inGutter ? 0.9 : 0.6), t, 0.05);
    this.rollLp.frequency.setTargetAtTime(inGutter ? 700 : 160 + v * 220, t, 0.05);
  }

  // heartbeat: intensity 0..1, call every frame
  heartbeat(intensity) {
    if (!this.ctx || intensity < 0.05) return;
    const t = this.ctx.currentTime;
    if (t < this.nextBeat) return;
    const interval = 1.15 - 0.8 * intensity;
    this.nextBeat = t + interval;
    const vol = 0.25 + 0.6 * intensity;
    this._thump(t, vol);
    this._thump(t + 0.16 + 0.05 * (1 - intensity), vol * 0.7);
  }
  _thump(t, vol) {
    const o = this.ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g).connect(this.dry); o.start(t); o.stop(t + 0.25);
  }

  // ------------------------------------------------------------ voices
  /**
   * opts: { pitch: base Hz, pan, vowel, dur, vol }
   * returns handle with .cut() (abrupt stop, e.g. on impact) and .done
   */
  scream(opts = {}) {
    if (!this.ctx || this.voices >= this.maxVoices) return null;
    const ctx = this.ctx, t = ctx.currentTime + (opts.delay || 0);
    const f0 = opts.pitch || 520;
    const dur = opts.dur || 2.2;
    const vol = opts.vol ?? 0.5;
    this.voices++;

    const out = this._out(opts.pan || 0, 0.7);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(vol, t + 0.07);
    env.gain.setTargetAtTime(vol * 0.85, t + 0.3, 0.5);
    env.gain.setTargetAtTime(0.0001, t + dur - 0.25, 0.09);
    env.connect(out);

    // glottal-ish source
    const src = ctx.createGain(); src.gain.value = 0.6;
    const o1 = ctx.createOscillator(); o1.type = "sawtooth";
    const o2 = ctx.createOscillator(); o2.type = "square"; o2.detune.value = 9;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    o1.connect(src); o2.connect(g2).connect(src);
    const breath = ctx.createBufferSource(); breath.buffer = this.noiseBuf; breath.loop = true;
    breath.playbackRate.value = 0.8 + Math.random() * 0.4;
    const bg = ctx.createGain(); bg.gain.value = 0.28; breath.connect(bg).connect(src);

    // pitch contour: a gasp up into the scream, then a wavering hold that sags
    for (const o of [o1, o2]) {
      o.frequency.setValueAtTime(f0 * 0.62, t);
      o.frequency.exponentialRampToValueAtTime(f0 * 1.28, t + 0.22);
      o.frequency.exponentialRampToValueAtTime(f0 * 1.12, t + 0.6);
      o.frequency.linearRampToValueAtTime(f0 * (0.95 + Math.random() * 0.25), t + dur);
    }
    // vibrato + jitter
    const vib = ctx.createOscillator(); vib.frequency.value = 5.5 + Math.random() * 2.5;
    const vg = ctx.createGain(); vg.gain.setValueAtTime(f0 * 0.01, t); vg.gain.linearRampToValueAtTime(f0 * 0.05, t + dur);
    const jit = ctx.createOscillator(); jit.type = "triangle"; jit.frequency.value = 13 + Math.random() * 9;
    const jg = ctx.createGain(); jg.gain.value = f0 * 0.022;
    vib.connect(vg); jit.connect(jg);
    for (const o of [o1, o2]) { vg.connect(o.frequency); jg.connect(o.frequency); }

    const rasp = this._shaper(opts.rasp ?? 6);
    src.connect(rasp);

    // formants; for a high scream F1 tracks upward a bit
    const v = VOWELS[opts.vowel || "a"];
    const lift = Math.min(1.35, Math.max(1, f0 / 600));
    const formantSum = ctx.createGain();
    for (const [f, q, g] of v) {
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass";
      bp.frequency.value = f * lift; bp.Q.value = q;
      const fg = ctx.createGain(); fg.gain.value = g * 2.2;
      rasp.connect(bp).connect(fg).connect(formantSum);
    }
    const hs = ctx.createBiquadFilter(); hs.type = "highshelf"; hs.frequency.value = 3500; hs.gain.value = 4;
    formantSum.connect(hs).connect(env);

    const nodes = [o1, o2, breath, vib, jit];
    nodes.forEach((n) => n.start(t));
    const end = t + dur + 0.4;
    nodes.forEach((n) => n.stop(end));
    let finished = false;
    const finish = () => { if (!finished) { finished = true; this.voices--; } };
    o1.onended = finish;

    return {
      cut: (bendDown = true) => {
        const now = ctx.currentTime;
        if (now < t) return;
        // a strangled pitch break, then silence
        if (bendDown) for (const o of [o1, o2]) {
          o.frequency.cancelScheduledValues(now);
          o.frequency.setValueAtTime(o.frequency.value, now);
          o.frequency.exponentialRampToValueAtTime(Math.max(60, f0 * 0.45), now + 0.18);
        }
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(env.gain.value, now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        nodes.forEach((n) => { try { n.stop(now + 0.3); } catch (e) {} });
      },
    };
  }

  whimper(opts = {}) {
    return this.scream({ ...opts, vowel: opts.vowel || "o", pitch: (opts.pitch || 400) * 0.75, dur: 0.75, vol: 0.16, rasp: 2 });
  }

  // body hitting wood
  thud(intensity = 1, pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const out = this._out(pan, 0.5);
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500 + 900 * intensity;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5 * intensity, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    n.connect(lp).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.3);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.2);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.6 * intensity, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.3);
  }

  // the ball smashing into the rack
  crash(intensity = 1) {
    if (!this.ctx) return;
    for (let i = 0; i < 4; i++) setTimeout(() => this.thud(intensity * (1 - i * 0.18), (Math.random() - 0.5) * 0.8), i * 45);
  }

  // pinsetter machinery
  machine(dur = 1.8) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const out = this._out(0, 0.8);
    const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = 48;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 400;
    const am = ctx.createOscillator(); am.frequency.value = 9;
    const amg = ctx.createGain(); amg.gain.value = 0.5;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.2); g.gain.setTargetAtTime(0.0001, t + dur - 0.3, 0.1);
    am.connect(amg).connect(g.gain);
    o.connect(lp).connect(g).connect(out);
    o.start(t); am.start(t); o.stop(t + dur); am.stop(t + dur);
    this.clank(0); setTimeout(() => this.clank(0), dur * 700);
  }
  clank(pan = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const out = this._out(pan, 1);
    for (const f of [520, 1310, 2470]) {
      const o = ctx.createOscillator(); o.type = "square"; o.frequency.value = f * (0.97 + Math.random() * 0.06);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.5);
    }
  }

  // dissonant stab for STRIKE / big moments
  stinger() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const out = this._out(0, 1);
    for (const f of [110, 116.5, 155.6, 233, 246.9]) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.07, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(g).connect(out); o.start(t); o.stop(t + 2.5);
    }
  }

  buzz(on) {
    if (!this.ctx) return;
    if (!this.buzzG) {
      const o = this.ctx.createOscillator(); o.type = "square"; o.frequency.value = 120;
      const lp = this.ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900;
      this.buzzG = this.ctx.createGain(); this.buzzG.gain.value = 0;
      o.connect(lp).connect(this.buzzG).connect(this.dry); o.start();
    }
    this.buzzG.gain.setTargetAtTime(on ? 0.025 : 0, this.ctx.currentTime, 0.01);
  }
}
