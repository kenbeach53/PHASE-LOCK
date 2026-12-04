import { LOOKAHEAD, onTick } from '../audio/clock';
import { createBus, getCore, retireBus, setReverb } from '../audio/core';
import { playVoice, playZap, type VoiceId } from '../audio/voices';
import { mulberry32, randomSeed } from '../dsp/rng';
import { euclid } from './euclid';
import { couplingFromKnob, crossings, Kuramoto } from './kuramoto';

/**
 * ORBIT: a rhythm machine with no step grid. Each oscillator is a Euclidean rhythm wheel whose
 * phase obeys the Kuramoto equation. The ODE is integrated ahead of the audio clock (same lookahead
 * as the metronome), hits are found as interpolated phase crossings and scheduled sample-accurately.
 */

export const MAX_OSC = 8;
const DT = 0.002;
const HIST = 2048;

export interface OscPatch {
  voice: VoiceId;
  steps: number;
  pulses: number;
  rotate: number;
  /** natural tempo deviation, fraction (0.03 = +3 %) */
  detune: number;
  /** preferred phase offset δ, cycles */
  offset: number;
  /** how strongly this oscillator pulls the others, 0..1 */
  influence: number;
  /** 1/f tempo wander, 0..1 */
  wander: number;
  level: number;
  pan: number;
  note: number;
  /** semitone offsets cycled per pulse (pitched voices) */
  melody?: number[];
  mute: boolean;
}

export interface OrbitPatch {
  name: string;
  bpm: number;
  /** SYMPATHY knob 0..1 (mapped to K) */
  sympathy: number;
  room: number;
  oscillators: OscPatch[];
}

export interface Hit {
  t: number;
  osc: number;
  step: number;
  vel: number;
}

export interface Sample {
  n: number;
  phases: number[];
  r: number;
  psi: number;
}

export class OrbitEngine {
  patch: OrbitPatch;
  running = false;
  readonly hits: Hit[] = [];
  readonly shocks: number[] = [];
  /** fires when the oscillator list changes shape */
  onStructure: (() => void) | null = null;

  private rng = mulberry32(randomSeed());
  private sys = new Kuramoto(MAX_OSC, this.rng);
  private simTime = 0;
  private bus: GainNode | null = null;
  private patterns: boolean[][] = [];
  private pulseCount: number[] = new Array(MAX_OSC).fill(0);
  private shockPending = false;

  private histT = new Float64Array(HIST);
  private histP = new Float64Array(HIST * MAX_OSC);
  private histR = new Float64Array(HIST);
  private histPsi = new Float64Array(HIST);
  private histN = new Uint8Array(HIST);
  private hw = 0;
  private hcount = 0;

  constructor(patch: OrbitPatch) {
    this.patch = patch;
    this.rebuildPatterns();
    this.scatter();
    onTick((now) => this.tick(now));
  }

  get n(): number {
    return Math.min(MAX_OSC, this.patch.oscillators.length);
  }

  get K(): number {
    return couplingFromKnob(this.patch.sympathy);
  }

  /** Base cycle frequency: one cycle = one 4-beat bar. */
  get f0(): number {
    return this.patch.bpm / 240;
  }

  pattern(i: number): boolean[] {
    return this.patterns[i] ?? [];
  }

  rebuildPatterns(): void {
    this.patterns = this.patch.oscillators.map((o) => euclid(o.steps, o.pulses, o.rotate));
  }

  loadPatch(patch: OrbitPatch, randomPhases = true): void {
    this.patch = patch;
    this.rebuildPatterns();
    if (randomPhases) this.scatter();
    else this.sys.phase.fill(0);
    this.pulseCount.fill(0);
    this.hits.length = 0;
    this.hcount = 0;
    setReverb(patch.room);
    this.onStructure?.();
  }

  /** Random phases: the primordial soup. */
  scatter(): void {
    for (let i = 0; i < MAX_OSC; i++) this.sys.phase[i] = this.rng();
  }

  addOscillator(o: OscPatch): void {
    if (this.n >= MAX_OSC) return;
    const i = this.patch.oscillators.length;
    this.patch.oscillators.push(o);
    this.sys.phase[i] = this.sys.phase[0] + this.rng();
    this.pulseCount[i] = 0;
    this.rebuildPatterns();
    this.onStructure?.();
  }

  removeOscillator(index: number): void {
    const n = this.patch.oscillators.length;
    if (index < 0 || index >= n || n <= 1) return;
    this.patch.oscillators.splice(index, 1);
    for (let i = index; i < MAX_OSC - 1; i++) {
      this.sys.phase[i] = this.sys.phase[i + 1];
      this.pulseCount[i] = this.pulseCount[i + 1];
    }
    // Drop visual history so the rings don't jump.
    this.hits.length = 0;
    this.hcount = 0;
    this.rebuildPatterns();
    this.onStructure?.();
  }

  start(): void {
    const core = getCore();
    if (!core) return;
    retireBus(this.bus);
    this.bus = createBus(0.75);
    setReverb(this.patch.room);
    this.simTime = core.ctx.currentTime + 0.06;
    this.hcount = 0;
    this.running = true;
  }

  stop(): void {
    this.running = false;
    retireBus(this.bus);
    this.bus = null;
  }

  /** GALVANIZE: kick every phase by a random amount. */
  galvanize(): void {
    this.shockPending = true;
    const core = getCore();
    if (core) playZap(core, this.running ? this.simTime : core.ctx.currentTime, core.master, 0.35);
  }

  instantaneousBpm(i: number): number {
    return this.sys.freq[i] * 240;
  }

  /** OscPatch is a superset of the ODE parameters, so the patch list is passed straight in. */
  private dynamics(): OscPatch[] {
    return this.patch.oscillators;
  }

  private tick(now: number): void {
    if (!this.running) return;
    const horizon = now + LOOKAHEAD;
    if (this.simTime < now - 0.25) this.simTime = now; // fell asleep (background tab): skip ahead
    let guard = 0;
    while (this.simTime < horizon && guard++ < 400) this.stepOnce(now);
  }

  private stepOnce(now: number): void {
    const n = this.n;
    const osc = this.dynamics();
    const phase = this.sys.phase;
    if (this.shockPending) {
      for (let i = 0; i < n; i++) phase[i] += 0.15 + 0.7 * this.rng();
      this.shocks.push(this.simTime);
      if (this.shocks.length > 16) this.shocks.shift();
      this.shockPending = false;
    }
    const s0: number[] = [];
    for (let i = 0; i < n; i++) s0.push(phase[i] * osc[i].steps);
    const t0 = this.simTime;
    this.sys.step(DT, this.f0, this.K, osc, n);
    this.simTime += DT;

    for (let i = 0; i < n; i++) {
      const o = osc[i];
      const s1 = phase[i] * o.steps;
      for (const c of crossings(s0[i], s1, t0, DT)) {
        const step = ((c.m % o.steps) + o.steps) % o.steps;
        if (!this.patterns[i]?.[step]) continue;
        const vel = step === 0 ? 1 : 0.8;
        this.hits.push({ t: c.t, osc: i, step, vel });
        if (this.hits.length > 1500) this.hits.splice(0, this.hits.length - 1500);
        const pc = this.pulseCount[i]++;
        if (o.mute || c.t < now - 0.01) continue;
        const core = getCore();
        if (!core || !this.bus) continue;
        const mel = o.melody && o.melody.length ? o.melody[pc % o.melody.length] : 0;
        playVoice(core, o.voice, c.t, {
          dest: this.bus,
          gain: o.level * vel,
          note: o.note + mel,
          pan: o.pan,
          send: this.patch.room * (o.voice === 'ghost' || o.voice === 'bell' ? 0.9 : 0.45),
          accent: step === 0 && o.voice !== 'bell',
        });
      }
    }

    const { r, psi } = this.sys.order(osc, n);
    const w = this.hw;
    this.histT[w] = this.simTime;
    this.histR[w] = r;
    this.histPsi[w] = psi;
    this.histN[w] = n;
    for (let i = 0; i < n; i++) this.histP[w * MAX_OSC + i] = phase[i];
    this.hw = (w + 1) % HIST;
    this.hcount = Math.min(HIST, this.hcount + 1);
  }

  /** State at (audible) time t, linearly interpolated from the integration history. */
  sample(t: number): Sample | null {
    const n = this.n;
    if (!this.running || this.hcount === 0) {
      const phases: number[] = [];
      for (let i = 0; i < n; i++) phases.push(this.sys.phase[i]);
      const { r, psi } = this.sys.order(this.dynamics(), n);
      return { n, phases, r, psi };
    }
    let idx = (this.hw - 1 + HIST) % HIST;
    for (let k = 0; k < this.hcount - 1; k++) {
      if (this.histT[idx] <= t) break;
      idx = (idx - 1 + HIST) % HIST;
    }
    const nxt = (idx + 1) % HIST;
    const hasNext = nxt !== this.hw && this.histT[nxt] > this.histT[idx];
    const t0 = this.histT[idx];
    const frac = hasNext ? Math.min(1, Math.max(0, (t - t0) / (this.histT[nxt] - t0))) : 0;
    const hn = Math.min(n, this.histN[idx]);
    const phases: number[] = [];
    for (let i = 0; i < hn; i++) {
      const a = this.histP[idx * MAX_OSC + i];
      const b = hasNext ? this.histP[nxt * MAX_OSC + i] : a;
      phases.push(a + (b - a) * frac);
    }
    return { n: hn, phases, r: this.histR[idx], psi: this.histPsi[idx] };
  }
}
