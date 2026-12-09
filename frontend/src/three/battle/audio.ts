/** Synthesised WebAudio impacts (no files). Unlocked by a user gesture. */
class ImpactAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private last = 0;
  muted = false;

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    const len = Math.floor(this.ctx.sampleRate * 0.4);
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  /** Metallic clash. intensity 0..1, rate = playback speed (pitch) */
  impact(intensity: number, rate = 1) {
    if (this.muted || !this.ready || rate <= 0) return;
    const ctx = this.ctx!, now = ctx.currentTime;
    if (now - this.last < 0.045) return;
    this.last = now;
    const v = Math.min(1, 0.15 + intensity * 0.85);
    const pitch = Math.max(0.35, Math.min(1.6, rate));
    // noise crack
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.playbackRate.value = pitch;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400 + intensity * 2600; bp.Q.value = 0.8;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(v * 0.9, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12 / pitch);
    src.connect(bp).connect(ng).connect(this.master!);
    src.start(now); src.stop(now + 0.3);
    // inharmonic metallic partials
    const base = (520 + Math.random() * 140) * pitch;
    for (const [mul, amp, dec] of [[1, 0.35, 0.35], [2.76, 0.22, 0.22], [5.4, 0.12, 0.12], [8.93, 0.06, 0.08]] as const) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = base * mul;
      const g = ctx.createGain(); g.gain.setValueAtTime(v * amp * 0.5, now); g.gain.exponentialRampToValueAtTime(0.0008, now + (dec * (0.6 + intensity)) / pitch);
      o.connect(g).connect(this.master!); o.start(now); o.stop(now + 1);
    }
  }

  /** Low thud for eliminations. */
  ko() {
    if (this.muted || !this.ready) return;
    const ctx = this.ctx!, now = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, now); o.frequency.exponentialRampToValueAtTime(38, now + 0.5);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.7, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    o.connect(g).connect(this.master!); o.start(now); o.stop(now + 0.7);
    this.impact(0.9);
  }
}

export const battleAudio = new ImpactAudio();
