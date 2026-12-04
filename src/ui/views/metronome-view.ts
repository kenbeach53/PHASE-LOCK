import { MAX_SIGMA_MS, type EngineKind, type Metronome, type Pulse } from '../../engines/metronome';
import { gainsFor, liveStats, type GhostResult, type ProgramPhase, type Rating } from '../../engines/resonant';
import { METRONOME_VOICES, voiceInfo, type VoiceId } from '../../audio/voices';
import { colorName } from '../../dsp/noise';
import { autocorr, clamp, diff, median, std } from '../../dsp/stats';
import { inputSettings, onTap, saveInputSettings, tapAtPerf } from '../../input/taps';
import { Mic, mic } from '../../input/mic';
import { Midi, midi } from '../../input/midi';
import { loadRaw, save } from '../../state/persist';
import { Surface } from '../canvas';
import { Range, Segmented, Select, Stepper, Toggle, button, readout } from '../controls';
import { announce, h, prefersReducedMotion, richText, toast } from '../dom';
import { Knob } from '../knob';
import type { View } from '../view';
import { AsynchronyMeter, DeviationScope, PendulumViz, TapTimeline, tempoMarking } from '../viz/metronome-viz';
import { Nixie, notebook, plate } from './notebook';

export interface MetronomeViewDeps {
  metro: Metronome;
  flashTap: () => void;
  setInputLabel: (text: string) => void;
  persist: () => void;
}

interface HistoryEntry {
  date: number;
  refBpm: number;
  yourBpm: number;
  driftPct: number;
  endOffsetMs: number;
  ioiSdMs: number;
  rating: Rating;
}

const LEVEL_NAMES = ['silent', 'soft', 'normal', 'accent'];
const STAGES: { phase: ProgramPhase; label: string }[] = [
  { phase: 'countin', label: 'Count-in' },
  { phase: 'sync', label: 'Sync' },
  { phase: 'fade', label: 'Fade' },
  { phase: 'ghost', label: 'Ghost' },
  { phase: 'reveal', label: 'Reveal' },
];

function loadHistory(): HistoryEntry[] {
  const raw = loadRaw('ghostLog');
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (e): e is HistoryEntry =>
        !!e &&
        typeof e === 'object' &&
        ['date', 'refBpm', 'yourBpm', 'driftPct', 'endOffsetMs', 'ioiSdMs'].every((k) => Number.isFinite((e as Record<string, unknown>)[k])) &&
        typeof (e as Record<string, unknown>).rating === 'string',
    )
    .slice(-20);
}

function fmtMs(v: number, digits = 0): string {
  const s = Math.abs(v).toFixed(digits);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${s} ms`;
}

export function createMetronomeView(deps: MetronomeViewDeps): View & { startSeance: () => void } {
  const { metro } = deps;
  const s = metro.s;
  let active = false;

  // ── Apparatus (left column) ──────────────────────────────────────────────────────────────
  const pendCanvas = h('canvas', { class: 'pendulum', role: 'img', 'aria-label': 'Pendulum metronome swinging to the beat' });
  const ghostVeil = h(
    'div',
    { class: 'ghost-veil', hidden: true },
    h('span', { class: 'gv-title' }, 'The machine has become a ghost'),
    h('span', { class: 'gv-sub' }, 'Keep the pulse alone'),
  );
  const pendulum = new PendulumViz(pendCanvas);

  const lampsEl = h('div', {
    class: 'beat-lamps',
    role: 'group',
    'aria-label': 'Accent pattern. Activate a beat to cycle accent, normal, soft and silent.',
  });
  let lampButtons: HTMLButtonElement[] = [];
  const renderLamps = () => {
    lampButtons = Array.from({ length: s.beats }, (_, i) => {
      const lvl = s.accents[i] ?? 2;
      return h(
        'button',
        {
          type: 'button',
          class: `beat-lamp lvl-${lvl}`,
          'aria-label': `Beat ${i + 1}: ${LEVEL_NAMES[lvl]}`,
          onClick: () => {
            const order = [3, 2, 1, 0];
            const next = order[(order.indexOf(s.accents[i] ?? 2) + 1) % order.length];
            s.accents[i] = next;
            deps.persist();
            renderLamps();
            lampButtons[i]?.focus();
          },
        },
        h('span', { class: 'bl-num', 'aria-hidden': 'true' }, String(i + 1)),
      );
    });
    lampsEl.replaceChildren(...lampButtons);
  };
  renderLamps();

  const nixie = new Nixie(4, 'Tempo');
  const tempoKnob = new Knob({
    label: 'Tempo',
    min: 30,
    max: 260,
    step: 1,
    value: Math.round(s.bpm),
    defaultValue: 100,
    size: 'lg',
    format: (v) => `${v} BPM`,
    ariaText: (v) => `${v} beats per minute`,
    onInput: (v) => setBpm(v, false),
  });
  const setBpm = (v: number, updateKnob = true) => {
    s.bpm = clamp(Math.round(v * 10) / 10, 30, 260);
    if (updateKnob) tempoKnob.set(Math.round(s.bpm));
    deps.persist();
  };

  let tapTimes: number[] = [];
  const tapTempo = (t: number) => {
    const last = tapTimes[tapTimes.length - 1];
    if (last !== undefined && t - last > 2) tapTimes = [];
    tapTimes.push(t);
    if (tapTimes.length > 6) tapTimes.shift();
    if (tapTimes.length >= 3) {
      const iois = Array.from(diff(tapTimes));
      const m = median(iois);
      if (m > 0.2 && m < 2.1) setBpm(Math.round(60 / m));
    }
  };
  const tapTempoBtn = h(
    'button',
    {
      type: 'button',
      class: 'btn btn-brass',
      title: 'Tap three or more times to set the tempo',
      onPointerdown: (e: PointerEvent) => {
        e.preventDefault();
        deps.flashTap();
        tapTempoAt(e.timeStamp);
      },
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) tapTempoAt(e.timeStamp);
        }
      },
    },
    'Tap tempo',
  );
  // Tap tempo uses the performance clock directly (works before audio starts too).
  let tapPerf: number[] = [];
  const tapTempoAt = (perfMs: number) => {
    const t = perfMs / 1000;
    const last = tapPerf[tapPerf.length - 1];
    if (last !== undefined && t - last > 2) tapPerf = [];
    tapPerf.push(t);
    if (tapPerf.length > 6) tapPerf.shift();
    if (tapPerf.length >= 3) {
      const m = median(Array.from(diff(tapPerf)));
      if (m > 0.2 && m < 2.1) setBpm(Math.round(60 / m));
    }
  };

  const nudge = (d: number) => button(d < 0 ? '−1' : '+1', () => setBpm(Math.round(s.bpm) + d), { class: 'btn btn-small', 'aria-label': d < 0 ? 'Tempo down one' : 'Tempo up one' });

  const playLabel = h('span', { class: 'ignite-label' }, 'Start');
  const playBtn = h(
    'button',
    { type: 'button', class: 'btn-ignite', 'aria-pressed': 'false', onClick: () => togglePlay() },
    h('span', { class: 'ignite-lamp', 'aria-hidden': 'true' }),
    playLabel,
  );

  const beatsStepper = new Stepper({
    label: 'Beats',
    min: 1,
    max: 12,
    value: s.beats,
    onChange: (v) => {
      s.beats = v;
      deps.persist();
      renderLamps();
    },
  });
  const subSeg = new Segmented<string>({
    label: 'Subdivision',
    options: [
      { value: '1', label: '♩', title: 'Quarter notes' },
      { value: '2', label: '♪♪', title: 'Eighth notes' },
      { value: '3', label: '3', title: 'Triplets' },
      { value: '4', label: '♬', title: 'Sixteenth notes' },
    ],
    value: String(s.subdivision),
    onChange: (v) => {
      s.subdivision = Number(v);
      deps.persist();
    },
  });
  const soundSel = new Select<VoiceId>({
    label: 'Voice',
    options: METRONOME_VOICES.map((id) => ({ value: id, label: voiceInfo(id).label })),
    value: s.sound,
    onChange: (v) => {
      s.sound = v;
      deps.persist();
    },
  });
  const volKnob = new Knob({
    label: 'Volume',
    min: 0,
    max: 1,
    step: 0.01,
    value: s.volume,
    defaultValue: 0.85,
    size: 'sm',
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => {
      metro.setVolume(v);
      deps.persist();
    },
  });

  const apparatus = h(
    'section',
    { class: 'module apparatus', 'aria-label': 'Pulse apparatus' },
    plate('Apparatus I · The Pulse'),
    h('div', { class: 'pendulum-wrap' }, pendCanvas, ghostVeil),
    lampsEl,
    h(
      'div',
      { class: 'tempo-row' },
      h('div', { class: 'tempo-display' }, nixie.el, h('span', { class: 'nixie-unit' }, 'BPM'), h('span', { class: 'tempo-marking' })),
      tempoKnob.el,
    ),
    h('div', { class: 'tempo-buttons' }, nudge(-1), tapTempoBtn, nudge(1)),
    h('div', { class: 'transport' }, playBtn),
    h('div', { class: 'meter-row' }, beatsStepper.el, subSeg.el),
    h('div', { class: 'meter-row' }, soundSel.el, volKnob.el),
  );
  const markingEl = apparatus.querySelector('.tempo-marking') as HTMLElement;

  // ── Engine selector ──────────────────────────────────────────────────────────────────────
  const engineInputs = new Map<EngineKind, HTMLInputElement>();
  const engineCard = (kind: EngineKind, num: string, title: string, cap: string) => {
    const input = h('input', {
      type: 'radio',
      name: 'engine',
      value: kind,
      checked: s.engine === kind,
      onChange: () => setEngine(kind),
    });
    engineInputs.set(kind, input);
    return h(
      'label',
      { class: `engine-card ec-${kind}` },
      input,
      h('span', { class: 'ec-num', 'aria-hidden': 'true' }, num),
      h('span', { class: 'ec-title' }, title),
      h('span', { class: 'ec-cap' }, cap),
    );
  };
  const engineSelect = h(
    'div',
    { class: 'engine-select', role: 'radiogroup', 'aria-label': 'Timing engine' },
    engineCard('grid', '1', 'Grid Pulse', 'Precision'),
    engineCard('organic', '2', 'Organic Pulse', 'Controlled imperfection'),
    engineCard('resonant', '3', 'Resonant Pulse', 'It listens and synchronises'),
  );

  // ── GRID panel ───────────────────────────────────────────────────────────────────────────
  const gridCanvas = h('canvas', { class: 'scope-canvas', role: 'img', 'aria-label': 'Timing deviation from the grid: a flat line' });
  const gridScope = new DeviationScope(gridCanvas);
  const gridBar = readout('Bar · beat', '—');
  const gridErr = readout('Deviation', '0.000 ms');
  const gridMark = readout('Marking', tempoMarking(s.bpm));
  const gridNb = notebook(
    'Grid Pulse',
    [
      'Set a tempo with the dial, the ±1 buttons or Tap tempo.',
      'Activate a beat lamp to cycle accent → normal → soft → silent.',
      'Press Start (or P). Try a subdivision to hear the grid between beats.',
    ],
    'A perfect clock: every pulse lands exactly on the grid. It is the control specimen that every other experiment is measured against.',
  );
  const gridPanel = h(
    'div',
    { class: 'engine-panel', dataset: { engine: 'grid' } },
    h('div', { class: 'crt scope' }, h('span', { class: 'crt-label' }, 'Deviation from grid · ms'), gridCanvas),
    h('div', { class: 'readouts' }, gridBar.el, gridErr.el, gridMark.el),
    gridNb.el,
  );

  // ── ORGANIC panel ────────────────────────────────────────────────────────────────────────
  const orgCanvas = h('canvas', { class: 'scope-canvas', role: 'img', 'aria-label': 'Timing deviation of each pulse from the grid' });
  const orgScope = new DeviationScope(orgCanvas);
  const colorBtns = new Map<number, HTMLButtonElement>();
  const humanKnob = new Knob({
    label: 'Humanity',
    min: 0,
    max: 1,
    step: 0.01,
    value: s.humanity,
    defaultValue: 0.6,
    size: 'xl',
    ticks: 11,
    format: (v) => `σ ${(v * MAX_SIGMA_MS).toFixed(1)} ms`,
    ariaText: (v) => `${Math.round(v * 100)} percent, standard deviation ${(v * MAX_SIGMA_MS).toFixed(1)} milliseconds`,
    scale: [
      { at: 0, text: 'MACHINE' },
      { at: 1, text: 'HUMAN' },
    ],
    hint: 'How far each pulse may stray from the grid (standard deviation). Turn it and listen.',
    onInput: (v) => {
      s.humanity = v;
      deps.persist();
    },
  });
  const colorKnob = new Knob({
    label: 'Colour',
    min: 0,
    max: 2,
    step: 0.05,
    value: s.color,
    defaultValue: 1,
    size: 'xl',
    ticks: 9,
    format: (v) => `β ${v.toFixed(2)} · ${colorName(v)}`,
    ariaText: (v) => `beta ${v.toFixed(2)}, ${colorName(v)} noise`,
    scale: [
      { at: 0, text: 'WHITE' },
      { at: 1, text: 'PINK' },
      { at: 2, text: 'BROWN' },
    ],
    hint: 'How each deviation relates to the last: 0 = independent jitter, 1 = 1/f correlated, 2 = random walk.',
    onInput: (v) => setColor(v, false),
  });
  const setColor = (v: number, updateKnob = true) => {
    s.color = v;
    if (updateKnob) colorKnob.set(v);
    for (const [b, btn] of colorBtns) btn.setAttribute('aria-pressed', String(Math.abs(b - v) < 0.01));
    deps.persist();
  };
  const colorQuick = h(
    'div',
    { class: 'quick-row', role: 'group', 'aria-label': 'Noise colour presets' },
    [
      [0, 'White · random'],
      [1, 'Pink · 1/f'],
      [2, 'Brown · drift'],
    ].map(([b, label]) => {
      const btn = button(String(label), () => setColor(Number(b)), { class: 'btn btn-small', 'aria-pressed': String(Math.abs(Number(b) - s.color) < 0.01) });
      colorBtns.set(Number(b), btn);
      return btn;
    }),
  );
  const orgSigma = readout('σ offset', '—');
  const orgIoi = readout('Interval change σ', '—', 'ro-wide');
  const orgLag = readout('Lag-1 correlation', '—', 'ro-wide');
  const orgNb = notebook(
    'Organic Pulse',
    [
      'Start the metronome with Humanity at zero: a machine.',
      'Turn Humanity up. The pulse begins to breathe.',
      'Sweep Colour from White to Pink to Brown at the same Humanity and compare.',
    ],
    'White jitter makes neighbouring beats stumble independently. Pink (1/f) deviations drift in long, correlated swells, the kind measured in real drummers. Deviations are anchored to the grid, so the tempo never runs away.',
  );
  const organicPanel = h(
    'div',
    { class: 'engine-panel', dataset: { engine: 'organic' } },
    h('div', { class: 'knob-pair' }, humanKnob.el, colorKnob.el),
    colorQuick,
    h('div', { class: 'crt scope' }, h('span', { class: 'crt-label' }, 'Deviation of each pulse · ms'), orgCanvas),
    h('div', { class: 'readouts' }, orgSigma.el, orgIoi.el, orgLag.el),
    orgNb.el,
  );

  // ── RESONANT panel ───────────────────────────────────────────────────────────────────────
  const freeBtn = button('Free session', () => {
    if (metro.running && !metro.programActive) {
      metro.stop();
    } else {
      setEngine('resonant');
      if (metro.programActive) metro.cancelGhostTest();
      if (!metro.running) metro.start();
    }
    renderTransport();
  }, { class: 'btn btn-brass' });
  const ghostBtn = button('Ghost test', () => {
    if (metro.programActive) {
      metro.cancelGhostTest();
      toast('Ghost test cancelled.');
    } else {
      setEngine('resonant');
      metro.startGhostTest();
      resultCard.hidden = true;
      announce('Ghost test started. Listen to the count-in, then tap along.');
    }
    renderTransport();
  }, { class: 'btn btn-blood' });
  const stageEls = STAGES.map((st) => h('li', { class: 'stage-lamp', dataset: { phase: st.phase } }, h('span', { class: 'lamp lamp-sm', 'aria-hidden': 'true' }), st.label));
  const stageList = h('ol', { class: 'stages', 'aria-label': 'Ghost test stages' }, stageEls);
  const programHint = h('p', { class: 'program-hint', 'aria-live': 'polite' }, 'Tap four steady beats to summon the machine, or press Free session.');

  const meterCanvas = h('canvas', { class: 'meter-canvas', role: 'img', 'aria-label': 'Asynchrony meter: where your taps land relative to the click' });
  const meter = new AsynchronyMeter(meterCanvas);
  const tlCanvas = h('canvas', { class: 'timeline-canvas', role: 'img', 'aria-label': 'Timeline of machine beats and your taps' });
  const timeline = new TapTimeline(tlCanvas);
  const roLast = readout('Last tap', '—');
  const roMean = readout('Mean', '—');
  const roSd = readout('Spread σ', '—');
  const roYou = readout('Your tempo', '—');
  const roMachine = readout('Machine tempo', '—');
  const roLock = readout('Status', 'Waiting', 'ro-status');

  const leadRange = new Range({
    label: 'Leadership',
    min: 0,
    max: 1,
    step: 0.01,
    value: s.leadership,
    left: 'Machine leads',
    right: 'You lead',
    className: 'range-wide',
    format: (v) => {
      const g = gainsFor(v);
      return `phase α ${g.alpha.toFixed(2)} · tempo β ${g.beta.toFixed(3)}`;
    },
    onInput: (v) => {
      s.leadership = v;
      deps.persist();
    },
  });
  const pocketRange = new Range({
    label: 'Pocket',
    min: -40,
    max: 40,
    step: 1,
    value: s.pocketMs,
    left: 'Push ahead',
    right: 'Lay back',
    className: 'range-wide',
    format: (v) => (v === 0 ? 'dead on the click' : `${fmtMs(v)} ${v < 0 ? 'ahead' : 'behind'}`),
    onInput: (v) => {
      s.pocketMs = v;
      deps.persist();
    },
  });
  const ghostBarsSel = new Select<string>({
    label: 'Ghost bars',
    options: ['4', '8', '16'].map((v) => ({ value: v, label: `${v} silent bars` })),
    value: String(s.ghostBars),
    onChange: (v) => {
      s.ghostBars = Number(v);
      deps.persist();
    },
  });
  const hideToggle = new Toggle({
    label: 'Blind ghost (hide visuals)',
    checked: s.hideInGhost,
    hint: 'Hide the pendulum and beat displays while the machine is silent, so only your inner clock remains.',
    onChange: (v) => {
      s.hideInGhost = v;
      deps.persist();
    },
  });

  const tapPad = h(
    'button',
    {
      type: 'button',
      class: 'tap-pad',
      'aria-label': 'Tap pad. Tap along with the beat. Space, J and F also tap.',
      onPointerdown: (e: PointerEvent) => {
        e.preventDefault();
        tapPad.classList.remove('hit');
        void tapPad.offsetWidth;
        tapPad.classList.add('hit');
        tapAtPerf(e.timeStamp, 'pointer');
      },
    },
    h('span', { class: 'tp-ring', 'aria-hidden': 'true' }),
    h('span', { class: 'tp-label' }, 'TAP'),
    h('span', { class: 'tp-sub' }, 'Space · J · F'),
  );

  // Listening devices
  const micLevel = h('span', { class: 'level-fill' });
  const micLevelBar = h('span', { class: 'level-bar', 'aria-hidden': 'true' }, micLevel);
  const micLatency = h('span', { class: 'mic-latency' });
  const renderMicLatency = () => {
    micLatency.textContent =
      inputSettings.micLatencyMs >= 0 ? `round trip ${inputSettings.micLatencyMs} ms (calibrated)` : `round trip ≈ ${Math.round(mic.latency() * 1000)} ms (estimated)`;
  };
  const micSens = new Range({
    label: 'Mic sensitivity',
    min: 0,
    max: 1,
    step: 0.01,
    value: inputSettings.micSensitivity,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => mic.setSensitivity(v),
  });
  const speakerSafe = new Toggle({
    label: 'Speaker-safe (ignore high clicks)',
    checked: inputSettings.speakerSafe,
    hint: 'Listen only below ~1.2 kHz so the metronome’s own click is not mistaken for your playing. Pair with the Brass Pip voice.',
    onChange: (v) => {
      mic.setSpeakerSafe(v);
      if (v && s.sound !== 'pip') {
        s.sound = 'pip';
        soundSel.set('pip');
        deps.persist();
        toast('Voice switched to Brass Pip, which the speaker-safe ear ignores.');
      }
    },
  });
  const calibrateBtn = button('Calibrate (speakers)', async () => {
    calibrateBtn.disabled = true;
    calibrateBtn.textContent = 'Listening…';
    try {
      const ms = await mic.calibrate();
      if (ms === null) toast('Could not hear the test knocks. Turn the speakers up, or skip calibration when using headphones.', 'warn', 5200);
      else toast(`Microphone round trip measured: ${ms} ms.`);
    } catch (err) {
      toast(`Calibration failed: ${(err as Error).message}`, 'warn');
    } finally {
      calibrateBtn.disabled = false;
      calibrateBtn.textContent = 'Calibrate (speakers)';
      renderMicLatency();
    }
  }, { class: 'btn btn-small' });
  const micExtras = h('div', { class: 'mic-extras', hidden: true }, h('div', { class: 'mic-row' }, h('span', { class: 'ctl-label' }, 'Level'), micLevelBar), micSens.el, speakerSafe.el, h('div', { class: 'mic-row' }, calibrateBtn, micLatency));

  const updateInputLabel = () => {
    const parts = ['KEYS · TOUCH'];
    if (midi.enabled) parts.push('MIDI');
    if (mic.enabled) parts.push('MIC');
    deps.setInputLabel(parts.join(' · '));
  };
  const midiToggle = new Toggle({
    label: Midi.supported() ? 'MIDI drum / pad' : 'MIDI (not supported here)',
    checked: false,
    onChange: async (v) => {
      if (v) {
        try {
          const names = await midi.enable();
          toast(names.length ? `Listening to ${names.join(', ')}` : 'MIDI enabled. Connect a drum kit or pad controller.');
        } catch (err) {
          midiToggle.set(false);
          toast((err as Error).message || 'MIDI access was refused.', 'warn');
        }
      } else midi.disable();
      updateInputLabel();
    },
  });
  if (!Midi.supported()) midiToggle.input.disabled = true;
  const micToggle = new Toggle({
    label: Mic.supported() ? 'Microphone (drum, clap, desk)' : 'Microphone (not supported here)',
    checked: false,
    onChange: async (v) => {
      if (v) {
        try {
          await mic.enable();
          micExtras.hidden = false;
          renderMicLatency();
          toast('The machine can hear you. Headphones recommended.');
          if (inputSettings.speakerSafe && s.sound !== 'pip') {
            s.sound = 'pip';
            soundSel.set('pip');
            deps.persist();
          }
        } catch (err) {
          micToggle.set(false);
          toast(`Microphone unavailable: ${(err as Error).message}`, 'warn', 5000);
        }
      } else {
        mic.disable();
        micExtras.hidden = true;
      }
      updateInputLabel();
    },
  });
  if (!Mic.supported()) micToggle.input.disabled = true;
  const trimRange = new Range({
    label: 'Latency trim (keys, touch, MIDI)',
    min: -100,
    max: 250,
    step: 1,
    value: inputSettings.trimMs,
    format: (v) => (v === 0 ? 'off' : `${v} ms`),
    onInput: (v) => {
      inputSettings.trimMs = v;
      saveInputSettings();
    },
  });

  // Results
  const reportStamp = h('div', { class: 'stamp' });
  const reportSummary = h('p', { class: 'report-summary' });
  const reportGrid = h('dl', { class: 'report-grid' });
  const reportCanvas = h('canvas', { class: 'report-chart', role: 'img', 'aria-label': 'Your offset from the ghost pulse on each silent beat' });
  const reportSurf = new Surface(reportCanvas);
  const historyEl = h('ol', { class: 'history' });
  const resultCard = h(
    'section',
    { class: 'report paper', hidden: true, 'aria-label': 'Ghost test report' },
    reportStamp,
    h('h3', null, 'Specimen report · Ghost test'),
    reportSummary,
    reportGrid,
    reportCanvas,
    h('h4', null, 'Previous séances'),
    historyEl,
  );
  let history = loadHistory();

  const renderHistory = () => {
    historyEl.replaceChildren(
      ...history
        .slice(-6)
        .reverse()
        .map((e) =>
          h(
            'li',
            null,
            h('span', { class: 'h-date' }, new Date(e.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })),
            h('span', { class: 'h-rating' }, e.rating),
            h('span', null, `${e.refBpm.toFixed(0)} → ${e.yourBpm.toFixed(1)} BPM (${e.driftPct >= 0 ? '+' : '−'}${Math.abs(e.driftPct).toFixed(1)}%)`),
          ),
        ),
    );
    if (history.length === 0) historyEl.append(h('li', { class: 'h-empty' }, 'No séances recorded yet.'));
  };

  const drawReport = (r: GhostResult) => {
    if (!reportSurf.begin()) return;
    const { ctx, w, h: H } = reportSurf;
    reportSurf.clear();
    const maxAbs = Math.max(60, ...r.series.map((p) => Math.abs(p.asynMs)));
    const x = (k: number) => 30 + (k / Math.max(1, r.beats - 1)) * (w - 44);
    const y = (ms: number) => H / 2 - (ms / maxAbs) * (H / 2 - 14);
    ctx.strokeStyle = 'rgba(43,33,22,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(30, H / 2);
    ctx.lineTo(w - 10, H / 2);
    ctx.stroke();
    ctx.fillStyle = '#2b2116';
    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('late', 26, 14);
    ctx.fillText('early', 26, H - 8);
    ctx.fillText('0', 26, H / 2 + 3);
    ctx.strokeStyle = '#b3242c';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    r.series.forEach((p, i) => (i ? ctx.lineTo(x(p.k), y(p.asynMs)) : ctx.moveTo(x(p.k), y(p.asynMs))));
    ctx.stroke();
    ctx.fillStyle = '#2b2116';
    for (const p of r.series) {
      ctx.beginPath();
      ctx.arc(x(p.k), y(p.asynMs), 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const showResult = (r: GhostResult) => {
    resultCard.hidden = false;
    reportStamp.textContent = r.rating;
    reportStamp.dataset.rating = r.rating.replace(/\s+/g, '-').toLowerCase();
    reportSummary.textContent = r.summary;
    const item = (k: string, v: string) => h('div', { class: 'rg-item' }, h('dt', null, richText(k)), h('dd', null, v));
    reportGrid.replaceChildren(
      item('Ghost tempo', `${r.refBpm.toFixed(1)} BPM`),
      item('Your tempo', `${r.yourBpm.toFixed(1)} BPM`),
      item('Drift', `${r.driftPct >= 0 ? '+' : '−'}${Math.abs(r.driftPct).toFixed(2)} %`),
      item('Final offset', fmtMs(r.endOffsetMs)),
      item('Interval σ', `${r.ioiSdMs.toFixed(1)} ms`),
      item('In the silence', `${r.taps} taps · ${r.beats} beats`),
    );
    history.push({
      date: r.date,
      refBpm: r.refBpm,
      yourBpm: r.yourBpm,
      driftPct: r.driftPct,
      endOffsetMs: r.endOffsetMs,
      ioiSdMs: r.ioiSdMs,
      rating: r.rating,
    });
    history = history.slice(-20);
    save('ghostLog', history, 0);
    renderHistory();
    requestAnimationFrame(() => {
      drawReport(r);
      resultCard.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
    });
    announce(`Ghost test complete. ${r.rating}. ${r.summary}`);
  };
  renderHistory();

  const resNb = notebook(
    'Resonant Pulse',
    [
      'Tap four steady beats (Space, J, F, the pad, a MIDI drum or the microphone). The machine starts on your fifth beat.',
      'Keep tapping. The meter shows how early or late you land; the machine corrects its phase and tempo toward you.',
      'Slide Leadership: left, the machine holds firm; right, it follows you anywhere.',
      'Press Ghost test: it syncs with you, fades out and keeps silent time while you carry on. Then it returns to show the drift.',
    ],
    'Most players land a little before the click (negative mean asynchrony). That is normal; aim the Pocket slider to practise playing ahead of or behind the beat.',
  );

  const resonantPanel = h(
    'div',
    { class: 'engine-panel', dataset: { engine: 'resonant' } },
    h('div', { class: 'program' }, h('div', { class: 'program-buttons' }, freeBtn, ghostBtn, stageList), programHint),
    h(
      'div',
      { class: 'readings' },
      h('div', { class: 'tap-box' }, tapPad),
      h('div', { class: 'meter-box' }, meterCanvas),
      h('div', { class: 'readouts readouts-col' }, roLast.el, roMean.el, roSd.el, roYou.el, roMachine.el, roLock.el),
    ),
    h('div', { class: 'crt timeline' }, tlCanvas),
    resultCard,
    h(
      'div',
      { class: 'res-settings' },
      h('div', { class: 'coupling' }, h('h4', { class: 'sub-plate' }, 'Coupling'), leadRange.el, pocketRange.el, h('div', { class: 'coupling-row' }, ghostBarsSel.el, hideToggle.el)),
      h('div', { class: 'devices' }, h('h4', { class: 'sub-plate' }, 'Listening devices'), midiToggle.el, micToggle.el, micExtras, trimRange.el),
    ),
    resNb.el,
  );

  const panels: Record<EngineKind, HTMLElement> = { grid: gridPanel, organic: organicPanel, resonant: resonantPanel };
  const engineModule = h(
    'section',
    { class: 'module engine-module', 'aria-label': 'Timing engine' },
    plate('Timing Engines'),
    engineSelect,
    gridPanel,
    organicPanel,
    resonantPanel,
  );

  const setEngine = (kind: EngineKind) => {
    if (s.engine !== kind && metro.programActive) metro.cancelGhostTest();
    s.engine = kind;
    engineInputs.get(kind)!.checked = true;
    for (const [k, p] of Object.entries(panels)) p.hidden = k !== kind;
    el.dataset.engine = kind;
    deps.persist();
    renderTransport();
  };

  const el = h('section', { class: 'view view-metronome', 'aria-label': 'Metronome' }, h('div', { class: 'mt-layout' }, apparatus, engineModule));

  // ── Behaviour ────────────────────────────────────────────────────────────────────────────
  const renderTransport = () => {
    const on = metro.running;
    playBtn.setAttribute('aria-pressed', String(on));
    playBtn.classList.toggle('on', on);
    playLabel.textContent = on ? 'Stop' : 'Start';
    freeBtn.textContent = on && !metro.programActive ? 'Stop session' : 'Free session';
    ghostBtn.textContent = metro.programActive ? 'Cancel ghost test' : 'Ghost test';
  };
  metro.onChange(renderTransport);

  const togglePlay = () => {
    metro.toggle();
    renderTransport();
  };

  // Taps from every device
  const recentTaps: { time: number; asynMs: number | null; idx: number }[] = [];
  let tapCounter = 0;
  let summonCount = 0;
  onTap((e) => {
    deps.flashTap();
    if (!active) return;
    if (s.engine === 'resonant') {
      if (metro.running) {
        const m = metro.tap(e.time);
        recentTaps.push({ time: e.time, asynMs: m ? m.asyn * 1000 : null, idx: tapCounter++ });
        if (recentTaps.length > 40) recentTaps.shift();
      } else {
        const r = metro.summonTap(e.time);
        summonCount = r.count;
        if (r.started) {
          tempoKnob.set(Math.round(s.bpm));
          renderTransport();
          toast(`It hears you. ${s.bpm.toFixed(1)} BPM: the machine has joined your pulse.`, 'alive');
          summonCount = 0;
        }
      }
    } else {
      tapTempo(e.time);
    }
  });

  const isInteractive = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    if (!el || el === document.body) return false;
    if (el === tapPad) return false;
    return !!el.closest('button, a, input, select, textarea, [role="slider"], [role="spinbutton"], summary');
  };

  const onKey = (e: KeyboardEvent): boolean => {
    const k = e.key;
    const tapKey = k === 'j' || k === 'J' || k === 'f' || k === 'F';
    const space = k === ' ' && !isInteractive(e.target);
    if (!tapKey && !space) return false;
    e.preventDefault();
    if (e.repeat) return true;
    if (space && s.engine !== 'resonant') {
      togglePlay();
      return true;
    }
    if (s.engine === 'resonant') {
      tapPad.classList.remove('hit');
      void tapPad.offsetWidth;
      tapPad.classList.add('hit');
    }
    tapAtPerf(e.timeStamp, 'key');
    return true;
  };

  // Organic quick statistics (per colour)
  let orgStatsKey = '';
  const updateOrganicStats = () => {
    const key = `${s.color}:${s.humanity}`;
    if (key === orgStatsKey) return;
    orgStatsKey = key;
    const u = metro.noise.series(s.color);
    const sigma = s.humanity * MAX_SIGMA_MS;
    orgSigma.set(`${sigma.toFixed(1)} ms`);
    orgIoi.set(`${(std(diff(u)) * sigma).toFixed(1)} ms`);
    orgLag.set(autocorr(u, 1).toFixed(2));
  };

  let lastPhase: ProgramPhase = 'free';
  const phaseHints: Record<ProgramPhase, string> = {
    free: '',
    countin: 'Count-in: listen to one bar.',
    sync: 'Sync: tap along. The machine is meeting you.',
    fade: 'Fade: the machine is dissolving. Keep going.',
    ghost: 'Ghost: silence. Hold the pulse on your own.',
    reveal: 'Reveal: the machine returns. Hear how far you drifted.',
  };

  function frame(now: number): void {
    const reduced = prefersReducedMotion();
    // Find the audible beat and the one after it.
    let prevBeat: Pulse | null = null;
    let nextBeat: Pulse | null = null;
    const ps = metro.pulses;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      if (p.sub !== 0) continue;
      if (p.time <= now) {
        prevBeat = p;
        break;
      }
      nextBeat = p;
    }
    const phase: ProgramPhase = metro.running && prevBeat ? prevBeat.phase : 'free';
    const ghostHidden = phase === 'ghost' && s.hideInGhost;
    pendCanvas.classList.toggle('ghost', phase === 'ghost');
    pendCanvas.style.opacity = phase === 'fade' && prevBeat ? String(0.35 + 0.65 * prevBeat.gain) : '';
    ghostVeil.hidden = !(phase === 'ghost');
    pendulum.draw({
      now,
      running: metro.running && !!prevBeat && !ghostHidden,
      bpm: metro.running ? metro.liveBpm : s.bpm,
      prevBeat: prevBeat ? { time: prevBeat.time, beatCount: prevBeat.beatCount, level: prevBeat.level } : null,
      nextBeatTime: nextBeat ? nextBeat.time : prevBeat ? prevBeat.time + prevBeat.period : null,
      ghost: phase === 'ghost',
      reduced,
    });

    // Lamps
    const litIndex = metro.running && prevBeat && !ghostHidden && now - prevBeat.time < 0.6 * prevBeat.period ? prevBeat.inBar : -1;
    lampButtons.forEach((b, i) => b.classList.toggle('lit', i === litIndex));

    // Tempo display
    const showLive = metro.running && s.engine === 'resonant';
    const live = showLive ? metro.liveBpm : s.bpm;
    nixie.show(live, showLive || s.bpm % 1 !== 0 ? 1 : 0, `Tempo ${live.toFixed(1)} beats per minute`);
    markingEl.textContent = tempoMarking(live);

    if (s.engine === 'grid' || s.engine === 'organic') {
      const devs: number[] = [];
      for (const p of ps) if (p.time <= now) devs.push(p.dev * 1000);
      if (s.engine === 'grid') {
        gridScope.draw(devs, 0);
        gridBar.set(metro.running && prevBeat ? `${Math.floor(prevBeat.beatCount / s.beats) + 1} · ${prevBeat.inBar + 1}` : '—');
        gridErr.set('0.000 ms');
        gridMark.set(tempoMarking(s.bpm).split(' — ')[0]);
      } else {
        orgScope.draw(devs, s.humanity * MAX_SIGMA_MS);
        updateOrganicStats();
        const sigma = s.humanity * MAX_SIGMA_MS;
        orgNb.observe(
          sigma < 0.5
            ? 'Humanity is at zero: this is still a machine. Turn it up and listen.'
            : s.color < 0.4
              ? `White jitter, σ ${sigma.toFixed(1)} ms: each beat strays independently, so neighbouring intervals can differ by a lot. It tends to sound nervous.`
              : s.color < 1.4
                ? `1/f correlated, σ ${sigma.toFixed(1)} ms: deviations lean the same way for several beats, so the pulse pushes and relaxes like a player. Same σ as white, far smaller beat-to-beat changes.`
                : `Brown drift, σ ${sigma.toFixed(1)} ms: deviations wander slowly; the pulse rushes and drags over whole phrases.`,
        );
      }
    }

    if (s.engine === 'resonant') {
      // Statistics for the current stage only, so the drift measured in the dark does not
      // pollute the live read-outs afterwards.
      const all = metro.model.matches;
      const matches = phase === 'free' ? all.filter((m) => m.phase === 'free') : all.filter((m) => m.phase === phase);
      const stats = liveStats(matches, s.pocketMs);
      const recent = recentTaps.filter((t) => t.asynMs !== null).slice(-12);
      const lastIdx = recentTaps.length ? recentTaps[recentTaps.length - 1].idx : 0;
      meter.draw({
        recent: recent.map((t) => ({ asynMs: t.asynMs as number, age: lastIdx - t.idx })),
        pocketMs: s.pocketMs,
        latestMs: recent.length ? (recent[recent.length - 1].asynMs as number) : null,
        hidden: ghostHidden,
      });
      const beats = ps.filter((p) => p.sub === 0).map((p) => ({ time: p.time, accent: p.level === 3, gain: p.gain }));
      timeline.draw(
        now,
        beats,
        recentTaps,
        ghostHidden,
        phase === 'ghost' ? 'GHOST · keep the pulse' : phase === 'fade' ? 'fading…' : null,
      );
      const have = stats.count > 0 && metro.running;
      roLast.set(have && !ghostHidden ? fmtMs(stats.lastMs) : '—');
      roMean.set(have && !ghostHidden ? fmtMs(stats.meanMs) : '—');
      roSd.set(have && !ghostHidden ? `${stats.sdMs.toFixed(0)} ms` : '—');
      roYou.set(have && stats.yourBpm ? `${stats.yourBpm.toFixed(1)} BPM` : '—');
      roMachine.set(metro.running ? (ghostHidden ? 'hidden' : `${metro.liveBpm.toFixed(1)} BPM`) : '—');
      const recentTap = recentTaps.length > 0 && now - recentTaps[recentTaps.length - 1].time < 2.5;
      roLock.set(
        !metro.running
          ? summonCount > 0
            ? `Summoning ${summonCount}/4`
            : 'Waiting'
          : phase === 'ghost'
            ? 'Ghost'
            : !recentTap
              ? 'Listening'
              : stats.locked
                ? 'PHASE LOCKED'
                : 'Locking…',
      );
      el.classList.toggle('locked', metro.running && recentTap && stats.locked && phase !== 'ghost');

      // Program UI
      const order = STAGES.map((st) => st.phase);
      const pi = order.indexOf(phase);
      stageEls.forEach((li, i) => {
        li.classList.toggle('done', metro.programActive && pi > i);
        li.classList.toggle('current', metro.programActive && pi === i);
      });
      stageList.classList.toggle('idle', !metro.programActive);
      if (phase !== lastPhase) {
        lastPhase = phase;
        if (phaseHints[phase]) announce(phaseHints[phase]);
      }
      programHint.textContent = metro.programActive
        ? phaseHints[phase] || 'Preparing the séance…'
        : metro.running
          ? 'Free session: tap along, or press Ghost test.'
          : summonCount > 0
            ? `Summoning… ${summonCount} of 4 taps`
            : 'Tap four steady beats to summon the machine, or press Free session.';

      const r = metro.takeResult(now);
      if (r) showResult(r);
      if (metro.takeAbort()) {
        toast('No taps were heard, so the ghost test was abandoned. Tap along during the Sync stage.', 'warn', 5200);
        renderTransport();
      }
      if (mic.enabled) {
        const db = 20 * Math.log10(Math.max(1e-5, mic.level));
        micLevel.style.width = `${clamp((db + 60) / 60, 0, 1) * 100}%`;
      }
      resNb.observe(
        stats.count >= 6 && metro.running && !ghostHidden
          ? stats.meanMs < -8
            ? `You land ${Math.abs(stats.meanMs).toFixed(0)} ms ahead of the click on average. Anticipating the beat is typical; slide Pocket if you want to train it away, or toward a laid-back feel.`
            : stats.meanMs > 8
              ? `You land ${stats.meanMs.toFixed(0)} ms behind the click on average: a laid-back pocket. Spread σ ${stats.sdMs.toFixed(0)} ms.`
              : `You sit within ${Math.abs(stats.meanMs).toFixed(0)} ms of the click, spread σ ${stats.sdMs.toFixed(0)} ms. Try the Ghost test.`
          : 'Most players land a little before the click (negative mean asynchrony). That is normal; aim the Pocket slider to practise playing ahead of or behind the beat.',
      );
    }
  }

  setEngine(s.engine);
  renderTransport();
  updateInputLabel();

  return {
    id: 'metronome',
    el,
    activate: () => {
      active = true;
    },
    deactivate: () => {
      active = false;
      if (metro.running) metro.stop();
    },
    frame,
    togglePlay,
    onKey,
    startSeance: () => {
      if (metro.running) metro.stop();
      setEngine('resonant');
      summonCount = 0;
      tapPad.focus();
      toast('Tap four steady beats: Space, J, F or the pad. The machine will join you.', 'info', 5000);
    },
  };
}
