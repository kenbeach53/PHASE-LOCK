import { midiToFreq, type Core } from './core';

/**
 * The Voice Box: every sound is synthesised live from oscillators, filtered noise and envelopes.
 * No samples, so the whole instrument ships as a few kilobytes of code.
 */

export type VoiceId =
  | 'tick'
  | 'pip'
  | 'wood'
  | 'kick'
  | 'snare'
  | 'hat'
  | 'openhat'
  | 'clap'
  | 'knock'
  | 'tom'
  | 'cowbell'
  | 'bell'
  | 'pluck'
  | 'bass'
  | 'ghost';

export interface VoiceInfo {
  id: VoiceId;
  label: string;
  pitched: boolean;
  defaultNote: number;
}

export const VOICES: VoiceInfo[] = [
  { id: 'tick', label: 'Clockwork', pitched: false, defaultNote: 60 },
  { id: 'pip', label: 'Brass Pip', pitched: false, defaultNote: 60 },
  { id: 'wood', label: 'Woodblock', pitched: false, defaultNote: 60 },
  { id: 'kick', label: 'Kick', pitched: false, defaultNote: 33 },
  { id: 'snare', label: 'Snare', pitched: false, defaultNote: 60 },
  { id: 'hat', label: 'Hi-hat', pitched: false, defaultNote: 60 },
  { id: 'openhat', label: 'Open hat', pitched: false, defaultNote: 60 },
  { id: 'clap', label: 'Clap', pitched: false, defaultNote: 60 },
  { id: 'knock', label: 'Bone knock', pitched: false, defaultNote: 60 },
  { id: 'cowbell', label: 'Cowbell', pitched: false, defaultNote: 60 },
  { id: 'tom', label: 'Tom', pitched: true, defaultNote: 45 },
  { id: 'bell', label: 'Séance bell', pitched: true, defaultNote: 76 },
  { id: 'pluck', label: 'Pluck', pitched: true, defaultNote: 60 },
  { id: 'bass', label: 'Bass', pitched: true, defaultNote: 36 },
  { id: 'ghost', label: 'Ghost', pitched: true, defaultNote: 64 },
];

export const METRONOME_VOICES: VoiceId[] = ['tick', 'pip', 'wood', 'knock', 'cowbell', 'bell'];

export function voiceInfo(id: VoiceId): VoiceInfo {
  return VOICES.find((v) => v.id === id) ?? VOICES[0];
}

export interface HitOpts {
  dest: AudioNode;
  gain?: number;
  note?: number;
  pan?: number;
  /** reverb send 0..1 */
  send?: number;
  accent?: boolean;
  /** quieter subdivision click */
  soft?: boolean;
  /** tick/tock alternation */
  alt?: boolean;
}

const EPS = 0.0001;

interface Ctx {
  core: Core;
  ctx: AudioContext;
  t: number;
  o: HitOpts;
  out: GainNode;
}

function chain(core: Core, t: number, o: HitOpts): Ctx {
  const ctx = core.ctx;
  const out = ctx.createGain();
  out.gain.value = o.gain ?? 1;
  let tail: AudioNode = out;
  if (o.pan && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, o.pan));
    out.connect(p);
    tail = p;
  }
  tail.connect(o.dest);
  if (o.send && o.send > 0) {
    const s = ctx.createGain();
    s.gain.value = o.send;
    tail.connect(s);
    s.connect(core.reverbIn);
  }
  return { core, ctx, t, o, out };
}

/** Attack/decay envelope on a fresh gain node. */
function envGain(c: Ctx, peak: number, attack: number, decay: number, at = c.t): GainNode {
  const g = c.ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(EPS, at + attack + decay);
  return g;
}

function osc(c: Ctx, type: OscillatorType, freq: number, start = c.t, dur = 1): OscillatorNode {
  const o = c.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  o.start(start);
  o.stop(start + dur);
  return o;
}

function noise(c: Ctx, dur: number, start = c.t): AudioBufferSourceNode {
  const src = c.ctx.createBufferSource();
  src.buffer = c.core.noise;
  const maxOff = Math.max(0, c.core.noise.duration - dur - 0.01);
  src.start(start, Math.random() * maxOff, dur);
  return src;
}

function filter(c: Ctx, type: BiquadFilterType, freq: number, q = 0.707): BiquadFilterNode {
  const f = c.ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function cleanupAfter(c: Ctx, node: AudioScheduledSourceNode): void {
  node.onended = () => {
    try {
      c.out.disconnect();
    } catch {
      /* already gone */
    }
  };
}

// ── Metronome voices ────────────────────────────────────────────────────────────────────────

function tick(c: Ctx): void {
  const { o } = c;
  const level = o.soft ? 0.4 : 1;
  const centre = o.alt ? 2900 : 3700;
  const n = noise(c, 0.05);
  const bp = filter(c, 'bandpass', o.soft ? centre * 1.15 : centre, 7);
  const hp = filter(c, 'highpass', 1500);
  const g = envGain(c, 1.6 * level, 0.0008, o.soft ? 0.012 : 0.022);
  n.connect(bp).connect(hp).connect(g).connect(c.out);
  const body = osc(c, 'square', o.alt ? 1300 : 1700, c.t, 0.03);
  const bg = envGain(c, 0.06 * level, 0.0005, 0.012);
  body.connect(bg).connect(c.out);
  if (o.accent) bellTone(c, 1568, 0.32, 0.9);
  cleanupAfter(c, o.accent ? body : n);
}

function pip(c: Ctx): void {
  const { o } = c;
  const f = o.accent ? 3150 : o.soft ? 2050 : 2500;
  const s = osc(c, 'sine', f, c.t, 0.06);
  const g = envGain(c, o.soft ? 0.35 : o.accent ? 0.9 : 0.7, 0.0015, o.accent ? 0.04 : 0.028);
  s.connect(g).connect(c.out);
  cleanupAfter(c, s);
}

function wood(c: Ctx): void {
  const { o } = c;
  const f = o.accent ? 1760 : o.soft ? 1100 : 1350;
  const level = o.soft ? 0.45 : 1;
  const a = osc(c, 'sine', f, c.t, 0.12);
  const ag = envGain(c, 0.9 * level, 0.001, 0.07);
  a.connect(ag).connect(c.out);
  const b = osc(c, 'sine', f * 2.76, c.t, 0.06);
  const bg = envGain(c, 0.22 * level, 0.001, 0.025);
  b.connect(bg).connect(c.out);
  const n = noise(c, 0.03);
  const nf = filter(c, 'bandpass', f * 1.2, 6);
  const ng = envGain(c, 0.35 * level, 0.0005, 0.018);
  n.connect(nf).connect(ng).connect(c.out);
  cleanupAfter(c, a);
}

function bellTone(c: Ctx, f: number, peak: number, decay: number): OscillatorNode {
  const car = osc(c, 'sine', f, c.t, decay + 0.1);
  const mod = osc(c, 'sine', f * 3.5, c.t, decay + 0.1);
  const mg = c.ctx.createGain();
  mg.gain.setValueAtTime(f * 2.2, c.t);
  mg.gain.exponentialRampToValueAtTime(f * 0.08, c.t + decay * 0.8);
  mod.connect(mg).connect(car.frequency);
  const g = envGain(c, peak, 0.002, decay);
  car.connect(g).connect(c.out);
  return car;
}

// ── Kit ─────────────────────────────────────────────────────────────────────────────────────

function kick(c: Ctx): void {
  const { t, o } = c;
  const pm = o.note !== undefined ? midiToFreq(o.note) / 55 : 1;
  const s = osc(c, 'sine', 150 * pm, t, 0.5);
  s.frequency.exponentialRampToValueAtTime(46 * pm, t + 0.11);
  const g = envGain(c, o.accent ? 1.1 : 0.95, 0.002, 0.42);
  s.connect(g).connect(c.out);
  const n = noise(c, 0.02);
  const hp = filter(c, 'highpass', 1800);
  const ng = envGain(c, 0.22, 0.0005, 0.014);
  n.connect(hp).connect(ng).connect(c.out);
  cleanupAfter(c, s);
}

function snare(c: Ctx): void {
  const { t, o } = c;
  const tone = osc(c, 'triangle', 205, t, 0.2);
  tone.frequency.exponentialRampToValueAtTime(160, t + 0.06);
  const tg = envGain(c, 0.55, 0.001, 0.12);
  tone.connect(tg).connect(c.out);
  const n = noise(c, 0.3);
  const hp = filter(c, 'highpass', 1100);
  const pk = filter(c, 'peaking', 3200, 0.8);
  pk.gain.value = 5;
  const ng = envGain(c, o.accent ? 0.95 : 0.8, 0.001, 0.2);
  n.connect(hp).connect(pk).connect(ng).connect(c.out);
  cleanupAfter(c, n);
}

function hat(c: Ctx, open: boolean): void {
  const { t, o } = c;
  const ratios = [2, 3, 4.16, 5.43, 6.79, 8.21];
  const bp = filter(c, 'bandpass', 10000, 0.7);
  const hp = filter(c, 'highpass', 7000);
  const decay = open ? 0.32 : o.accent ? 0.06 : 0.042;
  const g = envGain(c, open ? 0.32 : 0.36, 0.001, decay);
  let last: OscillatorNode | null = null;
  for (const r of ratios) {
    const s = osc(c, 'square', 40 * r, t, decay + 0.05);
    s.connect(bp);
    last = s;
  }
  bp.connect(hp).connect(g).connect(c.out);
  if (last) cleanupAfter(c, last);
}

function clap(c: Ctx): void {
  const { t } = c;
  const n = noise(c, 0.32);
  const bp = filter(c, 'bandpass', 1150, 1.2);
  const g = c.ctx.createGain();
  g.gain.setValueAtTime(0, t);
  for (let i = 0; i < 3; i++) {
    const tt = t + i * 0.011;
    g.gain.setValueAtTime(0.95, tt);
    g.gain.exponentialRampToValueAtTime(0.06, tt + 0.009);
  }
  g.gain.setValueAtTime(0.75, t + 0.034);
  g.gain.exponentialRampToValueAtTime(EPS, t + 0.26);
  n.connect(bp).connect(g).connect(c.out);
  cleanupAfter(c, n);
}

function knock(c: Ctx): void {
  const { t, o } = c;
  const level = o.soft ? 0.45 : 1;
  const f = o.accent ? 520 : 400;
  const s = osc(c, 'triangle', f, t, 0.12);
  s.frequency.exponentialRampToValueAtTime(f * 0.78, t + 0.03);
  const g = envGain(c, 0.85 * level, 0.0008, 0.07);
  s.connect(g).connect(c.out);
  const n = noise(c, 0.04);
  const bp = filter(c, 'bandpass', 2300, 4);
  const ng = envGain(c, 0.45 * level, 0.0005, 0.028);
  n.connect(bp).connect(ng).connect(c.out);
  cleanupAfter(c, s);
}

function tom(c: Ctx): void {
  const { t, o } = c;
  const f = midiToFreq(o.note ?? 45);
  const s = osc(c, 'sine', f * 1.5, t, 0.45);
  s.frequency.exponentialRampToValueAtTime(f, t + 0.08);
  const g = envGain(c, 0.9, 0.002, 0.38);
  s.connect(g).connect(c.out);
  cleanupAfter(c, s);
}

function cowbell(c: Ctx): void {
  const { t, o } = c;
  const level = o.soft ? 0.45 : 1;
  const bp = filter(c, 'bandpass', 1000, 1.6);
  const g = c.ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.55 * level, t + 0.001);
  g.gain.exponentialRampToValueAtTime(0.14 * level, t + 0.03);
  g.gain.exponentialRampToValueAtTime(EPS, t + (o.accent ? 0.42 : 0.32));
  const a = osc(c, 'square', o.accent ? 640 : 560, t, 0.45);
  const b = osc(c, 'square', o.accent ? 965 : 845, t, 0.45);
  a.connect(bp);
  b.connect(bp);
  bp.connect(g).connect(c.out);
  cleanupAfter(c, a);
}

function bell(c: Ctx): void {
  const { o } = c;
  const note = o.note ?? 76;
  const f = midiToFreq(o.accent ? note + 12 : note);
  const level = o.soft ? 0.4 : 0.5;
  const car = bellTone(c, f, level, 1.8);
  cleanupAfter(c, car);
}

function pluck(c: Ctx): void {
  const { t, o } = c;
  const f = midiToFreq(o.note ?? 60);
  const lp = filter(c, 'lowpass', Math.min(12000, f * 8), 3);
  lp.frequency.setValueAtTime(Math.min(12000, f * 8), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(80, f * 1.2), t + 0.3);
  const g = envGain(c, 0.32, 0.002, 0.7);
  const a = osc(c, 'sawtooth', f, t, 0.8);
  const b = osc(c, 'sawtooth', f * 1.005, t, 0.8);
  a.connect(lp);
  b.connect(lp);
  lp.connect(g).connect(c.out);
  cleanupAfter(c, a);
}

function bass(c: Ctx): void {
  const { t, o } = c;
  const f = midiToFreq(o.note ?? 36);
  const s = osc(c, 'sine', f * 1.03, t, 0.55);
  s.frequency.exponentialRampToValueAtTime(f, t + 0.05);
  const tri = osc(c, 'triangle', f * 2, t, 0.55);
  const tg = c.ctx.createGain();
  tg.gain.value = 0.22;
  const lp = filter(c, 'lowpass', 900);
  const g = envGain(c, 0.95, 0.005, 0.45);
  s.connect(lp);
  tri.connect(tg).connect(lp);
  lp.connect(g).connect(c.out);
  cleanupAfter(c, s);
}

function ghost(c: Ctx): void {
  const { t, o } = c;
  const f = midiToFreq(o.note ?? 64);
  const s = osc(c, 'sine', f * 0.94, t, 1.4);
  s.frequency.exponentialRampToValueAtTime(f, t + 0.18);
  const lfo = osc(c, 'sine', 5.5, t, 1.4);
  const lg = c.ctx.createGain();
  lg.gain.value = f * 0.012;
  lfo.connect(lg).connect(s.frequency);
  const body = osc(c, 'triangle', f * 2, t, 1.4);
  const bg = c.ctx.createGain();
  bg.gain.value = 0.12;
  const n = noise(c, 1.2);
  const bp = filter(c, 'bandpass', f * 2, 9);
  const ng = c.ctx.createGain();
  ng.gain.value = 0.3;
  const g = c.ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.42, t + 0.09);
  g.gain.exponentialRampToValueAtTime(EPS, t + 1.2);
  s.connect(g);
  body.connect(bg).connect(g);
  n.connect(bp).connect(ng).connect(g);
  g.connect(c.out);
  cleanupAfter(c, s);
}

const TABLE: Record<VoiceId, (c: Ctx) => void> = {
  tick,
  pip,
  wood,
  kick,
  snare,
  hat: (c) => hat(c, false),
  openhat: (c) => hat(c, true),
  clap,
  knock,
  tom,
  cowbell,
  bell,
  pluck,
  bass,
  ghost,
};

export function playVoice(core: Core, id: VoiceId, t: number, o: HitOpts): void {
  const time = Math.max(t, core.ctx.currentTime);
  const fn = TABLE[id] ?? tick;
  fn(chain(core, time, o));
}

// ── Effects for the theatre ─────────────────────────────────────────────────────────────────

/** A galvanic crackle: filtered noise sweeping down with random sparks. */
export function playZap(core: Core, t: number, dest: AudioNode, gain = 0.5): void {
  const c = chain(core, Math.max(t, core.ctx.currentTime), { dest, gain, send: 0.35 });
  const n = noise(c, 0.7);
  const bp = filter(c, 'bandpass', 6000, 3);
  bp.frequency.setValueAtTime(6000, c.t);
  bp.frequency.exponentialRampToValueAtTime(350, c.t + 0.45);
  const g = c.ctx.createGain();
  g.gain.setValueAtTime(0, c.t);
  let tt = c.t;
  for (let i = 0; i < 14; i++) {
    tt += 0.012 + Math.random() * 0.035;
    g.gain.setValueAtTime(0.25 + Math.random() * 0.75, tt);
    g.gain.exponentialRampToValueAtTime(0.02, tt + 0.012);
  }
  g.gain.exponentialRampToValueAtTime(EPS, tt + 0.08);
  n.connect(bp).connect(g).connect(c.out);
  cleanupAfter(c, n);
}

/** The laboratory dynamo spinning up. */
export function playPowerUp(core: Core, dest: AudioNode): void {
  const t = core.ctx.currentTime + 0.02;
  const c = chain(core, t, { dest, gain: 0.5, send: 0.2 });
  const lp = filter(c, 'lowpass', 160, 4);
  lp.frequency.setValueAtTime(160, t);
  lp.frequency.exponentialRampToValueAtTime(1800, t + 0.9);
  const g = c.ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.22, t + 0.45);
  g.gain.exponentialRampToValueAtTime(EPS, t + 1.6);
  const a = osc(c, 'sawtooth', 55, t, 1.7);
  a.frequency.exponentialRampToValueAtTime(110, t + 0.9);
  const b = osc(c, 'sawtooth', 55.6, t, 1.7);
  b.frequency.exponentialRampToValueAtTime(111.2, t + 0.9);
  a.connect(lp);
  b.connect(lp);
  lp.connect(g).connect(c.out);
  cleanupAfter(c, a);
  playZap(core, t + 0.85, dest, 0.45);
}
