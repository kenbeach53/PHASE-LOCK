import { describe, expect, it } from 'vitest';
// The worklet is plain JS so it can load in any browser's AudioWorklet; tests import the same file.
// @ts-expect-error - untyped JS module
import { OnsetDetector } from '../public/worklets/onset-processor.js';
import { gaussian, mulberry32 } from '../src/dsp/rng';

const SR = 48000;

/** Background noise plus decaying noise-burst "drum hits" at the given times. */
function render(seconds: number, hits: { t: number; amp: number }[], noiseAmp = 0.002, seed = 1): Float32Array {
  const rng = mulberry32(seed);
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = noiseAmp * gaussian(rng);
  for (const h of hits) {
    const start = Math.round(h.t * SR);
    for (let i = 0; i < SR * 0.25 && start + i < out.length; i++) {
      const env = Math.exp(-i / (SR * 0.04));
      out[start + i] += h.amp * env * gaussian(rng) * 0.5;
    }
  }
  return out;
}

function detect(signal: Float32Array, sensitivity = 0.6): { time: number }[] {
  const det = new OnsetDetector(SR, { sensitivity });
  const found: { time: number }[] = [];
  for (let off = 0; off < signal.length; off += 128) {
    const block = signal.subarray(off, Math.min(signal.length, off + 128));
    found.push(...det.process(block, off / SR));
  }
  return found;
}

describe('OnsetDetector (AudioWorklet core)', () => {
  it('finds each hit once, within 2 ms', () => {
    const times = [0.5, 1.0, 1.5, 2.0, 2.37, 2.9];
    const onsets = detect(render(3.2, times.map((t) => ({ t, amp: 0.5 }))));
    expect(onsets).toHaveLength(times.length);
    onsets.forEach((o, i) => expect(Math.abs(o.time - times[i])).toBeLessThan(0.002));
  });

  it('separates fast 16th notes (125 ms apart) but merges a flam inside the refractory window', () => {
    const sixteenths = [0.4, 0.525, 0.65, 0.775];
    const flam = [1.5, 1.52];
    const onsets = detect(render(2, [...sixteenths, ...flam].map((t) => ({ t, amp: 0.4 }))));
    expect(onsets).toHaveLength(5);
  });

  it('ignores steady background noise', () => {
    expect(detect(render(3, [], 0.01))).toHaveLength(0);
  });

  it('respects sensitivity: quiet hits pass only when sensitive', () => {
    const quiet = render(2, [{ t: 0.6, amp: 0.03 }, { t: 1.4, amp: 0.03 }], 0.0005);
    expect(detect(quiet, 0.1)).toHaveLength(0);
    expect(detect(quiet, 0.9)).toHaveLength(2);
  });
});
