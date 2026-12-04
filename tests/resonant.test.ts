import { describe, expect, it } from 'vitest';
import { analyzeGhost, gainsFor, liveStats, ResonantModel, type BeatPlan } from '../src/engines/resonant';

const LOOKAHEAD = 0.15;

/** Drive the model the way the scheduler does: taps known up to "now" are delivered before each plan. */
function run(model: ResonantModel, first: BeatPlan, taps: number[], beats: number): BeatPlan[] {
  const out = [first];
  let beat = first;
  let ti = 0;
  for (let i = 0; i < beats; i++) {
    const now = beat.time + beat.period - LOOKAHEAD;
    while (ti < taps.length && taps[ti] <= now) model.addTap(taps[ti++]);
    beat = model.next();
    out.push(beat);
  }
  return out;
}

describe('gainsFor', () => {
  it('is rigid when the machine leads and a stable follower when you lead', () => {
    expect(gainsFor(0)).toEqual({ alpha: 0, beta: 0, kappa: 0.06 });
    const g = gainsFor(1);
    expect(g.kappa).toBe(0);
    expect(g.beta).toBeGreaterThan(0);
    expect(g.beta).toBeLessThan(g.alpha); // stability condition 0 < β < α < 2
    expect(g.alpha).toBeLessThan(2);
  });
});

describe('ResonantModel', () => {
  it('stays perfectly rigid when the machine leads (L = 0)', () => {
    const m = new ResonantModel();
    m.leadership = 0;
    const first = m.reset(0, 0.5);
    const taps = Array.from({ length: 40 }, (_, k) => 0.04 + k * 0.47);
    const beats = run(m, first, taps, 30);
    beats.forEach((b, k) => expect(b.time).toBeCloseTo(k * 0.5, 9));
  });

  it('follows a steady drummer who leads (L = 1): tempo and phase converge', () => {
    const m = new ResonantModel();
    m.leadership = 1;
    const first = m.reset(0, 0.5);
    const P = 0.46; // ~130 BPM while the target is 120
    const taps = Array.from({ length: 120 }, (_, k) => 0.03 + k * P);
    const beats = run(m, first, taps, 80);
    const last = beats[beats.length - 1];
    expect(Math.abs(last.period - P)).toBeLessThan(0.002);
    const nearest = taps.reduce((best, t) => (Math.abs(t - last.time) < Math.abs(best - last.time) ? t : best));
    expect(Math.abs(nearest - last.time)).toBeLessThan(0.006);
  });

  it('meets you part-way in the middle (L = 0.5)', () => {
    const m = new ResonantModel();
    m.leadership = 0.5;
    const first = m.reset(0, 0.5);
    const P = 0.46;
    const taps = Array.from({ length: 200 }, (_, k) => k * P);
    const beats = run(m, first, taps, 150);
    const T = beats[beats.length - 1].period;
    expect(T).toBeLessThan(0.5);
    expect(T).toBeGreaterThan(P - 0.001);
  });

  it('does not correct taps that sit exactly in the requested pocket', () => {
    const m = new ResonantModel();
    m.leadership = 1;
    m.pocket = 0.02;
    const first = m.reset(0, 0.5);
    const taps = Array.from({ length: 40 }, (_, k) => 0.02 + k * 0.5);
    const beats = run(m, first, taps, 30);
    beats.forEach((b, k) => expect(b.time).toBeCloseTo(k * 0.5, 9));
  });

  it('runs the ghost test: count-in, sync, fade, silence, reveal, then reports drift', () => {
    const m = new ResonantModel();
    m.beatsPerBar = 4;
    const first = m.reset(0, 0.5, {
      countInBars: 1,
      syncBars: 3,
      fadeBars: 2,
      ghostBars: 8,
      revealBars: 2,
      minSyncTaps: 6,
    });
    // Perfect taps until the ghost starts at beat 24 (t = 12 s), then the drummer rushes to P = 0.49.
    const taps: number[] = [];
    for (let k = 0; k < 24; k++) taps.push(k * 0.5);
    for (let j = 0; j < 40; j++) taps.push(12 + j * 0.49);
    const beats = run(m, first, taps, 66);

    const phaseAt = (i: number) => beats[i].phase;
    expect(phaseAt(0)).toBe('countin');
    expect(phaseAt(4)).toBe('sync');
    expect(phaseAt(16)).toBe('fade');
    expect(phaseAt(24)).toBe('ghost');
    expect(phaseAt(56)).toBe('reveal');
    expect(phaseAt(63)).toBe('reveal');
    expect(phaseAt(64)).toBe('free');

    // Fade is monotonic and silent during the ghost phase.
    for (let i = 17; i < 24; i++) expect(beats[i].gain).toBeLessThan(beats[i - 1].gain);
    for (let i = 24; i < 56; i++) expect(beats[i].gain).toBe(0);
    expect(beats[56].gain).toBe(1);

    expect(m.takeResult(beats[56].time - 0.01)).toBeNull();
    const r = m.takeResult(beats[56].time + 0.5);
    expect(r).not.toBeNull();
    expect(r!.driftPct).toBeCloseTo((0.5 / 0.49 - 1) * 100, 1);
    expect(r!.yourBpm).toBeCloseTo(60 / 0.49, 1);
    expect(r!.rating).toBe('STEADY HAND');
    expect(r!.summary).toMatch(/rushed/);
    expect(m.takeResult(beats[56].time + 1)).toBeNull(); // only once
  });

  it('abandons the ghost test if nobody taps', () => {
    const m = new ResonantModel();
    const first = m.reset(0, 0.5, {
      countInBars: 1,
      syncBars: 1,
      fadeBars: 1,
      ghostBars: 2,
      revealBars: 1,
      minSyncTaps: 6,
    });
    const beats = run(m, first, [], 40);
    expect(beats[beats.length - 1].phase).toBe('free');
    expect(m.takeAbort()).toBe(true);
  });
});

describe('analyzeGhost', () => {
  it('measures a dragging drummer and tolerates missed beats and flams', () => {
    const T = 0.5;
    const P = 0.52;
    const taps: number[] = [];
    for (let k = 0; k < 32; k++) {
      if (k === 7 || k === 19) continue; // missed beats
      taps.push(0.01 + k * P);
      if (k === 10) taps.push(0.01 + k * P + 0.03); // flam
    }
    const r = analyzeGhost(taps, 0, T, 32)!;
    expect(r.driftPct).toBeCloseTo((T / P - 1) * 100, 1);
    expect(r.missed).toBe(2);
    expect(r.taps).toBe(30);
    expect(r.endOffsetMs).toBeGreaterThan(0); // behind
    expect(r.summary).toMatch(/dragged/);
    expect(r.rating).toBe('WANDERING SPIRIT');
  });

  it('needs at least four taps', () => {
    expect(analyzeGhost([0, 0.5, 1], 0, 0.5, 16)).toBeNull();
  });
});

describe('liveStats', () => {
  it('reports lock when taps are tight around the pocket', () => {
    const matches = Array.from({ length: 10 }, (_, k) => ({
      time: k * 0.5 + 0.01,
      beatIndex: k,
      asyn: 0.01 + (k % 2 ? 0.004 : -0.004),
      period: 0.5,
      phase: 'free' as const,
    }));
    const s = liveStats(matches, 10);
    expect(s.locked).toBe(true);
    expect(s.meanMs).toBeCloseTo(10, 0);
    expect(s.yourBpm).toBeCloseTo(120, 0);
    expect(s.consistency).toBeGreaterThan(0.99);
  });
});
