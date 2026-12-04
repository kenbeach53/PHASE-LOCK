// @ts-check
/**
 * PHASE//LOCK — the Ears.
 * Real-time percussive onset detector running on the audio thread (AudioWorklet).
 *
 * A fast peak envelope (≈0.3 ms attack, 8 ms release) is compared with its own value 8 ms earlier.
 * An onset fires when the envelope jumps by a large factor within those 8 ms, is above an absolute
 * gate, and is well above the tracked background floor. A refractory period reports each hit once.
 * Every onset carries a sample-accurate AudioContext timestamp.
 *
 * This file is self-contained (no imports) so it loads in every AudioWorklet implementation.
 * `OnsetDetector` is exported for unit tests; the processor registers only inside the worklet.
 */

const coef = (seconds, sr) => 1 - Math.exp(-1 / Math.max(1, seconds * sr));

const HIST = 64; // envelope history slots (power of two)
const HIST_STRIDE = 16; // samples between history slots

export class OnsetDetector {
  /**
   * @param {number} sampleRate
   * @param {{ sensitivity?: number, refractory?: number }} [opts]
   */
  constructor(sampleRate, opts = {}) {
    this.sr = sampleRate;
    this.fastA = coef(0.0003, sampleRate);
    this.fastR = coef(0.008, sampleRate);
    this.floorUp = coef(2.0, sampleRate);
    this.floorDown = coef(0.25, sampleRate);
    this.warmCoef = coef(0.04, sampleRate);
    this.warmSamples = Math.round(0.2 * sampleRate);
    this.riseSlots = Math.max(1, Math.min(HIST - 1, Math.round((0.008 * sampleRate) / HIST_STRIDE)));
    this.hist = new Float32Array(HIST);
    this.hi = 0;
    this.fast = 0;
    this.floor = 1e-4;
    this.n = 0;
    this.lastOnset = -1e12;
    this.meterAcc = 0;
    this.meterCount = 0;
    this.setSensitivity(opts.sensitivity ?? 0.6);
    this.setRefractory(opts.refractory ?? 0.085);
  }

  /** @param {number} s 0 (deaf) .. 1 (hair-trigger) */
  setSensitivity(s) {
    const v = Math.min(1, Math.max(0, s));
    this.ratio = 6 - 4.2 * v; // required jump within 8 ms
    this.floorRatio = 8 - 5 * v; // required margin over the background floor
    this.minLevel = 0.06 * Math.pow(0.08, v); // absolute gate (≈ -24 dBFS .. -46 dBFS)
  }

  /** @param {number} seconds */
  setRefractory(seconds) {
    this.refractorySamples = Math.max(1, Math.round(seconds * this.sr));
  }

  /**
   * Process one block of mono samples.
   * @param {Float32Array} block
   * @param {number} blockTime AudioContext time of the first sample
   * @returns {{ time: number, strength: number }[]}
   */
  process(block, blockTime) {
    /** @type {{ time: number, strength: number }[]} */
    const onsets = [];
    for (let i = 0; i < block.length; i++) {
      const a = Math.abs(block[i]);
      this.fast += (a - this.fast) * (a > this.fast ? this.fastA : this.fastR);
      const warm = this.n < this.warmSamples;
      if (warm) this.floor += (this.fast - this.floor) * this.warmCoef;
      else this.floor += (this.fast - this.floor) * (this.fast > this.floor ? this.floorUp : this.floorDown);
      if (this.floor < 1e-5) this.floor = 1e-5;

      if ((this.n & (HIST_STRIDE - 1)) === 0) {
        this.hist[this.hi] = this.fast;
        this.hi = (this.hi + 1) & (HIST - 1);
      }
      const before = this.hist[(this.hi - 1 - this.riseSlots + HIST * 2) & (HIST - 1)];

      this.meterAcc += a * a;
      this.meterCount++;

      if (
        !warm &&
        this.n - this.lastOnset > this.refractorySamples &&
        this.fast > this.minLevel &&
        this.fast > this.floor * this.floorRatio &&
        this.fast > Math.max(before, 1e-5) * this.ratio
      ) {
        this.lastOnset = this.n;
        onsets.push({ time: blockTime + i / this.sr, strength: Math.min(1, this.fast * 4) });
      }
      this.n++;
    }
    return onsets;
  }

  /** RMS level since the last call (for the input meter). */
  takeLevel() {
    const rms = this.meterCount ? Math.sqrt(this.meterAcc / this.meterCount) : 0;
    this.meterAcc = 0;
    this.meterCount = 0;
    return rms;
  }
}

/* global registerProcessor, AudioWorkletProcessor, sampleRate, currentTime */
if (typeof AudioWorkletProcessor !== 'undefined' && typeof registerProcessor === 'function') {
  class OnsetProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.detector = new OnsetDetector(sampleRate);
      this.blocks = 0;
      this.port.onmessage = (e) => {
        const d = e.data || {};
        if (typeof d.sensitivity === 'number') this.detector.setSensitivity(d.sensitivity);
        if (typeof d.refractory === 'number') this.detector.setRefractory(d.refractory);
      };
    }

    process(inputs) {
      const input = inputs[0];
      if (input && input.length > 0 && input[0]) {
        const onsets = this.detector.process(input[0], currentTime);
        for (const o of onsets) this.port.postMessage({ type: 'onset', time: o.time, strength: o.strength });
        // ~20 level reports per second at 48 kHz (every 18 blocks of 128 samples).
        if (++this.blocks % 18 === 0) this.port.postMessage({ type: 'level', rms: this.detector.takeLevel() });
      }
      return true;
    }
  }
  registerProcessor('phaselock-onset', OnsetProcessor);
}
