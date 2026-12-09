/**
 * Procedural crowd sound (Web Audio, no files): murmur bed that swells with tension, cheer roars, gasps, applause
 * and a victory ovation with whistles. Buffers are synthesised once (a few ms) when audio is first unlocked by a
 * user gesture (autoplay rules). One stadium at a time owns the audio (the most recently mounted, non lite one).
 */
type Ctx = AudioContext;

const now = () => performance.now();

function makeBabble(ctx: Ctx, seconds: number, seed: number) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  // control rate envelope from many "voices" talking at syllable rates that loop exactly over the buffer
  const step = 64, m = Math.ceil(n / step) + 1;
  const env = new Float32Array(m);
  let s = seed;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let v = 0; v < 28; v++) {
    const k = Math.round(seconds * (2.5 + r() * 3.5)); // integer cycles per buffer → seamless loop
    const ph = r() * Math.PI * 2, g = 0.4 + r() * 0.8;
    const slowK = 1 + Math.floor(r() * 3), slowPh = r() * Math.PI * 2;
    for (let i = 0; i < m; i++) {
      const t = (i * step) / n;
      const syl = Math.max(0, Math.sin(t * Math.PI * 2 * k + ph));
      const phrase = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * slowK + slowPh);
      env[i] += syl * syl * g * phrase;
    }
  }
  let peak = 0;
  for (let i = 0; i < m; i++) peak = Math.max(peak, env[i]);
  for (let i = 0; i < n; i++) {
    const e = env[(i / step) | 0] / (peak || 1);
    d[i] = (r() * 2 - 1) * (0.35 + 0.65 * e);
  }
  return buf;
}

function makeApplause(ctx: Ctx, seconds: number) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const claps = Math.floor(seconds * 260);
    for (let c = 0; c < claps; c++) {
      const at = Math.floor(Math.random() * n);
      const len = Math.floor(sr * (0.004 + Math.random() * 0.01));
      const tau = len * (0.18 + Math.random() * 0.2);
      const a = 0.25 + Math.random() * 0.6; // one pole low pass: hand size / distance
      const g = 0.15 + Math.random() * 0.5;
      let y = 0;
      for (let i = 0; i < len; i++) {
        const x = (Math.random() * 2 - 1) * Math.exp(-i / tau);
        y += a * (x - y);
        d[(at + i) % n] += y * g;
      }
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    const k = 0.9 / (peak || 1);
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  return buf;
}

function makeNoise(ctx: Ctx, seconds: number) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b = 0;
  for (let i = 0; i < n; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = (Math.random() * 2 - 1) * 0.5 + b * 3; }
  return buf;
}

class CrowdAudio {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private bedGain: GainNode | null = null;
  private bedFilter: BiquadFilterNode | null = null;
  private bedSources: AudioBufferSourceNode[] = [];
  private babble: AudioBuffer | null = null;
  private applauseBuf: AudioBuffer | null = null;
  private noise: AudioBuffer | null = null;
  private owner = 0;
  private muted = true;
  private hidden = false;
  private running = false;
  private lastBed = 0;
  private lastCheer = 0;
  private volume = 0.8;
  private idleTimer = 0;

  /** called on a user gesture (or when the page already has sticky activation) */
  unlock() {
    if (this.ctx) { this.applyMaster(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 3;
      this.master.connect(comp).connect(ctx.destination);
      this.applyMaster();
      // only the context has to be created inside the gesture; synthesising the buffers (~11 s of audio) and
      // building the oscillator wave tables (Chrome builds them lazily on the first createOscillator / sawtooth,
      // measured 200+ ms on a throttled phone inside the first cheer) wait for an idle slice
      const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      const later = (f: () => void) => (ric ? ric(f, { timeout: 600 }) : window.setTimeout(f, 50));
      later(() => {
        if (this.ctx !== ctx) return;
        try {
          this.babble = makeBabble(ctx, 6, 12345);
          this.noise = makeNoise(ctx, 2);
        } catch { return; }
        if (this.owner) this.startBed();
        this.applyMaster();
        later(() => {
          try { this.applauseBuf = makeApplause(ctx, 3); } catch { /* applause stays silent */ }
          later(() => { try { for (const t of ['sine', 'sawtooth'] as OscillatorType[]) ctx.createOscillator().type = t; } catch { /* built on first use */ } });
        });
      });
    } catch { this.ctx = null; }
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running' && this.running; }

  /** a stadium claims the audio; returns a token used to release it */
  claim(): number {
    this.owner = Math.floor(Math.random() * 1e9) + 1;
    if (this.ctx) { this.startBed(); this.applyMaster(); }
    return this.owner;
  }
  release(token: number) {
    if (token !== this.owner) return;
    this.owner = 0;
    this.stopBed();
    this.applyMaster();
  }
  isOwner(token: number) { return token === this.owner; }

  setMuted(token: number, muted: boolean) { if (token !== this.owner) return; this.muted = muted; this.applyMaster(); }
  setHidden(hidden: boolean) { this.hidden = hidden; this.applyMaster(); }

  private applyMaster() {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const on = this.audible();
    this.master.gain.setTargetAtTime(on ? this.volume : 0, ctx.currentTime, on ? 0.6 : 0.15);
    // a silent context still runs the mixer (bed loops, compressor) on the audio thread: suspend it once faded out
    // (muted, hidden tab, no stadium on the page) and resume when it is audible again. 'interrupted' (iOS) and
    // 'suspended' both resume here; the gesture listeners call unlock() → applyMaster() as the fallback.
    clearTimeout(this.idleTimer);
    if (on) { if (ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {}); }
    else this.idleTimer = window.setTimeout(() => { if (this.ctx && !this.audible() && this.ctx.state === 'running') void this.ctx.suspend().catch(() => {}); }, 1500);
  }

  private audible() { return !!this.owner && !this.muted && !this.hidden; }

  private startBed() {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.babble || this.running) return;
    this.bedGain = ctx.createGain();
    this.bedGain.gain.value = 0.0;
    this.bedFilter = ctx.createBiquadFilter();
    this.bedFilter.type = 'bandpass'; this.bedFilter.frequency.value = 650; this.bedFilter.Q.value = 0.55;
    const shelf = ctx.createBiquadFilter(); shelf.type = 'lowshelf'; shelf.frequency.value = 220; shelf.gain.value = 4;
    this.bedFilter.connect(shelf).connect(this.bedGain).connect(this.master);
    for (const [rate, pan] of [[1, -0.6], [0.83, 0.6], [1.17, 0]] as const) {
      const src = ctx.createBufferSource();
      src.buffer = this.babble; src.loop = true; src.playbackRate.value = rate;
      const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (p) { p.pan.value = pan; src.connect(p).connect(this.bedFilter); } else src.connect(this.bedFilter);
      src.start(ctx.currentTime, Math.random() * 5);
      this.bedSources.push(src);
    }
    this.running = true;
    this.bed(0.2, 0);
  }

  private stopBed() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.bedGain?.gain.setTargetAtTime(0, t, 0.2);
    const srcs = this.bedSources.splice(0);
    setTimeout(() => srcs.forEach((s) => { try { s.stop(); s.disconnect(); } catch { /* already stopped */ } }), 900);
    this.running = false;
  }

  /** murmur level: excitement 0..1 (tension + recent reactions) */
  bed(level: number, tension: number) {
    if (!this.ctx || !this.bedGain || !this.bedFilter) return;
    const t = now();
    if (t - this.lastBed < 90) return;
    this.lastBed = t;
    const c = this.ctx.currentTime;
    this.bedGain.gain.setTargetAtTime(0.16 + level * 0.32 + tension * 0.25, c, 0.4);
    this.bedFilter.frequency.setTargetAtTime(560 + tension * 420 + level * 300, c, 0.5);
  }

  private env(g: GainNode, peak: number, a: number, h: number, r: number) {
    const c = this.ctx!.currentTime;
    g.gain.setValueAtTime(0.0001, c);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), c + a);
    g.gain.setValueAtTime(Math.max(0.0002, peak), c + a + h);
    g.gain.exponentialRampToValueAtTime(0.0001, c + a + h + r);
    return c + a + h + r + 0.1;
  }

  private noiseSrc(rate = 1) {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise; s.loop = true; s.playbackRate.value = rate;
    return s;
  }

  /** roar: band limited noise with a rising formant + a layer of excited babble + a few yelling voices */
  cheer(i: number, hold = 0.8) {
    if (!this.ready || this.muted) return;
    const t = now();
    if (t - this.lastCheer < 250) return;
    this.lastCheer = t;
    const ctx = this.ctx!, c = ctx.currentTime, out = this.master!;
    const g = ctx.createGain();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.7;
    bp.frequency.setValueAtTime(620, c); bp.frequency.linearRampToValueAtTime(1050 + i * 500, c + 0.5); bp.frequency.linearRampToValueAtTime(800, c + hold + 1.8);
    const hi = ctx.createBiquadFilter(); hi.type = 'peaking'; hi.frequency.value = 2600; hi.gain.value = 5; hi.Q.value = 1;
    const src = this.noiseSrc(0.9 + Math.random() * 0.2);
    src.connect(bp).connect(hi).connect(g).connect(out);
    const end = this.env(g, 0.18 + i * 0.4, 0.22, hold + i * 0.6, 1.6);
    src.start(c); src.stop(end);
    // excited babble layer
    const bb = ctx.createBufferSource(); bb.buffer = this.babble; bb.playbackRate.value = 1.25 + i * 0.2;
    const bbf = ctx.createBiquadFilter(); bbf.type = 'bandpass'; bbf.frequency.value = 1100; bbf.Q.value = 0.6;
    const bg = ctx.createGain();
    bb.connect(bbf).connect(bg).connect(out);
    const e2 = this.env(bg, 0.25 + i * 0.35, 0.3, hold + i * 0.5, 1.8);
    bb.start(c, Math.random() * 4); bb.stop(e2);
    // yelling voices: detuned saws through a vowel formant, gliding up
    const voices = 3 + Math.round(i * 4);
    const form = ctx.createBiquadFilter(); form.type = 'bandpass'; form.frequency.value = 900; form.Q.value = 2.2;
    const vg = ctx.createGain();
    form.connect(vg).connect(out);
    const e3 = this.env(vg, 0.025 + i * 0.03, 0.25, hold * 0.8, 1.2);
    for (let k = 0; k < voices; k++) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const f0 = 210 + Math.random() * 260;
      o.frequency.setValueAtTime(f0, c); o.frequency.linearRampToValueAtTime(f0 * (1.2 + Math.random() * 0.3), c + 0.4 + Math.random() * 0.4);
      o.frequency.linearRampToValueAtTime(f0 * 0.9, e3);
      o.detune.value = (Math.random() - 0.5) * 40;
      o.connect(form); o.start(c + Math.random() * 0.15); o.stop(e3);
    }
  }

  gasp(i: number) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx!, c = ctx.currentTime;
    const src = this.noiseSrc(1.1);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(1500, c); bp.frequency.linearRampToValueAtTime(2300, c + 0.18); bp.Q.value = 0.9;
    const g = ctx.createGain();
    src.connect(hp).connect(bp).connect(g).connect(this.master!);
    const end = this.env(g, 0.12 + i * 0.3, 0.12, 0.1, 0.8);
    src.start(c); src.stop(end);
    // following "ohh" murmur
    const bb = ctx.createBufferSource(); bb.buffer = this.babble; bb.playbackRate.value = 0.8;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    const bg = ctx.createGain();
    bb.connect(lp).connect(bg).connect(this.master!);
    const g0 = c + 0.2;
    bg.gain.setValueAtTime(0.0001, c); bg.gain.setValueAtTime(0.0001, g0);
    bg.gain.exponentialRampToValueAtTime(0.15 + i * 0.25, g0 + 0.3); bg.gain.exponentialRampToValueAtTime(0.0001, g0 + 1.6);
    bb.start(c, Math.random() * 4); bb.stop(g0 + 1.7);
  }

  applause(i: number, seconds: number) {
    if (!this.ready || this.muted || !this.applauseBuf) return;
    const ctx = this.ctx!, c = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.applauseBuf; src.loop = true; src.playbackRate.value = 0.95 + Math.random() * 0.1;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 2200; pk.gain.value = 3;
    const g = ctx.createGain();
    src.connect(hp).connect(pk).connect(g).connect(this.master!);
    const end = this.env(g, 0.2 + i * 0.4, 0.5, seconds, 2.2);
    src.start(c, Math.random() * 2); src.stop(end);
  }

  whistles(n: number) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx!, c = ctx.currentTime;
    for (let k = 0; k < n; k++) {
      const t0 = c + 0.3 + Math.random() * 3.5;
      const o = ctx.createOscillator(); o.type = 'sine';
      const f = 1900 + Math.random() * 1100;
      const two = Math.random() < 0.5;
      o.frequency.setValueAtTime(f * 0.85, t0); o.frequency.exponentialRampToValueAtTime(f * 1.15, t0 + 0.18);
      if (two) { o.frequency.setValueAtTime(f * 0.8, t0 + 0.3); o.frequency.exponentialRampToValueAtTime(f * 1.2, t0 + 0.55); }
      const g = ctx.createGain();
      const len = two ? 0.7 : 0.4;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.04, t0 + 0.04);
      g.gain.setValueAtTime(0.04, t0 + len - 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
      o.connect(g).connect(this.master!); o.start(t0); o.stop(t0 + len + 0.05);
    }
  }

  /** short synthesised game signals (Freeze Line: warning beat, go chime, stop tone, zap) */
  sfx(kind: 'beat' | 'chime' | 'stop' | 'zap') {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx!, c = ctx.currentTime;
    const tone = (f0: number, f1: number, t0: number, len: number, type: OscillatorType, vol: number) => {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, c + t0); o.frequency.exponentialRampToValueAtTime(f1, c + t0 + len);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, c + t0); g.gain.exponentialRampToValueAtTime(vol, c + t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, c + t0 + len);
      o.connect(g).connect(this.master!); o.start(c + t0); o.stop(c + t0 + len + 0.05);
    };
    if (kind === 'beat') { tone(520, 500, 0, 0.16, 'square', 0.05); tone(520, 500, 0.3, 0.16, 'square', 0.05); tone(700, 680, 0.6, 0.22, 'square', 0.06); }
    else if (kind === 'chime') { tone(660, 660, 0, 0.35, 'sine', 0.09); tone(990, 990, 0.12, 0.45, 'sine', 0.08); }
    else if (kind === 'stop') tone(180, 140, 0, 0.5, 'sawtooth', 0.06);
    else tone(2400, 300, 0, 0.35, 'sawtooth', 0.035);
  }

  victory(i: number, seconds: number) {
    this.cheer(Math.max(0.8, i), 1.6 + i);
    this.applause(Math.max(0.7, i), seconds);
    this.whistles(4 + Math.round(i * 5));
  }
}

export const crowdAudio = new CrowdAudio();
