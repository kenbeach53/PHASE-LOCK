import '@fontsource/im-fell-english-sc/400.css';
import '@fontsource/im-fell-english/400.css';
import '@fontsource/im-fell-english/400-italic.css';
import '@fontsource/share-tech-mono/400.css';
import '@fontsource/special-elite/400.css';
import './styles/base.css';
import './styles/components.css';
import './styles/views.css';

import { startClock } from './audio/clock';
import { audibleTime, getCore, initAudio, setMasterVolume } from './audio/core';
import { playPowerUp } from './audio/voices';
import { DEFAULT_METRONOME, Metronome, sanitizeMetronome, type MetronomeSettings } from './engines/metronome';
import { DEFAULT_LAB, LabEngine, sanitizeLab, type LabSettings } from './lab/engine';
import { OrbitEngine } from './orbit/engine';
import { PRESETS } from './orbit/presets';
import { decodePatch, sanitizePatch } from './orbit/share';
import { load, loadRaw, save } from './state/persist';
import { svg } from './ui/dom';
import { buildShell, type Shell } from './ui/shell';
import { createLabView } from './ui/views/lab-view';
import { createMetronomeView } from './ui/views/metronome-view';
import { createOrbitView } from './ui/views/orbit-view';

// Reduced motion: honour the OS setting (CSS + canvas effects read this class).
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const applyMotion = () => document.documentElement.classList.toggle('reduce-motion', motion.matches);
applyMotion();
motion.addEventListener('change', applyMotion);

// Shared SVG paint servers for the knobs.
document.body.prepend(
  svg(
    'svg',
    { width: 0, height: 0, style: 'position:absolute', 'aria-hidden': 'true', focusable: 'false' },
    svg(
      'defs',
      null,
      svg(
        'radialGradient',
        { id: 'pl-bakelite', cx: '40%', cy: '32%', r: '75%' },
        svg('stop', { offset: '0', 'stop-color': '#4a4038' }),
        svg('stop', { offset: '0.45', 'stop-color': '#1b1714' }),
        svg('stop', { offset: '1', 'stop-color': '#050404' }),
      ),
      svg(
        'radialGradient',
        { id: 'pl-brass', cx: '35%', cy: '30%', r: '75%' },
        svg('stop', { offset: '0', 'stop-color': '#fff1c9' }),
        svg('stop', { offset: '0.5', 'stop-color': '#c9a46a' }),
        svg('stop', { offset: '1', 'stop-color': '#5d4019' }),
      ),
    ),
  ),
);

// ── Engines ──────────────────────────────────────────────────────────────────────────────────
const metro = new Metronome(sanitizeMetronome(load<MetronomeSettings>('metronome', DEFAULT_METRONOME)));

let sharedPatch = null;
const shareMatch = location.hash.match(/^#\/orbit\?p=([A-Za-z0-9_-]+)/);
if (shareMatch) {
  sharedPatch = decodePatch(shareMatch[1]);
  history.replaceState(null, '', `${location.pathname}${location.search}#/orbit`);
}
const orbit = new OrbitEngine(sharedPatch ?? sanitizePatch(loadRaw('orbit')) ?? PRESETS[0].make());
const lab = new LabEngine(sanitizeLab(load<LabSettings>('lab', DEFAULT_LAB)));

// ── Views + shell ────────────────────────────────────────────────────────────────────────────
let shell: Shell | null = null;
const views = {
  metronome: createMetronomeView({
    metro,
    flashTap: () => shell?.flashTap(),
    setInputLabel: (t) => shell?.setInputLabel(t),
    persist: () => save('metronome', metro.s),
  }),
  orbit: createOrbitView({ engine: orbit, persist: () => save('orbit', orbit.patch) }),
  lab: createLabView({ lab, persist: () => save('lab', lab.s) }),
};

const app = document.getElementById('app');
if (!app) throw new Error('#app missing');

shell = buildShell(app, {
  views,
  power: async () => {
    const core = await initAudio();
    setMasterVolume(load('master', 0.85));
    startClock();
    playPowerUp(core, core.master);
  },
  experiments: {
    lab: () => {
      shell?.navigate('lab');
      views.lab.startExperiment();
    },
    seance: () => {
      shell?.navigate('metronome');
      views.metronome.startSeance();
    },
    creature: () => {
      shell?.navigate('orbit');
      views.orbit.startCreature();
    },
  },
  setMasterVolume,
});

if (sharedPatch) shell.navigate('orbit');

// ── Render loop: every frame reads the audible audio clock ──────────────────────────────────
const loop = () => {
  const now = getCore() ? audibleTime() : 0;
  try {
    shell?.current().frame(now);
  } catch (err) {
    console.error('[frame]', err);
  }
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
