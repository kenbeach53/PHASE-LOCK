import { outputLatency, requireCore } from '../audio/core';
import { playVoice } from '../audio/voices';
import { median } from '../dsp/stats';
import { inputSettings, saveInputSettings, tapAtContext } from './taps';

/**
 * Microphone → (high-pass) → [speaker-safe low-pass ×2] → AudioWorklet onset detector.
 * In speaker-safe mode the detector only hears < ~1.2 kHz, so the metronome's high, narrow clicks
 * are ignored while drums, claps and desk knocks still register.
 */
export class Mic {
  enabled = false;
  level = 0;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private hp: BiquadFilterNode | null = null;
  private lp1: BiquadFilterNode | null = null;
  private lp2: BiquadFilterNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private moduleLoaded = false;
  private calibrating: number[] | null = null;
  private inputLatency = 0.012;

  static supported(): boolean {
    return !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';
  }

  async enable(): Promise<void> {
    if (this.enabled) return;
    const { ctx } = requireCore();
    if (!this.moduleLoaded) {
      const url = new URL(`${import.meta.env.BASE_URL}worklets/onset-processor.js`, document.baseURI).href;
      await ctx.audioWorklet.addModule(url);
      this.moduleLoaded = true;
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const track = this.stream.getAudioTracks()[0];
    const reported = (track?.getSettings() as MediaTrackSettings & { latency?: number }).latency;
    if (typeof reported === 'number' && reported > 0 && reported < 0.5) this.inputLatency = reported;

    this.source = ctx.createMediaStreamSource(this.stream);
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 70;
    this.lp1 = ctx.createBiquadFilter();
    this.lp1.type = 'lowpass';
    this.lp1.frequency.value = 1200;
    this.lp2 = ctx.createBiquadFilter();
    this.lp2.type = 'lowpass';
    this.lp2.frequency.value = 1200;
    this.node = new AudioWorkletNode(ctx, 'phaselock-onset', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.node.port.onmessage = (e: MessageEvent) => this.onMessage(e.data);
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(ctx.destination);
    this.wire();
    this.setSensitivity(inputSettings.micSensitivity);
    this.enabled = true;
  }

  disable(): void {
    this.enabled = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    for (const n of [this.source, this.hp, this.lp1, this.lp2, this.node, this.sink]) {
      try {
        n?.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.stream = null;
    this.source = null;
    this.node = null;
    this.level = 0;
  }

  setSensitivity(v: number): void {
    inputSettings.micSensitivity = v;
    saveInputSettings();
    this.node?.port.postMessage({ sensitivity: v });
  }

  setSpeakerSafe(on: boolean): void {
    inputSettings.speakerSafe = on;
    saveInputSettings();
    if (this.enabled) this.wire();
  }

  /** Round-trip latency to subtract from detected onsets, seconds. */
  latency(): number {
    if (inputSettings.micLatencyMs >= 0) return inputSettings.micLatencyMs / 1000;
    return outputLatency() + this.inputLatency;
  }

  /**
   * Loopback calibration (speakers, not headphones): play six knocks, listen for them, and take
   * the median delay as the round-trip latency. Returns milliseconds or null if not heard.
   */
  async calibrate(): Promise<number | null> {
    if (!this.enabled) await this.enable();
    const core = requireCore();
    const t0 = core.ctx.currentTime + 0.3;
    const clicks: number[] = [];
    for (let k = 0; k < 6; k++) {
      const t = t0 + k * 0.45;
      clicks.push(t);
      playVoice(core, 'knock', t, { dest: core.master, gain: 1, accent: true });
    }
    this.calibrating = [];
    await new Promise((r) => window.setTimeout(r, 3300));
    const onsets = this.calibrating;
    this.calibrating = null;
    const delays: number[] = [];
    for (const m of clicks) {
      const hit = onsets.find((o) => o > m + 0.002 && o < m + 0.4);
      if (hit !== undefined) delays.push(hit - m);
    }
    if (delays.length < 4) return null;
    const ms = Math.round(median(delays) * 1000);
    inputSettings.micLatencyMs = ms;
    saveInputSettings();
    return ms;
  }

  private wire(): void {
    if (!this.source || !this.hp || !this.lp1 || !this.lp2 || !this.node || !this.sink) return;
    for (const n of [this.source, this.hp, this.lp1, this.lp2]) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.source.connect(this.hp);
    if (inputSettings.speakerSafe) {
      this.hp.connect(this.lp1);
      this.lp1.connect(this.lp2);
      this.lp2.connect(this.node);
    } else {
      this.hp.connect(this.node);
    }
    try {
      this.node.disconnect();
    } catch {
      /* ignore */
    }
    this.node.connect(this.sink);
  }

  private onMessage(d: { type: string; time?: number; strength?: number; rms?: number }): void {
    if (d.type === 'level' && typeof d.rms === 'number') {
      this.level = d.rms;
      return;
    }
    if (d.type === 'onset' && typeof d.time === 'number') {
      if (this.calibrating) {
        this.calibrating.push(d.time);
        return;
      }
      tapAtContext(d.time - this.latency(), 'mic', d.strength ?? 1);
    }
  }
}

export const mic = new Mic();
