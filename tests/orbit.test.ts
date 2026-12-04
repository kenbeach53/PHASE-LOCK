import { describe, expect, it } from 'vitest';
import { euclid, patternString } from '../src/orbit/euclid';
import { couplingFromKnob, crossings, Kuramoto, type OscDynamics } from '../src/orbit/kuramoto';
import { mulberry32 } from '../src/dsp/rng';

const osc = (detune: number, offset = 0, influence = 1, wander = 0): OscDynamics => ({
  detune,
  offset,
  influence,
  wander,
});

function circDist(a: number, b: number): number {
  const d = (((a - b) % 1) + 1) % 1;
  return Math.min(d, 1 - d);
}

describe('euclid', () => {
  it('generates the classic patterns', () => {
    expect(patternString(euclid(8, 3))).toBe('x..x..x.');
    expect(patternString(euclid(4, 4))).toBe('xxxx');
    expect(patternString(euclid(16, 4))).toBe('x...x...x...x...');
    expect(euclid(8, 5).filter(Boolean)).toHaveLength(5);
    expect(patternString(euclid(5, 0))).toBe('.....');
  });

  it('rotates later by the given number of steps', () => {
    expect(patternString(euclid(8, 3, 1))).toBe('.x..x..x');
    expect(patternString(euclid(8, 3, -1))).toBe('..x..x.x');
  });
});

describe('crossings', () => {
  it('interpolates integer crossings inside a step', () => {
    const c = crossings(0.9, 2.1, 1.0, 0.1);
    expect(c.map((x) => x.m)).toEqual([1, 2]);
    expect(c[0].t).toBeCloseTo(1.0 + 0.1 * (0.1 / 1.2), 12);
    expect(c[1].t).toBeCloseTo(1.0 + 0.1 * (1.1 / 1.2), 12);
    expect(crossings(1.2, 1.9, 0, 0.1)).toEqual([]);
  });
});

describe('Kuramoto', () => {
  it('uncoupled oscillators keep their natural tempo', () => {
    const k = new Kuramoto(4, mulberry32(1));
    const specs = [osc(0), osc(0.05), osc(-0.03)];
    for (let i = 0; i < 1000; i++) k.step(0.002, 0.5, 0, specs, 3);
    expect(k.phase[0]).toBeCloseTo(1.0, 9);
    expect(k.phase[1]).toBeCloseTo(1.05, 9);
    expect(k.phase[2]).toBeCloseTo(0.97, 9);
  });

  it('strong sympathy locks a detuned, scrambled population', () => {
    const rng = mulberry32(42);
    const k = new Kuramoto(8, rng);
    const specs = [osc(0.03), osc(-0.02), osc(0.01), osc(-0.03), osc(0.02), osc(0)];
    specs.forEach((_, i) => (k.phase[i] = rng()));
    const before = k.order(specs, specs.length).r;
    const K = couplingFromKnob(0.8);
    for (let i = 0; i < 30000; i++) k.step(0.002, 0.5, K, specs, specs.length);
    const after = k.order(specs, specs.length).r;
    expect(before).toBeLessThan(0.8);
    expect(after).toBeGreaterThan(0.99);
  });

  it('settles into the requested phase offsets (a backbeat, not a unison)', () => {
    const rng = mulberry32(3);
    const k = new Kuramoto(4, rng);
    const specs = [osc(0, 0), osc(0, 0.25), osc(0, 0.5)];
    specs.forEach((_, i) => (k.phase[i] = rng()));
    for (let i = 0; i < 20000; i++) k.step(0.002, 0.5, couplingFromKnob(0.7), specs, 3);
    expect(circDist(k.phase[1], k.phase[0] - 0.25)).toBeLessThan(0.005);
    expect(circDist(k.phase[2], k.phase[0] - 0.5)).toBeLessThan(0.005);
  });

  it('weak sympathy cannot hold widely detuned oscillators together', () => {
    const k = new Kuramoto(4, mulberry32(9));
    const specs = [osc(0.08), osc(-0.08), osc(0.0)];
    let minR = 1;
    for (let i = 0; i < 30000; i++) {
      k.step(0.002, 0.5, couplingFromKnob(0.1), specs, 3);
      if (i > 5000) minR = Math.min(minR, k.order(specs, 3).r);
    }
    expect(minR).toBeLessThan(0.5);
  });

  it('a muted leader still pulls: influence is asymmetric', () => {
    const k = new Kuramoto(4, mulberry32(5));
    // Oscillator 0 is a pure leader (others ignore... it pulls with full influence, others have none).
    const specs = [osc(0.04, 0, 1), osc(-0.04, 0, 0)];
    for (let i = 0; i < 20000; i++) k.step(0.002, 0.5, couplingFromKnob(0.9), specs, 2);
    // Both end up at the leader's tempo (detune +4%).
    expect(k.freq[1] / 0.5).toBeCloseTo(1.04, 2);
  });

  it('wander adds bounded tempo fluctuation', () => {
    const k = new Kuramoto(2, mulberry32(11));
    const specs = [osc(0, 0, 1, 1)];
    let maxDev = 0;
    for (let i = 0; i < 20000; i++) {
      k.step(0.002, 0.5, 0, specs, 1);
      maxDev = Math.max(maxDev, Math.abs(k.freq[0] / 0.5 - 1));
    }
    expect(maxDev).toBeGreaterThan(0.02);
    expect(maxDev).toBeLessThan(0.3);
  });
});
