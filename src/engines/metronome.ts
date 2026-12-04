import { LOOKAHEAD, onTick } from '../audio/clock';
import { createBus, getCore, retireBus } from '../audio/core';
import { METRONOME_VOICES, playVoice, type VoiceId } from '../audio/voices';
import { ColoredNoise } from '../dsp/noise';
import { clamp } from '../dsp/stats';
import {
  DEFAULT_GHOST,
  ResonantModel,
  type BeatPlan,
  type GhostResult,
  type ProgramPhase,
  type TapMatch,
} from './resonant';

/**
 * The pulse host. One scheduler, three timing engines:
 *   GRID      every pulse exactly on the grid
 *   ORGANIC   every pulse displaced from the grid by σ·η[k], η = unit 1/f^β noise (anchored, no drift)
 *   RESONANT  beat times planned by the adaptive phase/period-correction model
 */

export type EngineKind = 'grid' | 'organic' | 'resonant';

export interface MetronomeSettings {
  bpm: number;
  beats: number;
  subdivision: number;
  /** per-beat level: 0 silent, 1 soft, 2 normal, 3 accent */
  accents: number[];
  sound: VoiceId;
  volume: number;
  subVolume: number;
  engine: EngineKind;
  humanity: number;
  color: number;
  leadership: number;
  pocketMs: number;
  ghostBars: number;
  hideInGhost: boolean;
}

export const MAX_SIGMA_MS = 30;

export const DEFAULT_METRONOME: MetronomeSettings = {
  bpm: 100,
  beats: 4,
  subdivision: 1,
  accents: [3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  sound: 'tick',
  volume: 0.85,
  subVolume: 0.6,
  engine: 'grid',
  humanity: 0.6,
  color: 1,
  leadership: 0.5,
  pocketMs: 0,
  ghostBars: 8,
  hideInGhost: true,
};

/** Settings come from localStorage: clamp every field into its legal range. */
export function sanitizeMetronome(s: MetronomeSettings): MetronomeSettings {
  const d = DEFAULT_METRONOME;
  const n = (v: number, lo: number, hi: number, f: number) => (Number.isFinite(v) ? clamp(v, lo, hi) : f);
  const accents = d.accents.map((def, i) => {
    const v = s.accents?.[i];
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3 ? v : def;
  });
  return {
    bpm: n(s.bpm, 30, 260, d.bpm),
    beats: Math.round(n(s.beats, 1, 12, d.beats)),
    subdivision: Math.round(n(s.subdivision, 1, 4, d.subdivision)),
    accents,
    sound: METRONOME_VOICE_SET.has(s.sound) ? s.sound : d.sound,
    volume: n(s.volume, 0, 1, d.volume),
    subVolume: n(s.subVolume, 0, 1, d.subVolume),
    engine: s.engine === 'grid' || s.engine === 'organic' || s.engine === 'resonant' ? s.engine : d.engine,
    humanity: n(s.humanity, 0, 1, d.humanity),
    color: n(s.color, 0, 2, d.color),
    leadership: n(s.leadership, 0, 1, d.leadership),
    pocketMs: n(s.pocketMs, -40, 40, d.pocketMs),
    ghostBars: [4, 8, 16].includes(s.ghostBars) ? s.ghostBars : d.ghostBars,
    hideInGhost: typeof s.hideInGhost === 'boolean' ? s.hideInGhost : d.hideInGhost,
  };
}

const METRONOME_VOICE_SET = new Set<string>(METRONOME_VOICES);

export interface Pulse {
  time: number;
  grid: number;
  beatCount: number;
  sub: number;
  subs: number;
  inBar: number;
  level: number;
  dev: number;
  gain: number;
  period: number;
  phase: ProgramPhase;
}

type Listener = () => void;

const KEEP_PULSES = 384;

export class Metronome {
  readonly s: MetronomeSettings;
  readonly model = new ResonantModel();
  readonly noise = new ColoredNoise(4096);
  readonly pulses: Pulse[] = [];
  running = false;
  /** true while a ghost test was requested and is under way */
  programActive = false;

  private bus: GainNode | null = null;
  private beat: BeatPlan | null = null;
  private beatCount = 0;
  private sub = 0;
  private pulseCounter = 0;
  private modelSynced = false;
  private pendingGhost = false;
  private summon: number[] = [];
  private listeners = new Set<Listener>();

  constructor(settings: MetronomeSettings) {
    this.s = settings;
    onTick((now) => this.tick(now));
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get period(): number {
    return 60 / this.s.bpm;
  }

  /** The machine's current live tempo (moves in Resonant mode). */
  get liveBpm(): number {
    return this.beat ? 60 / this.beat.period : this.s.bpm;
  }

  start(opts: { at?: number; ghost?: boolean } = {}): void {
    const core = getCore();
    if (!core) return;
    retireBus(this.bus);
    this.bus = createBus(this.s.volume);
    const at = Math.max(opts.at ?? core.ctx.currentTime + 0.12, core.ctx.currentTime + 0.03);
    this.syncModelParams();
    const ghost = opts.ghost ? { ...DEFAULT_GHOST, ghostBars: this.s.ghostBars } : null;
    this.beat = this.model.reset(at, this.period, ghost);
    this.modelSynced = true;
    this.programActive = !!ghost;
    this.pendingGhost = false;
    this.beatCount = 0;
    this.sub = 0;
    this.pulseCounter = 0;
    this.pulses.length = 0;
    this.running = true;
    this.emit();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    retireBus(this.bus);
    this.bus = null;
    this.model.cancelProgram();
    this.programActive = false;
    this.pendingGhost = false;
    this.emit();
  }

  toggle(): void {
    if (this.running) this.stop();
    else this.start();
  }

  /** Begin a ghost test; seamless if already running (starts on the next beat). */
  startGhostTest(): void {
    this.s.engine = 'resonant';
    if (!this.running) {
      this.start({ ghost: true });
      return;
    }
    this.pendingGhost = true;
    this.programActive = true;
    this.emit();
  }

  cancelGhostTest(): void {
    this.model.cancelProgram();
    this.programActive = false;
    this.pendingGhost = false;
    this.emit();
  }

  setVolume(v: number): void {
    this.s.volume = v;
    const core = getCore();
    if (this.bus && core) this.bus.gain.setTargetAtTime(v, core.ctx.currentTime, 0.02);
  }

  /** Feed a tap into the resonant model (only meaningful while running in Resonant mode). */
  tap(time: number): TapMatch | null {
    if (!this.running || this.s.engine !== 'resonant') return null;
    if (!this.modelSynced) return null;
    return this.model.addTap(time);
  }

  /**
   * "Summoning": while stopped in Resonant mode, four steady taps set the tempo and start the
   * machine exactly where your fifth tap is expected.
   */
  summonTap(time: number): { count: number; started: boolean } {
    const last = this.summon[this.summon.length - 1];
    if (last !== undefined && (time - last > 2.2 || time - last < 0.18)) {
      if (time - last > 2.2) this.summon = [];
      else return { count: this.summon.length, started: false };
    }
    this.summon.push(time);
    if (this.summon.length > 4) this.summon.shift();
    if (this.summon.length < 4) return { count: this.summon.length, started: false };
    const iois = [this.summon[1] - this.summon[0], this.summon[2] - this.summon[1], this.summon[3] - this.summon[2]];
    const m = (iois[0] + iois[1] + iois[2]) / 3;
    const steady = iois.every((x) => Math.abs(x - m) < 0.14 * m);
    if (!steady || m < 0.23 || m > 1.6) {
      this.summon = this.summon.slice(-1);
      return { count: 1, started: false };
    }
    this.s.bpm = Math.round(clamp(60 / m, 30, 260) * 10) / 10;
    const core = getCore();
    let at = this.summon[3] + m;
    if (core) while (at < core.ctx.currentTime + 0.03) at += m;
    this.summon = [];
    this.start({ at });
    return { count: 4, started: true };
  }

  takeResult(now: number): GhostResult | null {
    const r = this.model.takeResult(now);
    if (r && this.programActive) {
      this.programActive = false;
      this.emit();
    }
    return r;
  }

  takeAbort(): boolean {
    const a = this.model.takeAbort();
    if (a) {
      this.programActive = false;
      this.emit();
    }
    return a;
  }

  /** The pulse sounding at `now` (audible time), and the next one, for visuals. */
  around(now: number): { prev: Pulse | null; next: Pulse | null } {
    let prev: Pulse | null = null;
    let next: Pulse | null = null;
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      if (p.time <= now) {
        prev = p;
        next = this.pulses[i + 1] ?? null;
        break;
      }
      next = p;
    }
    return { prev, next };
  }

  private syncModelParams(): void {
    this.model.beatsPerBar = this.s.beats;
    this.model.leadership = this.s.leadership;
    this.model.pocket = this.s.pocketMs / 1000;
  }

  private tick(now: number): void {
    if (!this.running || !this.beat) return;
    const horizon = now + LOOKAHEAD;
    const subs = Math.max(1, Math.round(this.s.subdivision));
    if (this.sub >= subs) {
      // Subdivision was reduced mid-beat.
      this.sub = 0;
      this.advanceBeat();
    }
    for (let guard = 0; guard < 96; guard++) {
      const b = this.beat;
      const grid = b.time + (this.sub * b.period) / subs;
      let dev = 0;
      if (this.s.engine === 'organic' && this.s.humanity > 0) {
        const series = this.noise.series(this.s.color);
        const sigma = (this.s.humanity * MAX_SIGMA_MS) / 1000;
        const lim = (0.4 * b.period) / subs;
        dev = clamp(sigma * series[this.pulseCounter % series.length], -lim, lim);
      }
      const t = grid + dev;
      if (t >= horizon) break;
      this.emitPulse(b, grid, t, dev, subs);
      this.pulseCounter++;
      this.sub++;
      if (this.sub >= subs) {
        this.sub = 0;
        this.advanceBeat();
      }
    }
  }

  private advanceBeat(): void {
    const b = this.beat;
    if (!b) return;
    this.beatCount++;
    if (this.s.engine === 'resonant') {
      this.syncModelParams();
      if (this.pendingGhost || !this.modelSynced) {
        const ghost = this.pendingGhost ? { ...DEFAULT_GHOST, ghostBars: this.s.ghostBars } : null;
        this.beat = this.model.reset(b.time + b.period, this.pendingGhost ? this.period : b.period, ghost);
        if (this.pendingGhost) this.beatCount = 0;
        this.pendingGhost = false;
        this.modelSynced = true;
        return;
      }
      if (!this.model.inProgram) this.model.targetPeriod = this.period;
      this.beat = this.model.next();
    } else {
      this.modelSynced = false;
      this.beat = { index: b.index + 1, time: b.time + b.period, period: this.period, phase: 'free', gain: 1 };
    }
  }

  private emitPulse(b: BeatPlan, grid: number, t: number, dev: number, subs: number): void {
    const inBar = this.beatCount % Math.max(1, this.s.beats);
    const beatLevel = this.s.accents[inBar] ?? 2;
    const isBeat = this.sub === 0;
    const level = isBeat ? beatLevel : beatLevel === 0 ? 0 : 1;
    const pulse: Pulse = {
      time: t,
      grid,
      beatCount: this.beatCount,
      sub: this.sub,
      subs,
      inBar,
      level,
      dev,
      gain: b.gain,
      period: b.period,
      phase: b.phase,
    };
    this.pulses.push(pulse);
    if (this.pulses.length > KEEP_PULSES) this.pulses.splice(0, this.pulses.length - KEEP_PULSES);

    const core = getCore();
    if (!core || !this.bus || level === 0 || b.gain <= 0.001) return;
    const vol = level === 3 ? 1 : level === 2 ? 0.78 : isBeat ? 0.5 : 0.6 * this.s.subVolume;
    if (vol <= 0.001) return;
    playVoice(core, this.s.sound, t, {
      dest: this.bus,
      gain: vol * b.gain,
      accent: level === 3,
      soft: !isBeat || level === 1,
      alt: this.beatCount % 2 === 1,
    });
  }
}
