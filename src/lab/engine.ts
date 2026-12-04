import { LOOKAHEAD, onTick } from '../audio/clock';
import { createBus, getCore, retireBus } from '../audio/core';
import { playVoice } from '../audio/voices';
import { ColoredNoise } from '../dsp/noise';
import { randomSeed, shuffled } from '../dsp/rng';
import { autocorr, clamp, dfa, diff, spectrum, std } from '../dsp/stats';

/**
 * TIMING LABORATORY: one groove, three specimens.
 *   machine  no deviation at all
 *   white    Gaussian white-noise offsets (what DAW "humanize" buttons do)
 *   pink     Gaussian 1/f^β offsets with the same standard deviation and the same random draws
 * Offsets are applied per eighth note relative to the grid, as in Hennig et al. (2011).
 */

export type LabCondition = 'machine' | 'white' | 'pink';
export type LabSource = 'groove' | 'hats' | 'click';

export const CONDITIONS: LabCondition[] = ['machine', 'white', 'pink'];

export const CONDITION_INFO: Record<LabCondition, { name: string; short: string; color: string }> = {
  machine: { name: 'Machine precision', short: 'MACHINE', color: '#e8dcc0' },
  white: { name: 'Random jitter (white)', short: 'RANDOM', color: '#ff7a5c' },
  pink: { name: 'Correlated 1/f', short: '1/f', color: '#7cff9a' },
};

export interface LabSettings {
  bpm: number;
  sigmaMs: number;
  beta: number;
  source: LabSource;
  blind: boolean;
}

export const DEFAULT_LAB: LabSettings = { bpm: 96, sigmaMs: 18, beta: 1, source: 'groove', blind: true };

export function sanitizeLab(s: LabSettings): LabSettings {
  const d = DEFAULT_LAB;
  const n = (v: number, lo: number, hi: number, f: number) => (Number.isFinite(v) ? clamp(v, lo, hi) : f);
  return {
    bpm: n(s.bpm, 60, 180, d.bpm),
    sigmaMs: n(s.sigmaMs, 0, 40, d.sigmaMs),
    beta: n(s.beta, 0.2, 2, d.beta),
    source: s.source === 'groove' || s.source === 'hats' || s.source === 'click' ? s.source : d.source,
    blind: typeof s.blind === 'boolean' ? s.blind : d.blind,
  };
}

export interface LabStats {
  sigmaMs: number;
  ioiSdMs: number;
  lag1: number;
  alpha: number;
  beta: number;
}

export interface PlayedPulse {
  t: number;
  index: number;
  devMs: number;
  cond: LabCondition;
}

const SIZE = 2048;
const ZEROS = new Float64Array(SIZE);

export class LabEngine {
  readonly s: LabSettings;
  noise = new ColoredNoise(SIZE, randomSeed());
  /** blind mapping: label slot → condition */
  order: LabCondition[] = shuffled(CONDITIONS);
  active: LabCondition | null = null;
  running = false;
  index = 0;
  readonly played: PlayedPulse[] = [];

  private bus: GainNode | null = null;
  private nextGrid = 0;
  private statsCache = new Map<string, LabStats>();
  private listeners = new Set<() => void>();

  constructor(settings: LabSettings) {
    this.s = settings;
    onTick((now) => this.tick(now));
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get interval(): number {
    return 60 / this.s.bpm / 2;
  }

  /** Unit-variance deviation series for a condition. */
  unit(cond: LabCondition): Float64Array {
    if (cond === 'machine') return ZEROS;
    return this.noise.series(cond === 'white' ? 0 : this.s.beta);
  }

  /** Deviation of pulse k in seconds (clamped to keep pulse order). */
  deviation(cond: LabCondition, k: number): number {
    const u = this.unit(cond);
    const lim = 0.4 * this.interval;
    return clamp((this.s.sigmaMs / 1000) * u[((k % SIZE) + SIZE) % SIZE], -lim, lim);
  }

  stats(cond: LabCondition): LabStats {
    const key = `${cond}:${cond === 'pink' ? this.s.beta : 0}:${this.s.sigmaMs}:${this.noise.seed}`;
    const hit = this.statsCache.get(key);
    if (hit) return hit;
    let out: LabStats;
    if (cond === 'machine') {
      out = { sigmaMs: 0, ioiSdMs: 0, lag1: 0, alpha: Number.NaN, beta: Number.NaN };
    } else {
      const u = this.unit(cond);
      out = {
        sigmaMs: std(u) * this.s.sigmaMs,
        ioiSdMs: std(diff(u)) * this.s.sigmaMs,
        lag1: autocorr(u, 1),
        alpha: dfa(u).alpha,
        beta: spectrum(u).beta,
      };
    }
    this.statsCache.set(key, out);
    return out;
  }

  play(cond: LabCondition): void {
    const core = getCore();
    if (!core) return;
    this.active = cond;
    if (!this.running) {
      retireBus(this.bus);
      this.bus = createBus(0.85);
      this.nextGrid = core.ctx.currentTime + 0.1;
      this.index = 0;
      this.played.length = 0;
      this.running = true;
    }
    this.emit();
  }

  stop(): void {
    this.running = false;
    this.active = null;
    retireBus(this.bus);
    this.bus = null;
    this.emit();
  }

  /** New random draws and a new blind order. */
  reshuffle(): void {
    this.noise = new ColoredNoise(SIZE, randomSeed());
    this.order = shuffled(CONDITIONS);
    this.statsCache.clear();
    this.played.length = 0;
    this.emit();
  }

  private tick(now: number): void {
    if (!this.running || !this.active) return;
    const core = getCore();
    if (!core || !this.bus) return;
    const horizon = now + LOOKAHEAD;
    if (this.nextGrid < now - 0.3) this.nextGrid = now + 0.05;
    for (let guard = 0; guard < 64; guard++) {
      const k = this.index;
      const dev = this.deviation(this.active, k);
      const t = this.nextGrid + dev;
      if (t >= horizon) break;
      this.trigger(k, t);
      this.played.push({ t, index: k, devMs: dev * 1000, cond: this.active });
      if (this.played.length > 600) this.played.splice(0, this.played.length - 600);
      this.index++;
      this.nextGrid += this.interval;
    }
  }

  private trigger(k: number, t: number): void {
    const core = getCore();
    if (!core || !this.bus) return;
    const dest = this.bus;
    const pos = k % 8;
    const onBeat = pos % 2 === 0;
    switch (this.s.source) {
      case 'click':
        if (onBeat) playVoice(core, 'wood', t, { dest, gain: pos === 0 ? 0.95 : 0.7, accent: pos === 0 });
        else playVoice(core, 'wood', t, { dest, gain: 0.35, soft: true });
        break;
      case 'hats':
        playVoice(core, 'hat', t, { dest, gain: onBeat ? 0.85 : 0.55, accent: onBeat });
        break;
      case 'groove':
        playVoice(core, 'hat', t, { dest, gain: onBeat ? 0.7 : 0.45, accent: onBeat, pan: -0.2 });
        if (pos === 0 || pos === 3 || pos === 4) playVoice(core, 'kick', t, { dest, gain: pos === 3 ? 0.7 : 0.9 });
        if (pos === 2 || pos === 6) playVoice(core, 'snare', t, { dest, gain: 0.75, send: 0.25, pan: 0.05 });
        break;
    }
  }
}
