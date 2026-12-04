import { describe, expect, it } from 'vitest';
import { fft } from '../src/dsp/fft';
import { ColoredNoise } from '../src/dsp/noise';
import { autocorr, circular, dfa, diff, linreg, mean, median, spectrum, std } from '../src/dsp/stats';
import { mulberry32 } from '../src/dsp/rng';

describe('fft', () => {
  it('round-trips a signal', () => {
    const n = 64;
    const rng = mulberry32(1);
    const re = new Float64Array(n).map(() => rng() - 0.5);
    const orig = re.slice();
    const im = new Float64Array(n);
    fft(re, im);
    fft(re, im, true);
    for (let i = 0; i < n; i++) expect(re[i] / n).toBeCloseTo(orig[i], 10);
  });

  it('puts a pure tone in the right bin', () => {
    const n = 128;
    const re = new Float64Array(n).map((_, i) => Math.cos((2 * Math.PI * 5 * i) / n));
    const im = new Float64Array(n);
    fft(re, im);
    const mag = Array.from(re, (r, i) => Math.hypot(r, im[i]));
    const peak = mag.indexOf(Math.max(...mag.slice(0, n / 2)));
    expect(peak).toBe(5);
  });
});

describe('ColoredNoise', () => {
  const noise = new ColoredNoise(4096, 12345);

  it('is normalised to zero mean and unit SD for every colour', () => {
    for (const beta of [0, 1, 2]) {
      const s = noise.series(beta);
      expect(mean(s)).toBeCloseTo(0, 8);
      expect(std(s)).toBeCloseTo(1, 8);
    }
  });

  it('produces the requested spectral exponent', () => {
    for (const beta of [0, 1, 2]) {
      const est = spectrum(noise.series(beta)).beta;
      expect(Math.abs(est - beta)).toBeLessThan(0.3);
    }
  });

  it('matches the DFA relation alpha = (beta + 1) / 2', () => {
    expect(dfa(noise.series(0)).alpha).toBeGreaterThan(0.38);
    expect(dfa(noise.series(0)).alpha).toBeLessThan(0.62);
    expect(dfa(noise.series(1)).alpha).toBeGreaterThan(0.85);
    expect(dfa(noise.series(1)).alpha).toBeLessThan(1.15);
  });

  it('white noise is uncorrelated, pink is persistent', () => {
    expect(Math.abs(autocorr(noise.series(0), 1))).toBeLessThan(0.06);
    expect(autocorr(noise.series(1), 1)).toBeGreaterThan(0.3);
  });

  it('at equal offset SD, pink has much smaller interval-to-interval change than white', () => {
    const sdWhite = std(diff(noise.series(0)));
    const sdPink = std(diff(noise.series(1)));
    expect(sdWhite).toBeGreaterThan(1.3);
    expect(sdPink).toBeLessThan(sdWhite * 0.75);
  });

  it('is deterministic per seed', () => {
    const a = new ColoredNoise(256, 7).series(1);
    const b = new ColoredNoise(256, 7).series(1);
    expect(Array.from(a)).toEqual(Array.from(b));
  });
});

describe('stats helpers', () => {
  it('linreg recovers a line', () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = xs.map((x) => 3 + 0.5 * x);
    const r = linreg(xs, ys);
    expect(r.slope).toBeCloseTo(0.5, 10);
    expect(r.intercept).toBeCloseTo(3, 10);
    expect(r.r2).toBeCloseTo(1, 10);
  });

  it('median handles odd and even lengths', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });

  it('circular statistics', () => {
    expect(circular([0.1, 0.1, 0.1]).R).toBeCloseTo(1, 10);
    expect(circular([0, Math.PI]).R).toBeCloseTo(0, 10);
    expect(circular([0.2, 0.4]).angle).toBeCloseTo(0.3, 10);
  });
});
