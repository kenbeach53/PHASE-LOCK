import { fft } from './fft';
import { gaussian, mulberry32, randomSeed } from './rng';

/**
 * Coloured Gaussian noise by spectral synthesis: PSD ∝ 1 / f^beta.
 *
 *   beta = 0 → white (every value independent: classic "humanize" jitter)
 *   beta = 1 → pink / 1/f (long-range correlated, as measured in human drumming)
 *   beta = 2 → brown (random walk, slow wandering)
 *
 * The complex Gaussian coefficients are drawn once per seed, so changing beta only reshapes the
 * spectrum of the *same* underlying randomness. That makes the white-vs-pink comparison fair:
 * same draws, same standard deviation, different correlation structure.
 *
 * The output is periodic (an inverse FFT), so it loops seamlessly.
 */
export class ColoredNoise {
  readonly size: number;
  readonly seed: number;
  private readonly gRe: Float64Array;
  private readonly gIm: Float64Array;
  private cacheBeta = Number.NaN;
  private cache: Float64Array;

  constructor(size = 4096, seed = randomSeed()) {
    if ((size & (size - 1)) !== 0 || size < 8) throw new Error('ColoredNoise size must be a power of two ≥ 8');
    this.size = size;
    this.seed = seed;
    const rng = mulberry32(seed);
    this.gRe = new Float64Array(size / 2 + 1);
    this.gIm = new Float64Array(size / 2 + 1);
    for (let k = 1; k <= size / 2; k++) {
      this.gRe[k] = gaussian(rng);
      this.gIm[k] = gaussian(rng);
    }
    this.cache = new Float64Array(size);
  }

  /** Zero-mean, unit-standard-deviation periodic series with PSD ∝ 1/f^beta. Cached per beta. */
  series(beta: number): Float64Array {
    if (beta === this.cacheBeta) return this.cache;
    const n = this.size;
    const half = n / 2;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let k = 1; k <= half; k++) {
      const amp = Math.pow(k, -beta / 2);
      if (k === half) {
        // Nyquist bin must be real for a real-valued signal.
        re[k] = this.gRe[k] * amp * Math.SQRT2;
        im[k] = 0;
      } else {
        re[k] = this.gRe[k] * amp;
        im[k] = this.gIm[k] * amp;
        re[n - k] = re[k];
        im[n - k] = -im[k];
      }
    }
    fft(re, im, true);
    normalize(re);
    this.cache = re;
    this.cacheBeta = beta;
    return re;
  }
}

/** Shift to zero mean and scale to unit (population) standard deviation, in place. */
export function normalize(x: Float64Array): Float64Array {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  let v = 0;
  for (let i = 0; i < n; i++) {
    x[i] -= m;
    v += x[i] * x[i];
  }
  const sd = Math.sqrt(v / n) || 1;
  for (let i = 0; i < n; i++) x[i] /= sd;
  return x;
}

/** Human-readable name for a spectral exponent. */
export function colorName(beta: number): string {
  if (beta < 0.25) return 'White';
  if (beta < 0.75) return 'Pale pink';
  if (beta < 1.3) return 'Pink · 1/f';
  if (beta < 1.75) return 'Red';
  return 'Brown';
}
