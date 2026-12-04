/**
 * The Heart: one AudioContext, a master chain (bus → master → glue compressor → speakers),
 * a shared reverb send, a shared noise buffer for percussion, and helpers to map between the
 * browser's event clock (performance.now) and the audio clock.
 */

export interface Core {
  ctx: AudioContext;
  master: GainNode;
  reverbIn: GainNode;
  reverbOut: GainNode;
  noise: AudioBuffer;
}

let core: Core | null = null;

export function getCore(): Core | null {
  return core;
}

export function requireCore(): Core {
  if (!core) throw new Error('Audio not started yet');
  return core;
}

export async function initAudio(): Promise<Core> {
  if (core) {
    if (core.ctx.state !== 'running') await core.ctx.resume();
    return core;
  }
  const Ctor: typeof AudioContext =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctor({ latencyHint: 'interactive' });
  if (ctx.state !== 'running') await ctx.resume();

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 8;
  comp.ratio.value = 4;
  comp.attack.value = 0.002;
  comp.release.value = 0.18;
  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(comp);
  comp.connect(ctx.destination);

  const conv = ctx.createConvolver();
  conv.buffer = makeImpulse(ctx, 2.6, 2.8);
  const reverbIn = ctx.createGain();
  const reverbOut = ctx.createGain();
  reverbOut.gain.value = 0.5;
  reverbIn.connect(conv);
  conv.connect(reverbOut);
  reverbOut.connect(master);

  core = { ctx, master, reverbIn, reverbOut, noise: makeNoise(ctx, 2) };
  return core;
}

function makeNoise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** A dark, slightly hollow hall: decaying stereo noise with a one-pole low-pass and a short pre-delay. */
function makeImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const pre = Math.floor(rate * 0.018);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const x = Math.random() * 2 - 1;
      const k = 0.18 + 0.5 * (1 - i / len); // darker as it decays
      lp += (x - lp) * k;
      d[i] = lp * Math.pow(1 - (i - pre) / (len - pre), decay);
    }
  }
  return buf;
}

export function setMasterVolume(v: number): void {
  if (!core) return;
  const t = core.ctx.currentTime;
  core.master.gain.cancelScheduledValues(t);
  core.master.gain.setTargetAtTime(Math.max(0, Math.min(1.2, v)), t, 0.03);
}

export function setReverb(v: number): void {
  if (!core) return;
  core.reverbOut.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), core.ctx.currentTime, 0.05);
}

/** A per-run output bus. Retiring it silences every voice already scheduled on it. */
export function createBus(gain = 1): GainNode {
  const c = requireCore();
  const g = c.ctx.createGain();
  g.gain.value = gain;
  g.connect(c.master);
  return g;
}

export function retireBus(bus: GainNode | null): void {
  if (!bus || !core) return;
  const t = core.ctx.currentTime;
  bus.gain.cancelScheduledValues(t);
  bus.gain.setValueAtTime(bus.gain.value, t);
  bus.gain.linearRampToValueAtTime(0, t + 0.03);
  window.setTimeout(() => bus.disconnect(), 120);
}

/**
 * AudioContext time that is *audible* at the given performance.now() instant.
 * Uses getOutputTimestamp (which accounts for output latency) when available.
 */
export function audibleTime(perfMs: number = performance.now()): number {
  if (!core) return 0;
  const { ctx } = core;
  if (typeof ctx.getOutputTimestamp === 'function') {
    const ts = ctx.getOutputTimestamp();
    if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.performanceTime > 0 && ts.contextTime > 0) {
      return ts.contextTime + (perfMs - ts.performanceTime) / 1000;
    }
  }
  return ctx.currentTime - outputLatency() - (performance.now() - perfMs) / 1000;
}

export function outputLatency(): number {
  if (!core) return 0;
  const { ctx } = core;
  return (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
}

export function midiToFreq(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function noteName(note: number): string {
  const n = Math.round(note);
  return `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
}
