import { fft, nextPow2 } from './fft';

type Num = ArrayLike<number>;

export function mean(x: Num): number {
  if (x.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i];
  return s / x.length;
}

/** Standard deviation; ddof = 1 for the sample estimate. */
export function std(x: Num, ddof = 0): number {
  const n = x.length;
  if (n - ddof <= 0) return 0;
  const m = mean(x);
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - m;
    v += d * d;
  }
  return Math.sqrt(v / (n - ddof));
}

export function median(x: Num): number {
  if (x.length === 0) return 0;
  const a = Array.from(x).sort((p, q) => p - q);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export function diff(x: Num): Float64Array {
  const out = new Float64Array(Math.max(0, x.length - 1));
  for (let i = 1; i < x.length; i++) out[i - 1] = x[i] - x[i - 1];
  return out;
}

export interface LinReg {
  slope: number;
  intercept: number;
  r2: number;
}

export function linreg(xs: Num, ys: Num): LinReg {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return { slope: 0, intercept: n ? ys[0] : 0, r2: 0 };
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = sxx === 0 || syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2 };
}

/** Pearson autocorrelation at a given lag. */
export function autocorr(x: Num, lag: number): number {
  const n = x.length;
  if (lag >= n || n < 3) return 0;
  const m = mean(x);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - m;
    den += d * d;
    if (i + lag < n) num += d * (x[i + lag] - m);
  }
  return den === 0 ? 0 : num / den;
}

export interface DfaResult {
  alpha: number;
  scales: number[];
  fluct: number[];
}

/**
 * Detrended fluctuation analysis (DFA-1, linear detrending).
 * alpha ≈ 0.5 white, ≈ 1.0 pink (1/f), ≈ 1.5 brown. Relation to the spectral exponent: beta = 2·alpha − 1.
 */
export function dfa(x: Num, minBox = 4, maxBox?: number, numScales = 14): DfaResult {
  const n = x.length;
  const hi = Math.max(minBox + 1, Math.floor(maxBox ?? n / 4));
  const m = mean(x);
  const profile = new Float64Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += x[i] - m;
    profile[i] = acc;
  }
  const scales: number[] = [];
  const lo = Math.log(minBox);
  const span = Math.log(hi) - lo;
  for (let k = 0; k < numScales; k++) {
    const s = Math.round(Math.exp(lo + (span * k) / (numScales - 1)));
    if (!scales.includes(s) && s >= 3 && s <= n / 2) scales.push(s);
  }
  const fluct: number[] = [];
  for (const s of scales) {
    const boxes = Math.floor(n / s);
    let f2 = 0;
    // Closed-form least squares on index 0..s-1 within each box.
    const mx = (s - 1) / 2;
    let sxx = 0;
    for (let i = 0; i < s; i++) sxx += (i - mx) * (i - mx);
    for (let b = 0; b < boxes; b++) {
      const off = b * s;
      let my = 0;
      for (let i = 0; i < s; i++) my += profile[off + i];
      my /= s;
      let sxy = 0;
      for (let i = 0; i < s; i++) sxy += (i - mx) * (profile[off + i] - my);
      const slope = sxy / sxx;
      for (let i = 0; i < s; i++) {
        const r = profile[off + i] - (my + slope * (i - mx));
        f2 += r * r;
      }
    }
    fluct.push(Math.sqrt(f2 / (boxes * s)));
  }
  const lx = scales.map(Math.log);
  const ly = fluct.map((f) => Math.log(Math.max(f, 1e-300)));
  return { alpha: linreg(lx, ly).slope, scales, fluct };
}

export interface Spectrum {
  /** log-binned frequencies (cycles per sample) */
  freqs: number[];
  /** mean power per bin */
  power: number[];
  /** fitted spectral exponent: PSD ∝ 1/f^beta */
  beta: number;
  /** log10 intercept of the fit, for drawing the fitted line */
  intercept: number;
}

/** Hann-windowed periodogram, log-binned, with a least-squares power-law fit. */
export function spectrum(x: Num, bins = 18): Spectrum {
  const n0 = x.length;
  const n = nextPow2(n0);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const m = mean(x);
  for (let i = 0; i < n0; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n0 - 1 || 1));
    re[i] = (x[i] - m) * w;
  }
  fft(re, im);
  const half = n / 2;
  const lo = Math.log(1);
  const hi = Math.log(half);
  const sumP = new Float64Array(bins);
  const sumF = new Float64Array(bins);
  const count = new Float64Array(bins);
  for (let k = 1; k < half; k++) {
    const b = Math.min(bins - 1, Math.floor(((Math.log(k) - lo) / (hi - lo)) * bins));
    sumP[b] += re[k] * re[k] + im[k] * im[k];
    sumF[b] += k / n;
    count[b]++;
  }
  const freqs: number[] = [];
  const power: number[] = [];
  for (let b = 0; b < bins; b++) {
    if (count[b] === 0) continue;
    freqs.push(sumF[b] / count[b]);
    power.push(sumP[b] / count[b]);
  }
  // Skip the lowest bin (window leakage / too few samples) when enough bins exist.
  const start = freqs.length > 6 ? 1 : 0;
  const lx = freqs.slice(start).map(Math.log10);
  const ly = power.slice(start).map((p) => Math.log10(Math.max(p, 1e-300)));
  const fit = linreg(lx, ly);
  return { freqs, power, beta: -fit.slope, intercept: fit.intercept };
}

export interface Circular {
  /** resultant length 0..1 (1 = perfectly consistent) */
  R: number;
  /** mean angle in radians */
  angle: number;
}

export function circular(angles: Num): Circular {
  if (angles.length === 0) return { R: 0, angle: 0 };
  let c = 0;
  let s = 0;
  for (let i = 0; i < angles.length; i++) {
    c += Math.cos(angles[i]);
    s += Math.sin(angles[i]);
  }
  c /= angles.length;
  s /= angles.length;
  return { R: Math.hypot(c, s), angle: Math.atan2(s, c) };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
