import { clamp, linreg, mean, std } from '../dsp/stats';

/**
 * RESONANT PULSE — an adaptive metronome built on the linear phase- and period-correction models
 * used in sensorimotor-synchronisation research (Vorberg & Wing 1996; Repp 2005; Repp & Keller 2008).
 *
 *   e      = A[n] − pocket                     (asynchrony relative to where you intend to play)
 *   m[n+1] = m[n] + T[n] + α·e                 (phase correction: move the next click toward you)
 *   T[n+1] = T[n] + β·e + κ·(T* − T[n])        (period correction + gentle pull back to the target tempo)
 *
 * "Leadership" L ∈ [0,1] slides between a rigid metronome (L = 0, machine leads) and a pure follower
 * (L = 1, you lead). For a steady tapper the loop is stable whenever 0 < β < α < 2.
 */

export type ProgramPhase = 'free' | 'countin' | 'sync' | 'fade' | 'ghost' | 'reveal';

export interface BeatPlan {
  index: number;
  time: number;
  period: number;
  phase: ProgramPhase;
  /** loudness multiplier for this beat (fades in the ghost test) */
  gain: number;
}

export interface TapMatch {
  time: number;
  beatIndex: number;
  /** tap time − beat time, seconds (negative = early) */
  asyn: number;
  period: number;
  phase: ProgramPhase;
}

export interface GhostConfig {
  countInBars: number;
  syncBars: number;
  fadeBars: number;
  ghostBars: number;
  revealBars: number;
  minSyncTaps: number;
}

export const DEFAULT_GHOST: GhostConfig = {
  countInBars: 1,
  syncBars: 3,
  fadeBars: 2,
  ghostBars: 8,
  revealBars: 2,
  minSyncTaps: 6,
};

export type Rating = 'CLOCKWORK' | 'STEADY HAND' | 'WANDERING SPIRIT' | 'POSSESSED';

export interface GhostResult {
  refBpm: number;
  yourBpm: number;
  /** positive = you rushed (played faster than the ghost pulse) */
  driftPct: number;
  /** fitted offset at the final ghost beat, ms (positive = behind / late) */
  endOffsetMs: number;
  meanAsynMs: number;
  ioiSdMs: number;
  taps: number;
  beats: number;
  missed: number;
  series: { k: number; asynMs: number }[];
  rating: Rating;
  summary: string;
  date: number;
}

export interface Gains {
  alpha: number;
  beta: number;
  kappa: number;
}

export function gainsFor(leadership: number): Gains {
  const L = clamp(leadership, 0, 1);
  return { alpha: 0.65 * L, beta: 0.12 * L, kappa: 0.06 * (1 - L) * (1 - L) };
}

interface ProgramState {
  cfg: GhostConfig;
  phase: ProgramPhase;
  phaseStart: number;
  ghostPeriod: number;
  ghostStartTime: number;
  ghostStartIndex: number;
  revealTime: number;
  revealIndex: number;
}

const MAX_KEEP = 512;

export class ResonantModel {
  leadership = 0.5;
  /** intended asynchrony in seconds (+ = lay back behind the click) */
  pocket = 0;
  targetPeriod = 0.5;
  beatsPerBar = 4;

  readonly beats: BeatPlan[] = [];
  readonly taps: number[] = [];
  readonly matches: TapMatch[] = [];

  private consumedUpTo = -1;
  private program: ProgramState | null = null;
  private result: GhostResult | null = null;
  private resultReadyAt = Infinity;
  private resultTaken = false;
  private aborted = false;

  /** Start a fresh run. Returns the first beat. */
  reset(time: number, targetPeriod: number, ghost: GhostConfig | null = null): BeatPlan {
    this.beats.length = 0;
    this.taps.length = 0;
    this.matches.length = 0;
    this.consumedUpTo = -1;
    this.targetPeriod = targetPeriod;
    this.result = null;
    this.resultTaken = false;
    this.resultReadyAt = Infinity;
    this.aborted = false;
    this.program = ghost
      ? {
          cfg: ghost,
          phase: 'countin',
          phaseStart: 0,
          ghostPeriod: targetPeriod,
          ghostStartTime: 0,
          ghostStartIndex: 0,
          revealTime: 0,
          revealIndex: 0,
        }
      : null;
    const first: BeatPlan = {
      index: 0,
      time,
      period: targetPeriod,
      phase: this.program ? 'countin' : 'free',
      gain: 1,
    };
    this.beats.push(first);
    return first;
  }

  get lastBeat(): BeatPlan | undefined {
    return this.beats[this.beats.length - 1];
  }

  get phase(): ProgramPhase {
    return this.program?.phase ?? 'free';
  }

  /** A ghost test is running (count-in through reveal). */
  get inProgram(): boolean {
    return this.program !== null && this.program.phase !== 'free';
  }

  /** True once if the ghost test was abandoned because no taps were heard. */
  takeAbort(): boolean {
    const a = this.aborted;
    this.aborted = false;
    return a;
  }

  cancelProgram(): void {
    this.program = null;
  }

  /** Plan the beat after the last planned one. */
  next(): BeatPlan {
    const prev = this.lastBeat;
    if (!prev) throw new Error('ResonantModel.next() before reset()');
    const index = prev.index + 1;
    const phase = this.advanceProgram(index, prev);

    let time = prev.time + prev.period;
    let period = prev.period;
    let gain = 1;

    const p = this.program;
    if (phase === 'countin') {
      period = this.targetPeriod;
    } else if (phase === 'fade' || phase === 'ghost' || phase === 'reveal') {
      period = p ? p.ghostPeriod : prev.period;
      if (phase === 'fade' && p) {
        const fadeBeats = p.cfg.fadeBars * this.beatsPerBar;
        const j = index - p.phaseStart;
        const lin = 1 - (j + 1) / (fadeBeats + 1);
        gain = lin * lin;
      } else if (phase === 'ghost') {
        gain = 0;
      }
      // Rigid: still consume asynchronies so they don't pile up for later.
      this.consumeAsynchrony(prev.index);
    } else {
      const L = phase === 'sync' ? 0.6 : this.leadership;
      const g = gainsFor(L);
      const a = this.consumeAsynchrony(prev.index);
      if (a !== null) {
        const e = clamp(a - this.pocket, -0.3 * prev.period, 0.3 * prev.period);
        time += g.alpha * e;
        period += g.beta * e;
      }
      period += g.kappa * (this.targetPeriod - period);
      period = clamp(period, Math.max(0.2, this.targetPeriod * 0.6), Math.min(2.5, this.targetPeriod * 1.6));
    }

    const beat: BeatPlan = { index, time, period, phase, gain };
    this.beats.push(beat);
    if (this.beats.length > MAX_KEEP) this.beats.splice(0, this.beats.length - MAX_KEEP);

    if (p && phase === 'ghost' && index === p.ghostStartIndex) p.ghostStartTime = time;
    if (p && phase === 'reveal' && index === p.revealIndex) {
      p.revealTime = time;
      this.resultReadyAt = time + 0.2 * period;
    }
    return beat;
  }

  /** Register a tap (already converted to audible context time). Returns the match for display. */
  addTap(time: number): TapMatch | null {
    this.taps.push(time);
    if (this.taps.length > MAX_KEEP) this.taps.splice(0, this.taps.length - MAX_KEEP);
    const last = this.lastBeat;
    if (!last) return null;

    let best: BeatPlan | null = null;
    let bestD = Infinity;
    for (let i = this.beats.length - 1; i >= 0 && i >= this.beats.length - 8; i--) {
      const b = this.beats[i];
      const d = Math.abs(time - b.time);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    // The beat after the last planned one may not be scheduled yet; match against its prediction.
    const predicted: BeatPlan = {
      index: last.index + 1,
      time: last.time + last.period,
      period: last.period,
      phase: last.phase,
      gain: last.gain,
    };
    if (Math.abs(time - predicted.time) < bestD) {
      best = predicted;
      bestD = Math.abs(time - predicted.time);
    }
    if (!best || bestD > 0.45 * best.period) return null;
    const m: TapMatch = {
      time,
      beatIndex: best.index,
      asyn: time - best.time,
      period: best.period,
      phase: best.phase,
    };
    this.matches.push(m);
    if (this.matches.length > MAX_KEEP) this.matches.splice(0, this.matches.length - MAX_KEEP);
    return m;
  }

  /** The ghost-test result, once the reveal beat has been heard. Returned exactly once. */
  takeResult(now: number): GhostResult | null {
    if (this.resultTaken || now < this.resultReadyAt) return null;
    const p = this.program;
    if (!this.result && p) {
      const nBeats = p.cfg.ghostBars * this.beatsPerBar;
      const cutoff = p.ghostStartTime + (nBeats - 0.25) * p.ghostPeriod;
      const taps = this.taps.filter((t) => t >= p.ghostStartTime - 0.5 * p.ghostPeriod && t < cutoff);
      this.result = analyzeGhost(taps, p.ghostStartTime, p.ghostPeriod, nBeats);
    }
    if (!this.result) {
      // No usable taps during the ghost phase.
      this.resultTaken = true;
      return null;
    }
    this.resultTaken = true;
    return this.result;
  }

  /** Nearest-tap asynchrony for a planned beat, recomputed against its actual time. */
  private asynchronyFor(beatIndex: number): number | null {
    const beat = this.findBeat(beatIndex);
    if (!beat) return null;
    let best: number | null = null;
    for (let i = this.matches.length - 1; i >= 0; i--) {
      const m = this.matches[i];
      if (m.beatIndex < beatIndex - 1) break;
      if (m.beatIndex !== beatIndex) continue;
      const a = m.time - beat.time;
      if (best === null || Math.abs(a) < Math.abs(best)) best = a;
    }
    return best;
  }

  private consumeAsynchrony(upTo: number): number | null {
    for (let idx = upTo; idx > this.consumedUpTo && idx >= upTo - 1; idx--) {
      const a = this.asynchronyFor(idx);
      if (a !== null) {
        this.consumedUpTo = idx;
        return a;
      }
    }
    return null;
  }

  private findBeat(index: number): BeatPlan | undefined {
    for (let i = this.beats.length - 1; i >= 0; i--) {
      if (this.beats[i].index === index) return this.beats[i];
      if (this.beats[i].index < index) break;
    }
    return undefined;
  }

  private tapsInRange(fromIndex: number, toIndex: number): number {
    let n = 0;
    for (const m of this.matches) if (m.beatIndex >= fromIndex && m.beatIndex < toIndex) n++;
    return n;
  }

  /** Program state machine. Transitions happen on bar lines. */
  private advanceProgram(index: number, prev: BeatPlan): ProgramPhase {
    const p = this.program;
    if (!p) return 'free';
    const bpb = this.beatsPerBar;
    const inPhase = index - p.phaseStart;
    const onBar = inPhase % bpb === 0;
    const enter = (phase: ProgramPhase) => {
      p.phase = phase;
      p.phaseStart = index;
    };
    switch (p.phase) {
      case 'countin':
        if (inPhase >= p.cfg.countInBars * bpb) enter('sync');
        break;
      case 'sync': {
        if (!onBar) break;
        const total = this.tapsInRange(p.phaseStart, index);
        const recent = this.tapsInRange(index - bpb, index);
        if (inPhase >= p.cfg.syncBars * bpb && total >= p.cfg.minSyncTaps && recent >= Math.min(3, bpb)) {
          p.ghostPeriod = prev.period;
          enter('fade');
        } else if (inPhase >= p.cfg.syncBars * bpb * 4) {
          // Nobody is tapping: give up gracefully.
          this.program = null;
          this.aborted = true;
          return 'free';
        }
        break;
      }
      case 'fade':
        if (inPhase >= p.cfg.fadeBars * bpb) {
          enter('ghost');
          p.ghostStartIndex = index;
        }
        break;
      case 'ghost':
        if (inPhase >= p.cfg.ghostBars * bpb) {
          enter('reveal');
          p.revealIndex = index;
        }
        break;
      case 'reveal':
        if (inPhase >= p.cfg.revealBars * bpb) {
          // Keep the program object for the pending result, but hand control back.
          p.phase = 'free';
          p.phaseStart = index;
          this.targetPeriod = p.ghostPeriod;
          return 'free';
        }
        break;
      case 'free':
        return 'free';
    }
    return p.phase;
  }
}

/**
 * Analyse taps made while the metronome was silent.
 * Taps are indexed sequentially (robust to drift and missed beats), then a line is fitted:
 * τ_k ≈ a + P·k. Your tempo is 60/P; drift compares it with the ghost tempo 60/T.
 */
export function analyzeGhost(tapTimes: readonly number[], t0: number, T: number, nBeats: number): GhostResult | null {
  const taps = tapTimes.slice().sort((a, b) => a - b);
  const ks: number[] = [];
  const ts: number[] = [];
  for (const t of taps) {
    if (ks.length === 0) {
      const k0 = Math.max(0, Math.round((t - t0) / T));
      if (k0 >= nBeats) break;
      ks.push(k0);
      ts.push(t);
      continue;
    }
    const gap = t - ts[ts.length - 1];
    if (gap < 0.5 * T) continue; // double tap / flam: ignore
    const k = ks[ks.length - 1] + Math.max(1, Math.round(gap / T));
    if (k >= nBeats + 2) break;
    ks.push(k);
    ts.push(t);
  }
  if (ks.length < 4) return null;

  const fit = linreg(ks, ts);
  const P = fit.slope > 0 ? fit.slope : T;
  const refBpm = 60 / T;
  const yourBpm = 60 / P;
  const driftPct = (T / P - 1) * 100;
  const series = ks.map((k, i) => ({ k, asynMs: (ts[i] - (t0 + k * T)) * 1000 }));
  const kLast = nBeats - 1;
  const endOffsetMs = (fit.intercept + P * kLast - (t0 + kLast * T)) * 1000;
  const intervals: number[] = [];
  for (let i = 1; i < ks.length; i++) intervals.push((ts[i] - ts[i - 1]) / (ks[i] - ks[i - 1]));
  const ioiSdMs = std(intervals, 1) * 1000;
  const span = ks[ks.length - 1] - ks[0] + 1;
  const missed = Math.max(0, span - ks.length);
  const rating = rate(driftPct);
  return {
    refBpm,
    yourBpm,
    driftPct,
    endOffsetMs,
    meanAsynMs: mean(series.map((s) => s.asynMs)),
    ioiSdMs,
    taps: ks.length,
    beats: nBeats,
    missed,
    series,
    rating,
    summary: summarize(driftPct, endOffsetMs, yourBpm, nBeats),
    date: Date.now(),
  };
}

/** Rated on tempo drift: the quantity a musician can actually feel and practise. */
export function rate(driftPct: number): Rating {
  const d = Math.abs(driftPct);
  if (d < 1) return 'CLOCKWORK';
  if (d < 2.5) return 'STEADY HAND';
  if (d < 5) return 'WANDERING SPIRIT';
  return 'POSSESSED';
}

function summarize(driftPct: number, endOffsetMs: number, yourBpm: number, nBeats: number): string {
  const dir = driftPct > 0.4 ? 'rushed' : driftPct < -0.4 ? 'dragged' : 'held the tempo';
  const sign = driftPct >= 0 ? '+' : '−';
  const tempo =
    dir === 'held the tempo'
      ? `you held the tempo (${yourBpm.toFixed(1)} BPM, ${sign}${Math.abs(driftPct).toFixed(1)}%)`
      : `you ${dir} to ${yourBpm.toFixed(1)} BPM (${sign}${Math.abs(driftPct).toFixed(1)}%)`;
  const off = Math.round(Math.abs(endOffsetMs));
  const where = off < 8 ? 'right on the ghost pulse' : `${off} ms ${endOffsetMs < 0 ? 'ahead of' : 'behind'} the ghost pulse`;
  return `Across ${nBeats} silent beats ${tempo}, finishing ${where}.`;
}

/** Rolling statistics over recent matched taps, for live read-outs. */
export interface LiveStats {
  count: number;
  lastMs: number;
  meanMs: number;
  sdMs: number;
  /** circular consistency R (1 = every tap at the same phase) */
  consistency: number;
  /** tempo estimated from your recent inter-tap intervals */
  yourBpm: number | null;
  locked: boolean;
}

export function liveStats(matches: readonly TapMatch[], pocketMs: number, window = 12): LiveStats {
  const recent = matches.slice(-window);
  if (recent.length === 0) {
    return { count: 0, lastMs: 0, meanMs: 0, sdMs: 0, consistency: 0, yourBpm: null, locked: false };
  }
  const as = recent.map((m) => m.asyn * 1000);
  let c = 0;
  let s = 0;
  for (const m of recent) {
    const th = (2 * Math.PI * m.asyn) / m.period;
    c += Math.cos(th);
    s += Math.sin(th);
  }
  const consistency = Math.hypot(c, s) / recent.length;
  const per: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const db = recent[i].beatIndex - recent[i - 1].beatIndex;
    if (db >= 1 && db <= 2) per.push((recent[i].time - recent[i - 1].time) / db);
  }
  const yourBpm = per.length >= 2 ? 60 / mean(per.slice(-6)) : null;
  const meanMs = mean(as);
  const sdMs = std(as, as.length > 1 ? 1 : 0);
  const locked = recent.length >= 6 && Math.abs(meanMs - pocketMs) < 18 && sdMs < 28;
  return { count: matches.length, lastMs: as[as.length - 1], meanMs, sdMs, consistency, yourBpm, locked };
}
