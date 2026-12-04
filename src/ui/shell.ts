import { h, svg, announce } from './dom';
import type { View, ViewId } from './view';
import { load, save } from '../state/persist';

export interface ShellHooks {
  views: Record<ViewId, View>;
  power: () => Promise<void>;
  experiments: { lab: () => void; seance: () => void; creature: () => void };
  setMasterVolume: (v: number) => void;
}

const TABS: { id: ViewId; num: string; label: string; sub: string }[] = [
  { id: 'metronome', num: 'I', label: 'Metronome', sub: 'It listens back' },
  { id: 'orbit', num: 'II', label: 'Orbit', sub: 'Coupled oscillators' },
  { id: 'lab', num: 'III', label: 'Laboratory', sub: 'Random vs 1/f' },
];

export interface Shell {
  current: () => View;
  navigate: (id: ViewId) => void;
  flashTap: () => void;
  setInputLabel: (text: string) => void;
  openGuide: () => void;
}

export function logo(tag: 'h1' | 'div' = 'div', id?: string): HTMLElement {
  return h(tag, { class: 'logo', id: id ?? null }, 'PHASE', h('span', { class: 'slashes', 'aria-hidden': 'true' }, '//'), h('span', { class: 'sr-only' }, ' '), 'LOCK');
}

function dialog(title: string, body: HTMLElement[], cls = ''): HTMLDialogElement {
  const titleId = `dlg-${title.replace(/\W+/g, '-').toLowerCase()}`;
  const d = h(
    'dialog',
    { class: `modal ${cls}`, 'aria-labelledby': titleId },
    h(
      'div',
      { class: 'modal-inner' },
      h(
        'header',
        { class: 'modal-head' },
        h('h2', { id: titleId }, title),
        h('button', { class: 'btn btn-ghost modal-close', type: 'button', 'aria-label': 'Close', onClick: () => d.close() }, '✕'),
      ),
      h('div', { class: 'modal-body' }, body),
    ),
  );
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  document.body.append(d);
  return d;
}

function guideDialog(hooks: ShellHooks): HTMLDialogElement {
  const card = (num: string, title: string, where: string, text: string, cta: string, run: () => void) =>
    h(
      'article',
      { class: 'exp-card' },
      h('div', { class: 'exp-num', 'aria-hidden': 'true' }, num),
      h('h3', null, title),
      h('p', { class: 'exp-where' }, where),
      h('p', null, text),
      h(
        'button',
        {
          class: 'btn btn-brass',
          type: 'button',
          onClick: () => {
            d.close();
            run();
          },
        },
        cta,
      ),
    );
  const d = dialog(
    "Tonight's Experiments",
    [
      h(
        'p',
        { class: 'modal-lede' },
        'Three short demonstrations, about a minute each. Headphones make the differences easier to hear.',
      ),
      h(
        'div',
        { class: 'exp-grid' },
        card(
          'I',
          'The Séance',
          'Metronome · Resonant',
          'Tap four steady beats and the machine joins you. It locks to your pulse, fades into a ghost while you keep time alone, then returns to show how far you drifted.',
          'Begin Experiment I',
          hooks.experiments.seance,
        ),
        card(
          'II',
          'The Creature',
          'Orbit',
          'Six rhythm wheels drift in chaos. Raise SYMPATHY, the coupling strength, and watch them pull one another into a living groove.',
          'Begin Experiment II',
          hooks.experiments.creature,
        ),
        card(
          'III',
          'The Experiment',
          'Laboratory',
          'Three specimens play the same groove with the same amount of timing variation. Only the correlation differs. Listen blind, then vote for the one that feels alive.',
          'Begin Experiment III',
          hooks.experiments.lab,
        ),
      ),
    ],
    'modal-wide',
  );
  return d;
}

function anatomyDialog(): HTMLDialogElement {
  const organ = (name: string, tech: string, text: string) =>
    h('li', { class: 'organ' }, h('span', { class: 'organ-name' }, name), h('span', { class: 'organ-tech' }, tech), h('p', null, text));
  const ref = (text: string, href?: string) =>
    h('li', null, href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text) : text);
  return dialog(
    'Anatomy of the Creature',
    [
      h('p', { class: 'modal-lede' }, 'Stitched together from parts that were never meant to meet: physics, statistics, cognitive science and signal processing, wired into one instrument.'),
      h(
        'ul',
        { class: 'organs' },
        organ('The Heart', 'Web Audio clock + Web Worker', 'A worker ticks every 20 ms. Each engine schedules sound 150 ms ahead on the sample-accurate AudioContext clock, so timing never depends on the screen.'),
        organ('The Ears', 'AudioWorklet onset detector', 'Runs on the audio thread and timestamps each drum hit to the sample. Web MIDI drum kits, keys and touch feed the same nerve.'),
        organ('The Reflexes', 'Sensorimotor synchronisation', 'Linear phase and period correction, the models used in tapping research, decide how far the metronome bends toward you.'),
        organ('The Nervous System', 'Kuramoto oscillators', 'dφᵢ/dt = ωᵢ + (K/N) Σ cⱼ sin(φⱼ − φᵢ − δᵢⱼ) + ηᵢ(t), integrated with Heun’s method ahead of the audio clock.'),
        organ('The Soul', '1/f noise by FFT synthesis', 'One set of random draws, reshaped from white to pink to brown, so only the correlation changes between specimens.'),
        organ('The Skeleton', 'Euclidean rhythms', 'k pulses spread as evenly as possible over n steps. E(3,8) is the tresillo.'),
        organ('The Voice', 'Live synthesis', 'Every sound is built from oscillators, filtered noise and envelopes at the moment it plays. No samples.'),
        organ('The Eyes', 'Canvas 2D', 'Phosphor scopes, an orrery, a polygraph and a piano roll, all redrawn sixty times a second from the audio clock.'),
      ),
      h('h3', { class: 'refs-title' }, 'Sources'),
      h(
        'ul',
        { class: 'refs' },
        ref('C. Huygens (1665). Letter describing the “odd kind of sympathy” between two pendulum clocks.'),
        ref('Y. Kuramoto (1975). Self-entrainment of a population of coupled non-linear oscillators.'),
        ref('R. F. Voss & J. Clarke (1975). “1/f noise” in music and speech. Nature 258.'),
        ref('H. Hennig et al. (2011). The Nature and Perception of Fluctuations in Human Musical Rhythms. PLoS ONE.', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3202537/'),
        ref('B. H. Repp (2005). Sensorimotor synchronization: A review of the tapping literature. Psychonomic Bulletin & Review 12.'),
        ref('B. H. Repp & P. E. Keller (2008). Sensorimotor synchronization with adaptively timed sequences. Human Movement Science 27.'),
        ref('G. Toussaint (2005). The Euclidean algorithm generates traditional musical rhythms. BRIDGES.'),
        ref('S. Strogatz (2003). Sync: The Emerging Science of Spontaneous Order.'),
      ),
    ],
    'modal-wide',
  );
}

function helpDialog(): HTMLDialogElement {
  const row = (keys: string, what: string) => h('tr', null, h('th', { scope: 'row' }, h('kbd', null, keys)), h('td', null, what));
  return dialog('Field Manual', [
    h(
      'table',
      { class: 'keys' },
      h('caption', { class: 'sr-only' }, 'Keyboard shortcuts'),
      h(
        'tbody',
        null,
        row('P', 'Start or stop the current apparatus'),
        row('Space · J · F', 'Tap (Metronome). Space taps only when no button has focus'),
        row('1 · 2 · 3', 'Metronome · Orbit · Laboratory'),
        row('G', 'Galvanize: scramble every phase (Orbit)'),
        row('A · B · C', 'Play specimen I · II · III (Laboratory)'),
        row('↑ ↓ ← →', 'Adjust the focused knob. Page Up/Down for big steps, Home/End for limits'),
        row('Double-click', 'Reset a knob to its default'),
        row('?', 'This manual'),
      ),
    ),
    h('h3', null, 'Good to know'),
    h(
      'ul',
      { class: 'manual-notes' },
      h('li', null, 'Headphones give the most accurate timing and keep the microphone from hearing the clicks.'),
      h('li', null, 'Bluetooth headphones add delay. If your taps read consistently late, use LATENCY TRIM in the Resonant panel.'),
      h('li', null, 'The microphone signal is analysed inside your browser. Nothing is recorded, stored or sent anywhere.'),
      h('li', null, 'Settings, ghost-test results and lab votes are kept in this browser only (localStorage).'),
    ),
  ]);
}

function knifeSwitch(): SVGSVGElement {
  return svg(
    'svg',
    { viewBox: '0 0 220 260', class: 'knife', 'aria-hidden': 'true' },
    svg('rect', { x: 28, y: 14, width: 164, height: 232, rx: 16, class: 'knife-base' }),
    svg('rect', { x: 38, y: 24, width: 144, height: 212, rx: 10, class: 'knife-slate' }),
    ...[48, 172].flatMap((x) => [
      svg('circle', { cx: x, cy: 34, r: 5, class: 'screw' }),
      svg('circle', { cx: x, cy: 226, r: 5, class: 'screw' }),
    ]),
    // top contacts
    svg('rect', { x: 66, y: 46, width: 20, height: 34, rx: 3, class: 'knife-clip' }),
    svg('rect', { x: 134, y: 46, width: 20, height: 34, rx: 3, class: 'knife-clip' }),
    svg('text', { x: 110, y: 67, class: 'knife-label', 'text-anchor': 'middle' }, 'LIFE'),
    svg('text', { x: 110, y: 236, class: 'knife-label', 'text-anchor': 'middle' }, 'DEATH'),
    // hinge posts
    svg('rect', { x: 64, y: 140, width: 24, height: 26, rx: 4, class: 'knife-post' }),
    svg('rect', { x: 132, y: 140, width: 24, height: 26, rx: 4, class: 'knife-post' }),
    // blade assembly swings about the hinge line (y = 152)
    svg(
      'g',
      { class: 'knife-blade' },
      svg('rect', { x: 71, y: 58, width: 10, height: 100, rx: 3, class: 'blade' }),
      svg('rect', { x: 139, y: 58, width: 10, height: 100, rx: 3, class: 'blade' }),
      svg('rect', { x: 62, y: 42, width: 96, height: 12, rx: 4, class: 'knife-bar' }),
      svg('rect', { x: 98, y: 10, width: 24, height: 40, rx: 10, class: 'knife-handle' }),
    ),
    svg('circle', { cx: 76, cy: 152, r: 5, class: 'pivot' }),
    svg('circle', { cx: 144, cy: 152, r: 5, class: 'pivot' }),
  );
}

export function buildShell(root: HTMLElement, hooks: ShellHooks): Shell {
  const guide = guideDialog(hooks);
  const anatomy = anatomyDialog();
  const help = helpDialog();

  const tapLamp = h('span', { class: 'lamp lamp-sm tap-lamp', 'aria-hidden': 'true' });
  const inputLabel = h('span', { class: 'input-label' }, 'KEYS · TOUCH');
  const vol = h('input', {
    type: 'range',
    min: 0,
    max: 1,
    step: 0.01,
    value: String(load('master', 0.85)),
    'aria-label': 'Master volume',
    class: 'master-vol',
    onInput: () => {
      const v = Number(vol.value);
      hooks.setMasterVolume(v);
      save('master', v);
    },
  });

  const links = new Map<ViewId, HTMLAnchorElement>();
  const nav = h(
    'nav',
    { class: 'tabs', 'aria-label': 'Apparatus' },
    TABS.map((t) => {
      const a = h(
        'a',
        { class: 'tab', href: `#/${t.id}`, dataset: { view: t.id } },
        h('span', { class: 'tab-num', 'aria-hidden': 'true' }, t.num),
        h('span', { class: 'tab-text' }, h('span', { class: 'tab-label' }, t.label), h('span', { class: 'tab-sub' }, t.sub)),
        h('span', { class: 'tab-lamp', 'aria-hidden': 'true' }),
      );
      links.set(t.id, a);
      return a;
    }),
  );

  const header = h(
    'header',
    { class: 'topbar' },
    h('a', { class: 'brand', href: '#/metronome', 'aria-label': 'PHASE//LOCK home' }, logo(), h('span', { class: 'tagline' }, 'The Rhythm Is Alive')),
    nav,
    h(
      'div',
      { class: 'top-tools' },
      h('div', { class: 'listening', title: 'Inputs the machine is listening to' }, tapLamp, inputLabel),
      h('label', { class: 'vol-wrap' }, h('span', { class: 'ctl-label' }, 'Master'), vol),
      h('button', { class: 'btn btn-ghost btn-small', type: 'button', onClick: () => guide.showModal() }, 'Experiments'),
      h('button', { class: 'btn btn-ghost btn-small', type: 'button', onClick: () => anatomy.showModal() }, 'Anatomy'),
      h('button', { class: 'btn btn-ghost btn-round', type: 'button', 'aria-label': 'Field manual and shortcuts', onClick: () => help.showModal() }, '?'),
    ),
  );

  const main = h('main', { class: 'stage', id: 'main' }, Object.values(hooks.views).map((v) => v.el));
  const footer = h(
    'footer',
    { class: 'colophon' },
    h('span', null, 'PHASE//LOCK · a metronome that listens back'),
    h('span', null, 'Huygens 1665 · Kuramoto 1975 · Hennig et al. 2011'),
  );
  root.append(h('a', { class: 'skip', href: '#main' }, 'Skip to apparatus'), header, main, footer, h('div', { class: 'fog', 'aria-hidden': 'true' }));

  // ── Routing ────────────────────────────────────────────────────────────────────────────────
  let current: View = hooks.views.metronome;
  const show = (id: ViewId) => {
    const next = hooks.views[id] ?? hooks.views.metronome;
    if (next !== current) current.deactivate();
    for (const v of Object.values(hooks.views)) v.el.hidden = v !== next;
    for (const [vid, a] of links) {
      if (vid === next.id) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    current = next;
    next.activate();
    document.title = `PHASE//LOCK — ${TABS.find((t) => t.id === next.id)?.label ?? ''}`;
  };
  const fromHash = () => {
    const id = location.hash.replace(/^#\/?/, '') as ViewId;
    show(id in hooks.views ? id : 'metronome');
  };
  window.addEventListener('hashchange', fromHash);
  fromHash();

  const navigate = (id: ViewId) => {
    if (location.hash !== `#/${id}`) location.hash = `#/${id}`;
    else show(id);
  };

  // ── Keyboard ───────────────────────────────────────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'INPUT' && (target as HTMLInputElement).type !== 'range' && (target as HTMLInputElement).type !== 'checkbox' && (target as HTMLInputElement).type !== 'radio') return;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (current.onKey?.(e)) return;
    if (e.repeat) return;
    switch (e.key) {
      case 'p':
      case 'P':
        e.preventDefault();
        current.togglePlay();
        break;
      case '1':
        navigate('metronome');
        break;
      case '2':
        navigate('orbit');
        break;
      case '3':
        navigate('lab');
        break;
      case '?':
        help.showModal();
        break;
    }
  });

  // ── Power-on overlay ───────────────────────────────────────────────────────────────────────
  const sw = h('button', { class: 'knife-btn', type: 'button', 'aria-describedby': 'power-hint' }, knifeSwitch(), h('span', { class: 'sr-only' }, 'Throw the switch: start audio'));
  const sparks = h('div', { class: 'sparks', 'aria-hidden': 'true' });
  const overlay = h(
    'div',
    { class: 'power', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'power-title' },
    h(
      'div',
      { class: 'power-inner' },
      h('p', { class: 'power-kicker' }, 'Laboratory of Temporal Anatomy · Est. 1665'),
      logo('h1', 'power-title'),
      h('p', { class: 'power-tag' }, 'A metronome that listens back.'),
      h('div', { class: 'knife-wrap' }, sw, sparks),
      h('p', { class: 'power-hint', id: 'power-hint' }, 'Throw the switch to bring it to life · Headphones recommended'),
    ),
  );
  document.body.append(overlay);
  sw.focus();

  let powering = false;
  sw.addEventListener('click', async () => {
    if (powering) return;
    powering = true;
    sw.classList.add('thrown');
    for (let i = 0; i < 18; i++) {
      const s = h('span', { class: 'spark' });
      const ang = Math.random() * Math.PI * 2;
      const dist = 40 + Math.random() * 90;
      s.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
      s.style.setProperty('--dy', `${Math.sin(ang) * dist - 30}px`);
      s.style.setProperty('--d', `${0.35 + Math.random() * 0.5}s`);
      s.style.left = `${Math.random() < 0.5 ? 34 : 66}%`;
      sparks.append(s);
    }
    try {
      await hooks.power();
    } catch (err) {
      console.error(err);
      powering = false;
      sw.classList.remove('thrown');
      overlay.querySelector('.power-hint')!.textContent = 'This browser refused to start audio. Try another modern browser.';
      return;
    }
    window.setTimeout(() => {
      overlay.classList.add('gone');
      const alive = h('div', { class: 'its-alive', 'aria-hidden': 'true' }, 'IT’S ALIVE!');
      document.body.append(alive);
      announce('Audio started. It is alive.');
      window.setTimeout(() => alive.remove(), 1900);
      window.setTimeout(() => overlay.remove(), 900);
      if (!load('guided', false)) {
        save('guided', true, 0);
        window.setTimeout(() => guide.showModal(), 1500);
      }
    }, 780);
  });

  return {
    current: () => current,
    navigate,
    flashTap: () => {
      tapLamp.classList.remove('flash');
      void tapLamp.offsetWidth;
      tapLamp.classList.add('flash');
    },
    setInputLabel: (text: string) => {
      inputLabel.textContent = text;
    },
    openGuide: () => guide.showModal(),
  };
}
