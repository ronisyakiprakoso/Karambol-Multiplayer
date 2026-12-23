// Gentle 92 BPM tabletop lounge progression: Fmaj7 -> Dm7 -> Bbmaj7 -> C6/9
const MUSIC_BPM = 92;
const STEP_SEC = 60 / MUSIC_BPM / 2; // eighth-note grid (~0.326s)
const TOTAL_STEPS = 32; // 4 bars x 8 eighth-notes

const CHORD_TABLE: number[][] = [
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [146.83, 174.61, 220.0, 261.63], // Dm7
  [116.54, 174.61, 220.0, 293.66], // Bbmaj7
  [130.81, 164.81, 220.0, 293.66], // C6/9
];

const BASS_TABLE: { step: number; freq: number; dur: number }[] = [
  { step: 0, freq: 87.31, dur: 1.5 },
  { step: 6, freq: 110.0, dur: 0.45 },
  { step: 8, freq: 73.42, dur: 1.5 },
  { step: 14, freq: 87.31, dur: 0.45 },
  { step: 16, freq: 116.54, dur: 1.5 },
  { step: 22, freq: 98.0, dur: 0.45 },
  { step: 24, freq: 65.41, dur: 1.1 },
  { step: 28, freq: 98.0, dur: 0.8 },
];

// Two complementary kalimba melody patterns alternating for natural variety
const MELODY_A: Record<number, number> = {
  0: 523.25, // C5
  2: 440.0, // A4
  3: 523.25, // C5
  5: 659.25, // E5
  8: 587.33, // D5
  10: 523.25, // C5
  12: 440.0, // A4
  14: 349.23, // F4
  16: 392.0, // G4
  18: 440.0, // A4
  20: 587.33, // D5
  22: 523.25, // C5
  24: 440.0, // A4
  26: 392.0, // G4
  28: 349.23, // F4
  30: 392.0, // G4
};

const MELODY_B: Record<number, number> = {
  0: 659.25, // E5
  3: 587.33, // D5
  5: 523.25, // C5
  6: 440.0, // A4
  8: 523.25, // C5
  11: 440.0, // A4
  13: 392.0, // G4
  16: 440.0, // A4
  18: 523.25, // C5
  21: 587.33, // D5
  23: 659.25, // E5
  24: 587.33, // D5
  27: 523.25, // C5
  29: 440.0, // A4
  30: 392.0, // G4
};

class CarromSoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private musicMuted = false;
  private musicDucked = false;
  private musicTimer: number | null = null;
  private musicBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private loopCount = 0;
  private lastWoodTime = 0;
  private lastRailTime = 0;
  private visibilityBound = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public isMusicMuted(): boolean {
    return this.musicMuted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMusicPlayback();
  }

  public setMusicMuted(muted: boolean): void {
    this.musicMuted = muted;
    this.syncMusicPlayback();
  }

  public setMusicDuck(ducked: boolean): void {
    this.musicDucked = ducked;
    if (this.ctx && this.musicBus) {
      const target = this.muted || this.musicMuted ? 0 : ducked ? 0.09 : 0.24;
      this.musicBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.14);
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.muted) {
      this.unlock();
      this.playUiTap();
    }
    this.syncMusicPlayback();
    return this.muted;
  }

  public toggleMusic(): boolean {
    this.musicMuted = !this.musicMuted;
    if (!this.musicMuted) {
      this.unlock();
      if (!this.muted) this.playUiTap();
    }
    this.syncMusicPlayback();
    return this.musicMuted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.ensureMusicBus();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.syncMusicPlayback());
    } else {
      this.syncMusicPlayback();
    }
    if (!this.visibilityBound && typeof document !== 'undefined') {
      this.visibilityBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.stopMusicLoop();
        } else {
          this.syncMusicPlayback();
        }
      });
    }
  }

  private ensureMusicBus(): GainNode | null {
    if (!this.ctx) return null;
    if (!this.musicBus) {
      const bus = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1850;
      filter.Q.value = 0.6;
      bus.gain.value = this.muted || this.musicMuted ? 0 : this.musicDucked ? 0.09 : 0.24;
      bus.connect(filter);
      filter.connect(this.ctx.destination);
      this.musicBus = bus;
    }
    if (!this.noiseBuffer) {
      const len = Math.floor(this.ctx.sampleRate * 0.08);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      this.noiseBuffer = buf;
    }
    return this.musicBus;
  }

  private syncMusicPlayback(): void {
    const shouldPlay =
      !this.muted &&
      !this.musicMuted &&
      typeof document !== 'undefined' &&
      !document.hidden &&
      this.ctx !== null &&
      this.ctx.state === 'running';

    if (this.ctx && this.musicBus) {
      const target = this.muted || this.musicMuted ? 0 : this.musicDucked ? 0.09 : 0.24;
      this.musicBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.14);
    }

    if (shouldPlay) {
      this.startMusicLoop();
    } else {
      this.stopMusicLoop();
    }
  }

  private startMusicLoop(): void {
    if (this.musicTimer !== null || !this.ctx) return;
    this.ensureMusicBus();
    this.nextStepTime = this.ctx.currentTime + 0.08;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 110);
  }

  public stopMusicLoop(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleMusic(): void {
    const ctx = this.ctx;
    const bus = this.ensureMusicBus();
    if (!ctx || !bus || ctx.state !== 'running' || this.muted || this.musicMuted) return;

    // Reset if tab hung or woke up after long delay
    if (this.nextStepTime < ctx.currentTime - 0.5) {
      this.nextStepTime = ctx.currentTime + 0.06;
    }

    const lookAhead = 0.28;
    while (this.nextStepTime < ctx.currentTime + lookAhead) {
      this.playMusicStep(ctx, bus, this.stepIndex, this.nextStepTime);
      this.nextStepTime += STEP_SEC;
      this.stepIndex = (this.stepIndex + 1) % TOTAL_STEPS;
      if (this.stepIndex === 0) {
        this.loopCount += 1;
      }
    }
  }

  private playMusicStep(ctx: AudioContext, bus: GainNode, step: number, t: number): void {
    // 1. Warm Rhodes-style chord pad at the start of each bar
    if (step % 8 === 0) {
      const chordIdx = Math.floor(step / 8) % CHORD_TABLE.length;
      const chord = CHORD_TABLE[chordIdx];
      const dur = STEP_SEC * 7.8;
      chord.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const peak = idx === 0 ? 0.095 : 0.065;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(peak, t + 0.06);
        g.gain.exponentialRampToValueAtTime(0.015, t + dur * 0.72);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(g);
        g.connect(bus);
        osc.start(t);
        osc.stop(t + dur + 0.05);
      });
    }

    // 2. Soft warm bass pulse
    const bassNote = BASS_TABLE.find((b) => b.step === step);
    if (bassNote) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(bassNote.freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.24, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + bassNote.dur);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + bassNote.dur + 0.04);
    }

    // 3. Soft kalimba melody (alternates phrase A / B each 4-bar loop)
    const phrase = this.loopCount % 2 === 0 ? MELODY_A : MELODY_B;
    const melFreq = phrase[step];
    if (melFreq && (this.loopCount % 4 !== 3 || step % 2 === 0)) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      // Slight gentle shimmer on attack
      osc.frequency.setValueAtTime(melFreq, t);
      const peak = step % 4 === 0 ? 0.125 : 0.09;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.66);
    }

    // 4. Subtle brushed shaker on off-beats + light wooden rim tap
    if (step % 2 === 1 && this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3400;
      const g = ctx.createGain();
      g.gain.setValueAtTime(step % 4 === 3 ? 0.065 : 0.04, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      src.connect(hp);
      hp.connect(g);
      g.connect(bus);
      src.start(t);
    }
    if (step % 8 === 4 || step % 8 === 6) {
      const rim = ctx.createOscillator();
      const g = ctx.createGain();
      rim.type = 'sine';
      rim.frequency.setValueAtTime(step % 8 === 4 ? 760 : 620, t);
      rim.frequency.exponentialRampToValueAtTime(240, t + 0.032);
      g.gain.setValueAtTime(0.042, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
      rim.connect(g);
      g.connect(bus);
      rim.start(t);
      rim.stop(t + 0.045);
    }
  }

  private ready(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  public playUiTap(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.04);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Crisp acrylic/hardwood carrom coin clack scaled by collision velocity */
  public playWoodHit(intensity: number, isStriker = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastWoodTime < 0.022) return;
    this.lastWoodTime = now;

    const k = Math.max(0.12, Math.min(1, intensity));
    // Sharp resonant click
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const f0 = isStriker ? 720 + k * 420 : 880 + k * 520;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.34, now + 0.042);
    gain.gain.setValueAtTime(0.18 * k, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);

    // Subtle body resonance
    const body = ctx.createOscillator();
    const bGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(isStriker ? 280 : 380, now);
    body.frequency.exponentialRampToValueAtTime(140, now + 0.06);
    bGain.gain.setValueAtTime(0.1 * k, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    body.connect(bGain);
    bGain.connect(ctx.destination);
    body.start(now);
    body.stop(now + 0.07);
  }

  /** Warm deeper wooden rail rebound thud */
  public playRailHit(intensity: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastRailTime < 0.03) return;
    this.lastRailTime = now;

    const k = Math.max(0.15, Math.min(1, intensity));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190 + k * 90, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.085);
    gain.gain.setValueAtTime(0.2 * k, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Finger flick snap when releasing striker */
  public playFlick(power: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const k = Math.max(0.2, Math.min(1, power));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220 + k * 140, now);
    osc.frequency.exponentialRampToValueAtTime(520 + k * 160, now + 0.055);
    gain.gain.setValueAtTime(0.09 * k, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  /** Satisfying wooden drop into net pocket */
  public playPocket(isQueen = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Wooden drop thud
    const thud = ctx.createOscillator();
    const tGain = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(340, now);
    thud.frequency.exponentialRampToValueAtTime(105, now + 0.11);
    tGain.gain.setValueAtTime(0.2, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    thud.connect(tGain);
    tGain.connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.14);

    // Reward chime
    const notes = isQueen ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + 0.045 + idx * 0.065;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(isQueen ? 0.11 : 0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  public playFoul(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.linearRampToValueAtTime(150, now + 0.14);
    osc.frequency.linearRampToValueAtTime(110, now + 0.3);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.33);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  public playWin(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.09;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }
}

export const soundEngine = new CarromSoundEngine();
