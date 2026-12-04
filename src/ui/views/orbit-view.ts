import { noteName } from '../../audio/core';
import { VOICES, voiceInfo, type VoiceId } from '../../audio/voices';
import { euclid } from '../../orbit/euclid';
import { MAX_OSC, type OrbitEngine, type OscPatch } from '../../orbit/engine';
import { couplingFromKnob } from '../../orbit/kuramoto';
import { newOscillator, PRESETS, presetById } from '../../orbit/presets';
import { encodePatch } from '../../orbit/share';
import { OSC_COLORS } from '../canvas';
import { Select, Stepper, button, readout } from '../controls';
import { announce, h, prefersReducedMotion, toast } from '../dom';
import { Knob } from '../knob';
import type { View } from '../view';
import { CoherenceMeter, Orrery, PianoRoll, Trace } from '../viz/orbit-viz';
import { notebook, plate } from './notebook';

export interface OrbitViewDeps {
  engine: OrbitEngine;
  persist: () => void;
}

interface CardRefs {
  tempo: (v: string) => void;
}

export function createOrbitView(deps: OrbitViewDeps): View & { startCreature: () => void; refresh: () => void } {
  const { engine } = deps;
  let active = false;

  // ── Orrery ───────────────────────────────────────────────────────────────────────────────
  const orreryCanvas = h('canvas', {
    class: 'orrery',
    role: 'img',
    'aria-label': 'Orrery: each ring is an oscillator; when the planets line up the rhythms are phase locked',
  });
  const orrery = new Orrery(orreryCanvas);
  const statusText = h('span', { class: 'lock-text' }, 'Unlocked');
  const statusEl = h('span', { class: 'lock-pill', 'aria-hidden': 'true' }, h('span', { class: 'lamp lamp-sm' }), statusText);
  const aliveEl = h('div', { class: 'alive-overlay', 'aria-hidden': 'true' }, 'IT’S ALIVE!');
  const orreryModule = h(
    'section',
    { class: 'module orrery-module', 'aria-label': 'Orrery' },
    plate('Apparatus II · The Orrery', statusEl),
    h('div', { class: 'orrery-wrap crt' }, orreryCanvas, aliveEl),
    h('p', { class: 'orrery-caption' }, 'Each ring is a rhythm wheel; studs are its hits. Rings are drawn at their preferred offsets, so when the oscillators phase-lock the planets line up and sweep together like one hand.'),
  );

  // ── Console ──────────────────────────────────────────────────────────────────────────────
  const presetSel = new Select<string>({
    label: 'Specimen',
    options: [{ value: 'custom', label: '— Current creation —' }, ...PRESETS.map((p) => ({ value: p.id, label: p.title }))],
    value: 'custom',
    onChange: (id) => {
      if (id === 'custom') return;
      loadPreset(id);
    },
  });
  const blurb = h('p', { class: 'preset-blurb' });

  const playLabel = h('span', { class: 'ignite-label' }, 'Start');
  const playBtn = h(
    'button',
    { type: 'button', class: 'btn-ignite', 'aria-pressed': 'false', onClick: () => togglePlay() },
    h('span', { class: 'ignite-lamp', 'aria-hidden': 'true' }),
    playLabel,
  );
  const galvanizeBtn = button(h('span', null, '⚡ Galvanize'), () => galvanize(), {
    class: 'btn btn-blood btn-galvanize',
    title: 'Scramble every phase (G) and watch order re-emerge',
  });
  const shareBtn = button('Share link', () => share(), { class: 'btn btn-small', title: 'Copy a link that recreates this creature' });

  const sympathyKnob = new Knob({
    label: 'Sympathy',
    min: 0,
    max: 1,
    step: 0.01,
    value: engine.patch.sympathy,
    defaultValue: 0.5,
    size: 'xl',
    ticks: 11,
    format: (v) => `K = ${couplingFromKnob(v).toFixed(3)}`,
    ariaText: (v) => `${Math.round(v * 100)} percent, coupling K ${couplingFromKnob(v).toFixed(3)}`,
    scale: [
      { at: 0, text: 'CHAOS' },
      { at: 1, text: 'LOCK' },
    ],
    hint: 'Coupling strength K: how hard every oscillator pulls on the others. Huygens called it “an odd kind of sympathy”.',
    onInput: (v) => {
      engine.patch.sympathy = v;
      markCustom();
    },
  });
  const tempoKnob = new Knob({
    label: 'Cycle tempo',
    min: 30,
    max: 320,
    step: 1,
    value: Math.round(engine.patch.bpm),
    defaultValue: 104,
    size: 'md',
    format: (v) => `${v} BPM`,
    ariaText: (v) => `${v} beats per minute, one cycle per four beats`,
    onInput: (v) => {
      engine.patch.bpm = v;
      markCustom();
    },
  });
  const roomKnob = new Knob({
    label: 'Crypt',
    min: 0,
    max: 1,
    step: 0.01,
    value: engine.patch.room,
    defaultValue: 0.3,
    size: 'sm',
    format: (v) => `${Math.round(v * 100)}%`,
    hint: 'Reverb: how large and haunted the room is',
    onInput: (v) => {
      engine.patch.room = v;
      markCustom();
    },
  });

  const meterCanvas = h('canvas', { class: 'coh-meter', role: 'img', 'aria-label': 'Coherence meter' });
  const meter = new CoherenceMeter(meterCanvas);
  const traceCanvas = h('canvas', { class: 'trace-canvas', role: 'img', 'aria-label': 'Coherence over the last eight seconds' });
  const trace = new Trace(traceCanvas);
  const roR = readout('Coherence r', '0.00');
  const roState = readout('State', 'Chaos', 'ro-status');
  const nb = notebook(
    'Orbit',
    [
      'Press Start. With Sympathy at zero every wheel keeps its own tempo: chaos.',
      'Raise Sympathy slowly. Past about 40 % the pulls overcome the detuning and the wheels lock; the higher, the faster.',
      'Press Galvanize (G) to scramble every phase, then watch the groove re-assemble itself.',
      'Change a wheel’s Steps, Pulses, Detune or Offset in the rack below. You steer the system, not individual hits.',
    ],
    'dφᵢ/dt = ωᵢ + (K/N) Σ cⱼ sin(φⱼ − φᵢ − δᵢⱼ) + ηᵢ(t). Each wheel’s natural tempo ωᵢ comes from Cycle tempo × Detune, cⱼ is its Influence, δ its Offset and ηᵢ its 1/f Wander.',
  );

  const consoleModule = h(
    'section',
    { class: 'module orbit-console', 'aria-label': 'Orbit console' },
    plate('Console'),
    h('div', { class: 'preset-row' }, presetSel.el, shareBtn),
    blurb,
    h('div', { class: 'transport transport-split' }, playBtn, galvanizeBtn),
    h('div', { class: 'sympathy' }, sympathyKnob.el),
    h('div', { class: 'coh' }, h('div', { class: 'coh-meter-box' }, meterCanvas), h('div', { class: 'readouts' }, roR.el, roState.el)),
    h('div', { class: 'crt trace' }, h('span', { class: 'crt-label' }, 'r(t)'), traceCanvas),
    h('div', { class: 'console-knobs' }, tempoKnob.el, roomKnob.el),
    nb.el,
  );

  // ── Piano roll ───────────────────────────────────────────────────────────────────────────
  const rollCanvas = h('canvas', { class: 'roll', role: 'img', 'aria-label': 'Player-piano roll of recent hits for every oscillator' });
  const roll = new PianoRoll(rollCanvas);
  const rollModule = h('section', { class: 'module roll-module', 'aria-label': 'Piano roll' }, plate('Player-piano roll · last 6 s'), rollCanvas);

  // ── Rack ─────────────────────────────────────────────────────────────────────────────────
  const rackEl = h('div', { class: 'rack' });
  const addBtn = button('+ Add oscillator', () => {
    if (engine.patch.oscillators.length >= MAX_OSC) return;
    engine.addOscillator(newOscillator(engine.patch.oscillators.length));
    markCustom();
    announce(`Oscillator ${engine.patch.oscillators.length} added`);
  }, { class: 'btn btn-small' });
  const rackModule = h('section', { class: 'module rack-module', 'aria-label': 'Oscillator rack' }, plate('Oscillator rack', addBtn), rackEl);
  let cards: CardRefs[] = [];

  const patternDots = (o: OscPatch) =>
    h(
      'span',
      { class: 'pattern', 'aria-label': `Pattern ${euclid(o.steps, o.pulses, o.rotate).map((x) => (x ? 'x' : '.')).join('')}` },
      euclid(o.steps, o.pulses, o.rotate).map((x) => h('i', { class: x ? 'on' : '' })),
    );

  const buildCard = (o: OscPatch, i: number): HTMLElement => {
    const color = OSC_COLORS[i % OSC_COLORS.length];
    const info = voiceInfo(o.voice);
    const patWrap = h('span', { class: 'pattern-wrap' }, patternDots(o));
    const refreshPattern = () => {
      patWrap.replaceChildren(patternDots(o));
      engine.rebuildPatterns();
      markCustom();
    };
    const tempoRO = readout('Tempo', '—', 'ro-mini');
    let pulses: Stepper;
    let rotate: Stepper;
    const steps = new Stepper({
      label: 'Steps',
      min: 1,
      max: 16,
      value: o.steps,
      onChange: (v) => {
        o.steps = v;
        o.pulses = Math.min(o.pulses, v);
        o.rotate = Math.min(o.rotate, v - 1);
        pulses.set(o.pulses);
        rotate.set(o.rotate);
        refreshPattern();
      },
    });
    pulses = new Stepper({
      label: 'Pulses',
      min: 0,
      max: 16,
      value: o.pulses,
      onChange: (v) => {
        o.pulses = Math.min(v, o.steps);
        if (o.pulses !== v) pulses.set(o.pulses);
        refreshPattern();
      },
    });
    rotate = new Stepper({
      label: 'Rotate',
      min: 0,
      max: 15,
      value: o.rotate,
      onChange: (v) => {
        o.rotate = Math.min(v, o.steps - 1);
        if (o.rotate !== v) rotate.set(o.rotate);
        refreshPattern();
      },
    });
    const k = (label: string, min: number, max: number, step: number, value: number, def: number, fmt: (v: number) => string, set: (v: number) => void, hint: string) =>
      new Knob({ label, min, max, step, value, defaultValue: def, size: 'sm', format: fmt, hint, onInput: (v) => { set(v); markCustom(); } }).el;
    const pitch = info.pitched
      ? new Knob({
          label: 'Pitch',
          min: 24,
          max: 96,
          step: 1,
          value: o.note,
          defaultValue: info.defaultNote,
          size: 'sm',
          format: (v) => noteName(v),
          onInput: (v) => {
            o.note = v;
            markCustom();
          },
        }).el
      : null;
    const voice = new Select<VoiceId>({
      label: `Oscillator ${i + 1} voice`,
      hideLabel: true,
      options: VOICES.map((v) => ({ value: v.id, label: v.label })),
      value: o.voice,
      onChange: (v) => {
        o.voice = v;
        o.note = voiceInfo(v).defaultNote;
        o.melody = undefined;
        markCustom();
        buildRack();
      },
    });
    const muteBtn = button(o.mute ? 'Muted' : 'Mute', () => {
      o.mute = !o.mute;
      muteBtn.textContent = o.mute ? 'Muted' : 'Mute';
      muteBtn.setAttribute('aria-pressed', String(o.mute));
      card.classList.toggle('muted', o.mute);
      markCustom();
    }, { class: 'btn btn-small', 'aria-pressed': String(o.mute), title: 'A muted oscillator is silent but still pulls on the others' });
    const removeBtn = button('✕', () => {
      engine.removeOscillator(i);
      markCustom();
      announce(`Oscillator ${i + 1} removed`);
    }, { class: 'btn btn-small btn-ghost', 'aria-label': `Remove oscillator ${i + 1}`, disabled: engine.patch.oscillators.length <= 1 });

    const card = h(
      'article',
      { class: `osc-card${o.mute ? ' muted' : ''}`, style: `--osc:${color}`, 'aria-label': `Oscillator ${i + 1}: ${info.label}` },
      h('header', { class: 'osc-head' }, h('span', { class: 'osc-dot', 'aria-hidden': 'true' }), h('span', { class: 'osc-num' }, String(i + 1)), voice.el, muteBtn, removeBtn),
      h('div', { class: 'osc-pattern' }, steps.el, pulses.el, rotate.el, patWrap),
      h(
        'div',
        { class: 'osc-knobs' },
        k('Detune', -0.1, 0.1, 0.001, o.detune, 0, (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`, (v) => (o.detune = v), 'Natural tempo relative to the cycle tempo'),
        k('Offset', 0, 1, 0.01, o.offset, 0, (v) => `${Math.round(v * 360)}°`, (v) => (o.offset = v), 'Preferred phase lag δ: where this wheel wants to sit relative to the others'),
        k('Influence', 0, 1, 0.01, o.influence, 0.8, (v) => `${Math.round(v * 100)}%`, (v) => (o.influence = v), 'How strongly this wheel pulls the others'),
        k('Wander', 0, 1, 0.01, o.wander, 0.15, (v) => `${Math.round(v * 100)}%`, (v) => (o.wander = v), '1/f tempo wander ηᵢ(t)'),
        k('Level', 0, 1, 0.01, o.level, 0.7, (v) => `${Math.round(v * 100)}%`, (v) => (o.level = v), 'Volume'),
        pitch,
      ),
      h('footer', { class: 'osc-foot' }, tempoRO.el),
    );
    cards[i] = { tempo: tempoRO.set };
    return card;
  };

  function buildRack(): void {
    cards = [];
    rackEl.replaceChildren(...engine.patch.oscillators.map((o, i) => buildCard(o, i)));
    addBtn.disabled = engine.patch.oscillators.length >= MAX_OSC;
  }
  engine.onStructure = () => buildRack();

  const el = h(
    'section',
    { class: 'view view-orbit', 'aria-label': 'Orbit rhythm machine' },
    h('div', { class: 'orbit-layout' }, h('div', { class: 'col' }, orreryModule, rollModule), h('div', { class: 'col' }, consoleModule)),
    rackModule,
  );

  // ── Behaviour ────────────────────────────────────────────────────────────────────────────
  function markCustom(): void {
    presetSel.set('custom');
    deps.persist();
  }

  function refresh(): void {
    sympathyKnob.set(engine.patch.sympathy);
    tempoKnob.set(Math.round(engine.patch.bpm));
    roomKnob.set(engine.patch.room);
    buildRack();
  }

  function loadPreset(id: string): void {
    const p = presetById(id);
    engine.loadPatch(p.make());
    presetSel.set(p.id);
    blurb.textContent = p.blurb;
    refresh();
    deps.persist();
    announce(`Specimen loaded: ${p.title}`);
  }

  function renderTransport(): void {
    playBtn.setAttribute('aria-pressed', String(engine.running));
    playBtn.classList.toggle('on', engine.running);
    playLabel.textContent = engine.running ? 'Stop' : 'Start';
  }

  function togglePlay(): void {
    if (engine.running) engine.stop();
    else engine.start();
    renderTransport();
  }

  function galvanize(): void {
    engine.galvanize();
    unlockedSeen = true;
    announce('Galvanized: every phase scrambled');
  }

  async function share(): Promise<void> {
    const url = `${location.origin}${location.pathname}#/orbit?p=${encodePatch(engine.patch)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied. Anyone who opens it gets this exact creature.');
    } catch {
      history.replaceState(null, '', url);
      toast('Copy the address bar to share this creature.');
    }
  }

  // Lock detection on audible time
  let locked = false;
  let lockSince = -1;
  let unlockedSeen = true;
  let lockFlash = 0;
  let aliveUntil = 0;
  const rHist: number[] = [];
  let lastHistT = 0;

  function frame(now: number): void {
    const sample = engine.sample(now);
    if (!sample) return;
    const reduced = prefersReducedMotion();
    const r = sample.r;
    const cycle = 240 / engine.patch.bpm;
    if (engine.running) {
      if (r > 0.95) {
        if (lockSince < 0) lockSince = now;
        if (!locked && now - lockSince > cycle * 0.5) {
          locked = true;
          if (unlockedSeen) {
            unlockedSeen = false;
            lockFlash = reduced ? 0.4 : 1;
            aliveUntil = now + 2.4;
            announce('Phase locked. It is alive.');
          }
        }
      } else {
        lockSince = -1;
        if (r < 0.85) {
          locked = false;
          unlockedSeen = true;
        }
      }
    } else {
      locked = false;
    }
    const oscs = engine.patch.oscillators.slice(0, sample.n);
    orrery.draw({
      now,
      phases: sample.phases,
      oscs,
      patterns: oscs.map((_, i) => engine.pattern(i)),
      r,
      psi: sample.psi,
      K: engine.K,
      freqs: oscs.map((_, i) => engine.instantaneousBpm(i) / 240),
      hits: engine.hits,
      shocks: engine.shocks,
      locked,
      lockFlash,
      reduced,
    });
    lockFlash *= 0.9;
    statusText.textContent = locked ? 'Phase locked' : engine.running ? (r < 0.3 ? 'Chaos' : 'Unlocked') : 'At rest';
    statusEl.classList.toggle('on', locked);
    aliveEl.classList.toggle('on', locked && now < aliveUntil);
    meter.draw(r, reduced);
    if (now - lastHistT > 0.05 || now < lastHistT) {
      rHist.push(engine.running ? r : rHist[rHist.length - 1] ?? r);
      if (rHist.length > 160) rHist.shift();
      lastHistT = now;
    }
    trace.draw(rHist);
    roll.draw(now, engine.hits, engine.patch.oscillators, engine.running);
    roR.set(r.toFixed(2));
    const state = locked ? 'Phase locked' : r < 0.3 ? 'Chaos' : r < 0.6 ? 'Stirring' : 'Converging';
    roState.set(state);
    el.classList.toggle('locked', locked);
    cards.forEach((c, i) => c.tempo(engine.running ? `${engine.instantaneousBpm(i).toFixed(1)} BPM` : `${(engine.patch.bpm * (1 + engine.patch.oscillators[i].detune)).toFixed(1)} BPM`));
    nb.observe(
      !engine.running
        ? 'dφᵢ/dt = ωᵢ + (K/N) Σ cⱼ sin(φⱼ − φᵢ − δᵢⱼ) + ηᵢ(t). Each wheel’s natural tempo ωᵢ comes from Cycle tempo × Detune, cⱼ is its Influence, δ its Offset and ηᵢ its 1/f Wander.'
        : locked
          ? `Locked at r = ${r.toFixed(2)}. The wheels now share one tempo while keeping their own rhythms and offsets. Lower Sympathy to let them drift apart again.`
          : engine.K < 0.01
            ? 'No sympathy: every wheel runs at its own natural tempo, so the pattern never repeats. Raise Sympathy.'
            : `K = ${engine.K.toFixed(3)}. The pulls are working against the detuning (r = ${r.toFixed(2)}). ${engine.patch.sympathy >= 0.99 ? 'Give it a bar or two' : 'Keep raising Sympathy'}, or reduce Detune and Wander.`,
    );
  }

  buildRack();
  const initial = PRESETS.find((p) => p.title === engine.patch.name);
  if (initial) {
    presetSel.set(initial.id);
    blurb.textContent = initial.blurb;
  } else blurb.textContent = 'Your own creature. Pick a specimen to start from a known one.';

  return {
    id: 'orbit',
    el,
    activate: () => {
      active = true;
      renderTransport();
    },
    deactivate: () => {
      active = false;
      if (engine.running) engine.stop();
      renderTransport();
    },
    frame,
    togglePlay,
    onKey: (e) => {
      if (!active || e.repeat) return false;
      if (e.key === 'g' || e.key === 'G') {
        galvanize();
        return true;
      }
      return false;
    },
    startCreature: () => {
      loadPreset('soup');
      if (!engine.running) engine.start();
      renderTransport();
      sympathyKnob.face.focus();
      toast('Chaos. Now raise SYMPATHY slowly (drag, scroll or ↑) and watch the planets line up.', 'info', 6000);
    },
    refresh,
  };
}
