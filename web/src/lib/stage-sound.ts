/**
 * Sounds for the projector, made in the browser with the Web Audio API (no music files, nothing
 * copied). Browsers keep sound off until someone clicks the page, so the projector asks for one
 * click. The mute choice is remembered under `anvay-projector-sound`, apart from the phones'.
 */
const KEY = 'anvay-projector-sound';

// A minor, F, C, G: two bars each, as gentle arpeggios.
const CHORDS = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [261.63, 329.63, 392],
  [196, 246.94, 293.66],
];
const STEP = 60 / 112 / 2; // eighth notes at 112 bpm

class StageSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private loop: number | null = null;
  private nextAt = 0;
  private step = 0;
  enabled = (() => {
    try {
      return localStorage.getItem(KEY) !== 'off';
    } catch {
      return true;
    }
  })();

  /** True once the browser lets this page play sound. */
  get running() {
    return this.ctx?.state === 'running';
  }

  private audio() {
    if (!this.ctx) {
      const A = window.AudioContext || (window as any).webkitAudioContext;
      if (!A) return null;
      this.ctx = new A();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.ctx.destination);
    }
    return this.enabled && this.ctx.state === 'running' ? this.ctx : null;
  }

  /** Call from a click. Resolves once sound can play. */
  async unlock() {
    this.audio();
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
    return this.running;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* private mode */
    }
    if (!on) this.stopMusic();
  }

  private tone(freq: number, at: number, len: number, vol: number, type: OscillatorType = 'sine', slideTo?: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + len);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g).connect(this.master!);
    o.start(at);
    o.stop(at + len + 0.02);
  }

  private noise(at: number, len: number, vol: number, from = 800, to = 800, q = 0.8) {
    const c = this.ctx!;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * len), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + len);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + Math.min(0.05, len / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    src.connect(f).connect(g).connect(this.master!);
    src.start(at);
  }

  /** Calm looping music for the lobby. */
  startMusic() {
    const c = this.audio();
    if (!c || this.loop !== null) return;
    this.nextAt = c.currentTime + 0.1;
    this.step = 0;
    const schedule = () => {
      const ctx = this.audio();
      if (!ctx) return this.stopMusic();
      while (this.nextAt < ctx.currentTime + 0.3) {
        const chord = CHORDS[Math.floor(this.step / 16) % CHORDS.length]!;
        const n = this.step % 16;
        if (n % 8 === 0) this.tone(chord[0]! / 2, this.nextAt, STEP * 7, 0.09, 'triangle');
        const arp = [0, 1, 2, 1][n % 4]!;
        this.tone(chord[arp]! * 2, this.nextAt, STEP * 1.6, 0.035, 'sine');
        if (n % 4 === 2) this.noise(this.nextAt, 0.05, 0.015, 7000, 7000, 1);
        this.nextAt += STEP;
        this.step++;
      }
    };
    schedule();
    this.loop = window.setInterval(schedule, 100);
  }

  stopMusic() {
    if (this.loop !== null) window.clearInterval(this.loop);
    this.loop = null;
  }

  /** One countdown beat; `urgent` in the last seconds. */
  beat(urgent: boolean) {
    const c = this.audio();
    if (!c) return;
    const t = c.currentTime;
    this.tone(urgent ? 660 : 440, t, 0.08, urgent ? 0.12 : 0.07, 'square');
    if (urgent) this.tone(660, t + 0.5, 0.08, 0.12, 'square');
  }

  /** Time is up. */
  gong() {
    const c = this.audio();
    if (!c) return;
    const t = c.currentTime;
    for (const [f, v] of [[98, 0.3], [196, 0.14], [293, 0.07], [415, 0.04]] as const) this.tone(f, t, 2.2, v, 'sine');
  }

  /** The right answer appears. */
  tada() {
    const c = this.audio();
    if (!c) return;
    const t = c.currentTime;
    this.tone(523.25, t, 0.14, 0.14, 'triangle');
    this.tone(659.25, t + 0.12, 0.14, 0.14, 'triangle');
    for (const f of [523.25, 659.25, 783.99, 1046.5]) this.tone(f, t + 0.26, 0.9, 0.08, 'triangle');
  }

  /** The leaderboard slides in. */
  whoosh() {
    const c = this.audio();
    if (!c) return;
    const t = c.currentTime;
    this.noise(t, 0.6, 0.25, 300, 3500, 1.2);
    this.tone(220, t + 0.45, 0.35, 0.08, 'triangle', 440);
  }

  /** Drumroll, then a cheer. Returns the seconds until the cheer. */
  drumrollAndCheer() {
    const c = this.audio();
    if (!c) return 0;
    const t = c.currentTime;
    const roll = 1.8;
    for (let x = 0; x < roll; x += 0.045) this.noise(t + x, 0.06, 0.08 + (x / roll) * 0.2, 180, 180, 0.6);
    const hit = t + roll;
    this.tone(70, hit, 0.6, 0.4, 'sine', 40);
    this.noise(hit, 2.2, 0.35, 1400, 900, 0.4); // crowd
    for (const [i, f] of [523.25, 659.25, 783.99, 1046.5, 1318.51].entries()) this.tone(f, hit + i * 0.08, 1.2, 0.08, 'triangle');
    return roll;
  }
}

export const stage = new StageSound();
