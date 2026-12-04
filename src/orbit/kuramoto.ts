import { gaussian, type Rng } from '../dsp/rng';

/**
 * Kuramoto system of coupled phase oscillators, phases measured in cycles (1 = one bar).
 *
 *   dφᵢ/dt = f₀(1 + dᵢ) + f₀·K·(1/N)·Σⱼ cⱼ·sin 2π(ψⱼ − ψᵢ) + f₀·W·wᵢ·ηᵢ(t),   ψ = φ + offset
 *
 * dᵢ  natural-tempo detune      cⱼ  influence (how hard oscillator j pulls the others)
 * offset  preferred phase lag δ  ηᵢ  unit-variance 1/f-like noise (three OU processes, 0.7 s / 3 s / 12 s)
 *
 * Deterministic part: Heun (RK2). Noise: Euler–Maruyama on the frequency.
 */

export interface OscDynamics {
  detune: number;
  offset: number;
  influence: number;
  wander: number;
}

export const WANDER_SCALE = 0.05;
const TAU = Math.PI * 2;
const OU_TIMES = [0.7, 3, 12];

export class Kuramoto {
  readonly maxN: number;
  /** unwrapped phase in cycles */
  readonly phase: Float64Array;
  /** instantaneous frequency (Hz, cycles per second) from the last step */
  readonly freq: Float64Array;
  private readonly ou: Float64Array;
  private readonly k1: Float64Array;
  private readonly k2: Float64Array;
  private readonly tmp: Float64Array;
  private readonly rng: Rng;

  constructor(maxN: number, rng: Rng) {
    this.maxN = maxN;
    this.rng = rng;
    this.phase = new Float64Array(maxN);
    this.freq = new Float64Array(maxN);
    this.ou = new Float64Array(maxN * OU_TIMES.length);
    this.k1 = new Float64Array(maxN);
    this.k2 = new Float64Array(maxN);
    this.tmp = new Float64Array(maxN);
    for (let i = 0; i < this.ou.length; i++) this.ou[i] = gaussian(rng);
  }

  private drift(ph: Float64Array, out: Float64Array, f0: number, K: number, osc: readonly OscDynamics[], n: number): void {
    for (let i = 0; i < n; i++) {
      const pi = ph[i] + osc[i].offset;
      let s = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const c = osc[j].influence;
        if (c !== 0) s += c * Math.sin(TAU * (ph[j] + osc[j].offset - pi));
      }
      out[i] = f0 * (1 + osc[i].detune) + (f0 * K * s) / n;
    }
  }

  /** Advance every oscillator by dt seconds. */
  step(dt: number, f0: number, K: number, osc: readonly OscDynamics[], n: number): void {
    const { phase, k1, k2, tmp } = this;
    this.drift(phase, k1, f0, K, osc, n);
    for (let i = 0; i < n; i++) tmp[i] = phase[i] + dt * k1[i];
    this.drift(tmp, k2, f0, K, osc, n);
    const m = OU_TIMES.length;
    for (let i = 0; i < n; i++) {
      let eta = 0;
      if (osc[i].wander > 0) {
        for (let q = 0; q < m; q++) {
          const a = Math.exp(-dt / OU_TIMES[q]);
          const idx = i * m + q;
          this.ou[idx] = this.ou[idx] * a + Math.sqrt(1 - a * a) * gaussian(this.rng);
          eta += this.ou[idx];
        }
        eta /= Math.sqrt(m);
      }
      // A wheel may be held back hard, but never turns backwards (that would replay its hits).
      const f = Math.max(0, 0.5 * (k1[i] + k2[i]) + f0 * WANDER_SCALE * osc[i].wander * eta);
      this.freq[i] = f;
      phase[i] += dt * f;
    }
  }

  /** Kuramoto order parameter on the offset-adjusted phases: r ∈ [0,1], ψ in cycles. */
  order(osc: readonly OscDynamics[], n: number): { r: number; psi: number } {
    if (n === 0) return { r: 0, psi: 0 };
    let c = 0;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const a = TAU * (this.phase[i] + osc[i].offset);
      c += Math.cos(a);
      s += Math.sin(a);
    }
    c /= n;
    s /= n;
    let psi = Math.atan2(s, c) / TAU;
    if (psi < 0) psi += 1;
    return { r: Math.hypot(c, s), psi };
  }
}

/**
 * Map the 0..1 SYMPATHY knob to the coupling constant K = u² (finer control near the critical
 * region). At K = 1 a scrambled six-wheel population locks within about a bar.
 */
export function couplingFromKnob(u: number): number {
  const v = Math.max(0, Math.min(1, u));
  return v * v;
}

/**
 * Integer crossings of a phase-like quantity s between two integration steps.
 * Returns each crossed integer m with its linearly interpolated time.
 */
export function crossings(s0: number, s1: number, t0: number, dt: number): { m: number; t: number }[] {
  const out: { m: number; t: number }[] = [];
  if (!(s1 > s0)) return out;
  const first = Math.floor(s0) + 1;
  const last = Math.floor(s1);
  for (let m = first; m <= last; m++) out.push({ m, t: t0 + (dt * (m - s0)) / (s1 - s0) });
  return out;
}
