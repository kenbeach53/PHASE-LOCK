import { CONDITION_INFO, type LabCondition, type LabEngine, type LabSource } from '../../lab/engine';
import { load, save } from '../../state/persist';
import { Segmented, Toggle, button } from '../controls';
import { announce, h, richText, toast } from '../dom';
import { Knob } from '../knob';
import type { View } from '../view';
import { LagPlot, Polygraph, SpectrumPlot } from '../viz/lab-viz';
import { notebook, plate } from './notebook';

const SLOTS = ['I', 'II', 'III'];
const INKS: Record<LabCondition, string> = { machine: '#2b2116', white: '#9b1c22', pink: '#1f6b3a' };
const CRT: Record<LabCondition, string> = { machine: '#e8dcc0', white: '#ff7a5c', pink: '#7cff9a' };

interface Votes {
  machine: number;
  white: number;
  pink: number;
}

export interface LabViewDeps {
  lab: LabEngine;
  persist: () => void;
}

export function createLabView(deps: LabViewDeps): View & { startExperiment: () => void } {
  const { lab } = deps;
  const s = lab.s;
  let active = false;
  /** charts and labels are revealed after a vote, or when blind mode is off */
  let unsealed = !s.blind;
  let votes = load<Votes>('labVotes', { machine: 0, white: 0, pink: 0 });

  const slotName = (j: number) => {
    const cond = lab.order[j];
    return unsealed ? CONDITION_INFO[cond].name : `Specimen ${SLOTS[j]}`;
  };

  // ── Specimen jars ────────────────────────────────────────────────────────────────────────
  const jarEls: HTMLButtonElement[] = [];
  const jarName: HTMLElement[] = [];
  const jars = h(
    'div',
    { class: 'jars', role: 'group', 'aria-label': 'Specimens' },
    SLOTS.map((slot, j) => {
      const name = h('span', { class: 'jar-name' });
      jarName.push(name);
      const b = h(
        'button',
        {
          type: 'button',
          class: 'jar',
          'aria-pressed': 'false',
          onClick: () => playSlot(j),
        },
        h('span', { class: 'jar-lid', 'aria-hidden': 'true' }),
        h('span', { class: 'jar-glass', 'aria-hidden': 'true' }, h('span', { class: 'jar-liquid' }), h('span', { class: 'jar-bubbles' })),
        h('span', { class: 'jar-num' }, slot),
        name,
        h('kbd', { class: 'jar-key', 'aria-hidden': 'true' }, 'ABC'[j]),
      );
      jarEls.push(b);
      return b;
    }),
  );
  const stopBtn = button('Stop', () => {
    lab.stop();
    render();
  }, { class: 'btn btn-small' });

  const blindToggle = new Toggle({
    label: 'Blind trial (hide labels and charts)',
    checked: s.blind,
    onChange: (v) => {
      s.blind = v;
      unsealed = !v;
      deps.persist();
      render();
    },
  });
  const sigmaKnob = new Knob({
    label: 'Variation σ',
    min: 0,
    max: 40,
    step: 0.5,
    value: s.sigmaMs,
    defaultValue: 18,
    size: 'md',
    format: (v) => `${v.toFixed(1)} ms`,
    hint: 'Standard deviation of the timing offsets, identical for the random and the correlated specimen',
    onInput: (v) => {
      s.sigmaMs = v;
      deps.persist();
      statsKey = '';
    },
  });
  const betaKnob = new Knob({
    label: 'Correlation β',
    min: 0.2,
    max: 2,
    step: 0.05,
    value: s.beta,
    defaultValue: 1,
    size: 'md',
    format: (v) => `β ${v.toFixed(2)}${Math.abs(v - 1) < 0.13 ? ' · pink' : v > 1.6 ? ' · brown' : ''}`,
    hint: 'Spectral exponent of the correlated specimen (1 = pink, 1/f)',
    onInput: (v) => {
      s.beta = v;
      deps.persist();
      statsKey = '';
    },
  });
  const tempoKnob = new Knob({
    label: 'Tempo',
    min: 60,
    max: 180,
    step: 1,
    value: s.bpm,
    defaultValue: 96,
    size: 'md',
    format: (v) => `${v} BPM`,
    onInput: (v) => {
      s.bpm = v;
      deps.persist();
    },
  });
  const sourceSeg = new Segmented<LabSource>({
    label: 'Material',
    options: [
      { value: 'groove', label: 'Drum groove' },
      { value: 'hats', label: 'Hi-hats' },
      { value: 'click', label: 'Woodblock' },
    ],
    value: s.source,
    onChange: (v) => {
      s.source = v;
      deps.persist();
    },
  });
  const reshuffleBtn = button('New blind trial', () => newTrial(), { class: 'btn btn-brass' });

  const specimenModule = h(
    'section',
    { class: 'module specimens', 'aria-label': 'Specimens' },
    plate('Apparatus III · The Experiment'),
    h(
      'p',
      { class: 'lab-lede' },
      'One groove, three specimens. Two carry exactly the same amount of timing variation, drawn from the same random numbers. Only the correlation between neighbouring beats differs. Switch between them while they play.',
    ),
    jars,
    h('div', { class: 'lab-row' }, stopBtn, blindToggle.el, reshuffleBtn),
    h('div', { class: 'lab-knobs' }, sigmaKnob.el, betaKnob.el, tempoKnob.el),
    sourceSeg.el,
  );

  // ── Recorder (polygraph) ─────────────────────────────────────────────────────────────────
  const polyCanvas = h('canvas', { class: 'polygraph', role: 'img', 'aria-label': 'Polygraph of each specimen’s timing deviations' });
  const polygraph = new Polygraph(polyCanvas);
  const seal = (text: string) => h('div', { class: 'seal', 'aria-hidden': 'true' }, h('span', { class: 'seal-wax' }, 'SEALED'), h('span', { class: 'seal-text' }, text));
  const polySeal = seal('Charts unseal after your verdict. Trust your ears.');
  const recorder = h(
    'section',
    { class: 'module recorder', 'aria-label': 'Polygraph' },
    plate('Polygraph · deviation from the grid'),
    h('div', { class: 'poly-wrap' }, polyCanvas, polySeal),
  );

  // ── Analysis ─────────────────────────────────────────────────────────────────────────────
  const lagCanvas = h('canvas', { class: 'lag', role: 'img', 'aria-label': 'Lag plot of each deviation against the next' });
  const lag = new LagPlot(lagCanvas);
  const specCanvas = h('canvas', { class: 'spec', role: 'img', 'aria-label': 'Power spectrum of the deviations on log-log axes' });
  const spec = new SpectrumPlot(specCanvas);
  const statsBody = h('tbody');
  const statsTable = h(
    'table',
    { class: 'stats-table' },
    h('caption', { class: 'sr-only' }, 'Statistics of each specimen'),
    h(
      'thead',
      null,
      h(
        'tr',
        null,
        h('th', { scope: 'col' }, 'Specimen'),
        h('th', { scope: 'col', title: 'Standard deviation of the offsets from the grid' }, richText('σ offset')),
        h('th', { scope: 'col', title: 'Standard deviation of the change from one beat to the next' }, richText('σ change')),
        h('th', { scope: 'col', title: 'Correlation between neighbouring deviations' }, 'lag-1 r'),
        h('th', { scope: 'col', title: 'Detrended fluctuation exponent: 0.5 white, 1.0 pink' }, richText('DFA α')),
        h('th', { scope: 'col', title: 'Fitted spectral exponent' }, richText('β')),
      ),
    ),
    statsBody,
  );
  const analysisSeal = seal('Sealed until the verdict.');
  const legend = h('div', { class: 'legend' });
  const analysis = h(
    'section',
    { class: 'module analysis', 'aria-label': 'Analysis' },
    plate('Analysis'),
    h(
      'div',
      { class: 'analysis-wrap' },
      h(
        'div',
        { class: 'analysis-plots' },
        h('figure', { class: 'crt plot' }, lagCanvas, h('figcaption', null, richText('Lag plot: ε[k] vs ε[k+1]'))),
        h('figure', { class: 'crt plot' }, specCanvas, h('figcaption', null, richText('Spectrum: slope = −β'))),
      ),
      legend,
      statsTable,
      analysisSeal,
    ),
  );

  // ── Ballot ───────────────────────────────────────────────────────────────────────────────
  const verdict = h('div', { class: 'verdict', 'aria-live': 'polite' });
  const tally = h('p', { class: 'tally' });
  const ballotBtns = SLOTS.map((slot, j) => button(`Specimen ${slot}`, () => vote(j), { class: 'btn btn-brass ballot-btn' }));
  const ballot = h(
    'section',
    { class: 'module ballot', 'aria-label': 'Verdict' },
    plate('The Verdict'),
    h('p', { class: 'ballot-q' }, 'Which specimen feels most alive?'),
    h('div', { class: 'ballot-row' }, ballotBtns),
    verdict,
    tally,
  );

  const nb = notebook(
    'Timing Laboratory',
    [
      'Play specimen I, II and III (or press A, B, C). The groove keeps its place when you switch.',
      'Listen for how the time feels, not for mistakes. Try the hi-hats if the groove hides it.',
      'Vote. The labels, polygraph and statistics unseal afterwards.',
    ],
    'Hennig et al. (2011) recorded drummers, singers and tappers playing to a metronome and found long-range correlated (1/f-type) deviations in every task. When a song was humanized with white noise and with 1/f noise of the same standard deviation, listeners preferred the 1/f version. Groove also depends on style, dynamics and the timing between instruments, so treat this lab as an experiment, not a formula.',
  );
  const source = h(
    'p',
    { class: 'citation' },
    'Source: H. Hennig, R. Fleischmann, A. Fredebohm, Y. Hagmayer, J. Nagler, A. Witt, F. J. Theis, T. Geisel. ',
    h('a', { href: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3202537/', target: '_blank', rel: 'noopener noreferrer' }, 'The Nature and Perception of Fluctuations in Human Musical Rhythms'),
    '. PLoS ONE, 2011.',
  );
  const research = h('section', { class: 'module research', 'aria-label': 'Research notes' }, plate('Research notes'), nb.el, source);

  const el = h(
    'section',
    { class: 'view view-lab', 'aria-label': 'Timing laboratory' },
    h('div', { class: 'lab-layout' }, h('div', { class: 'col' }, specimenModule, ballot, research), h('div', { class: 'col' }, recorder, analysis)),
  );

  // ── Behaviour ────────────────────────────────────────────────────────────────────────────
  function playSlot(j: number): void {
    const cond = lab.order[j];
    if (lab.running && lab.active === cond) {
      lab.stop();
    } else {
      lab.play(cond);
    }
    render();
  }

  function newTrial(): void {
    lab.reshuffle();
    s.blind = true;
    blindToggle.set(true);
    unsealed = false;
    verdict.replaceChildren();
    statsKey = '';
    deps.persist();
    render();
    announce('New blind trial: the specimens have been reshuffled.');
  }

  function vote(j: number): void {
    const cond = lab.order[j];
    votes = { ...votes, [cond]: votes[cond] + 1 };
    save('labVotes', votes, 0);
    unsealed = true;
    const pick = CONDITION_INFO[cond].name;
    const mapping = lab.order.map((c, k) => `${SLOTS[k]} = ${CONDITION_INFO[c].name}`).join(' · ');
    const text =
      cond === 'pink'
        ? 'Like the choir singers in the 2011 study, you preferred correlated 1/f timing over independent jitter of the same size.'
        : cond === 'white'
          ? 'You preferred independent jitter. The 2011 study found a group preference for 1/f timing, not a law: taste, material and tempo all matter. Try the hi-hats.'
          : 'You preferred machine precision. Plenty of styles prize it. Compare the other two: one of them should sound steadier than the other even though both deviate by the same σ.';
    verdict.replaceChildren(
      h('p', { class: 'verdict-pick' }, `You chose Specimen ${SLOTS[j]}: ${pick}.`),
      h('p', null, text),
      h('p', { class: 'verdict-map' }, mapping),
    );
    render();
  }

  let statsKey = '';
  function renderStats(): void {
    const key = `${lab.noise.seed}:${s.beta}:${s.sigmaMs}:${unsealed}:${lab.order.join()}`;
    if (key === statsKey) return;
    statsKey = key;
    const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    statsBody.replaceChildren(
      ...lab.order.map((cond, j) => {
        const st = lab.stats(cond);
        return h(
          'tr',
          null,
          h('th', { scope: 'row' }, unsealed ? h('span', { class: 'swatch', style: `--c:${CRT[cond]}` }, CONDITION_INFO[cond].short) : `Specimen ${SLOTS[j]}`),
          h('td', null, unsealed ? `${fmt(st.sigmaMs, 1)} ms` : '·'),
          h('td', null, unsealed ? `${fmt(st.ioiSdMs, 1)} ms` : '·'),
          h('td', null, unsealed ? fmt(st.lag1) : '·'),
          h('td', null, unsealed ? fmt(st.alpha) : '·'),
          h('td', null, unsealed ? fmt(st.beta) : '·'),
        );
      }),
    );
    legend.replaceChildren(
      ...(unsealed ? (['white', 'pink'] as LabCondition[]) : []).map((c) => h('span', { class: 'swatch', style: `--c:${CRT[c]}` }, CONDITION_INFO[c].name)),
    );
    if (unsealed) {
      const w = lab.stats('white');
      const p = lab.stats('pink');
      nb.observe(
        `Both noisy specimens stray by σ ≈ ${w.sigmaMs.toFixed(1)} ms, yet the beat-to-beat change is ${w.ioiSdMs.toFixed(1)} ms for random jitter and only ${p.ioiSdMs.toFixed(1)} ms for 1/f. Correlated deviations lean the same way for many beats (lag-1 r = ${p.lag1.toFixed(2)}), so the time breathes instead of stumbling. The lag plot shows it: a round cloud for random, a diagonal smear for 1/f.`,
      );
    }
  }

  function render(): void {
    jarEls.forEach((b, j) => {
      const cond = lab.order[j];
      const on = lab.running && lab.active === cond;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('on', on);
      b.style.setProperty('--liquid', unsealed ? CRT[cond] : '#9cffe6');
      jarName[j].textContent = unsealed ? CONDITION_INFO[cond].name : 'Unknown';
      b.setAttribute('aria-label', `${slotName(j)}${on ? ', playing' : ''}`);
    });
    polySeal.hidden = unsealed;
    analysisSeal.hidden = unsealed;
    el.classList.toggle('sealed', !unsealed);
    const total = votes.machine + votes.white + votes.pink;
    tally.textContent = total
      ? `Votes in this browser: 1/f ${votes.pink} · random ${votes.white} · machine ${votes.machine}`
      : 'No votes recorded in this browser yet.';
    renderStats();
  }

  function frame(now: number): void {
    // Polygraph window: the last 56 pulses up to the one sounding now.
    let idx = lab.index;
    for (let i = lab.played.length - 1; i >= 0; i--) {
      if (lab.played[i].t <= now) {
        idx = lab.played[i].index;
        break;
      }
    }
    const span = 56;
    const rows = lab.order.map((cond, j) => {
      const values: number[] = [];
      // The series is periodic, so the window can reach "before" pulse 0.
      for (let k = idx - span + 1; k <= idx; k++) values.push(lab.deviation(cond, k) * 1000);
      return {
        label: SLOTS[j],
        values,
        ink: unsealed ? INKS[cond] : '#2b2116',
        active: lab.running && lab.active === cond,
      };
    });
    polygraph.draw(rows, Math.max(20, Math.ceil((s.sigmaMs * 2.6) / 10) * 10), idx);
    if (unsealed) {
      const series = (['white', 'pink'] as LabCondition[]).map((c) => ({ values: lab.unit(c), color: CRT[c], label: CONDITION_INFO[c].short }));
      lag.draw(series, 600);
      spec.draw(series, `${lab.noise.seed}:${s.beta}`);
    }
  }

  render();

  return {
    id: 'lab',
    el,
    activate: () => {
      active = true;
      render();
    },
    deactivate: () => {
      active = false;
      if (lab.running) lab.stop();
      render();
    },
    frame,
    togglePlay: () => {
      if (lab.running) lab.stop();
      else lab.play(lab.order[0]);
      render();
    },
    onKey: (e) => {
      if (!active || e.repeat) return false;
      const j = ['a', 'b', 'c'].indexOf(e.key.toLowerCase());
      if (j >= 0) {
        playSlot(j);
        return true;
      }
      return false;
    },
    startExperiment: () => {
      newTrial();
      lab.play(lab.order[0]);
      render();
      toast('Specimen I is playing. Switch with A, B and C, then vote.', 'info', 5200);
    },
  };
}
