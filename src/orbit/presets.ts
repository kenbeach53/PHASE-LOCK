import type { OscPatch, OrbitPatch } from './engine';
import type { VoiceId } from '../audio/voices';
import { voiceInfo } from '../audio/voices';

export function osc(voice: VoiceId, steps: number, pulses: number, extra: Partial<OscPatch> = {}): OscPatch {
  return {
    voice,
    steps,
    pulses,
    rotate: 0,
    detune: 0,
    offset: 0,
    influence: 0.8,
    wander: 0.15,
    level: 0.7,
    pan: 0,
    note: voiceInfo(voice).defaultNote,
    mute: false,
    ...extra,
  };
}

export interface PresetInfo {
  id: string;
  title: string;
  blurb: string;
  make: () => OrbitPatch;
}

/** Reich, Piano Phase (1967): E4 F♯4 B4 C♯5 D5 F♯4 E4 C♯5 B4 F♯4 D5 C♯5, relative to E4. */
const PIANO_PHASE = [0, 2, 7, 9, 10, 2, 0, 9, 7, 2, 10, 9];

export const PRESETS: PresetInfo[] = [
  {
    id: 'soup',
    title: 'Primordial Soup',
    blurb: 'Six detuned rhythm wheels with no sympathy: chaos. Raise SYMPATHY past about 40 % and a groove crawls out.',
    make: () => ({
      name: 'Primordial Soup',
      bpm: 104,
      sympathy: 0,
      room: 0.3,
      oscillators: [
        osc('kick', 8, 3, { detune: -0.02, influence: 1, level: 0.9 }),
        osc('clap', 4, 2, { rotate: 1, detune: 0.03, influence: 0.8, level: 0.6, pan: 0.1 }),
        osc('hat', 8, 8, { detune: 0.015, influence: 0.5, level: 0.42, pan: -0.25 }),
        osc('knock', 16, 5, { rotate: 2, detune: -0.035, influence: 0.6, level: 0.55, pan: 0.35 }),
        osc('bass', 16, 7, { detune: 0.025, influence: 0.7, level: 0.6, melody: [0, 12, 7, 0, 10, 7, 3] }),
        osc('bell', 12, 5, { detune: -0.012, influence: 0.4, level: 0.3, pan: -0.4, melody: [0, 3, 5, 7, 10] }),
      ],
    }),
  },
  {
    id: 'huygens',
    title: "Huygens' Clocks",
    blurb: '1665: two pendulum clocks on one beam fell into "an odd kind of sympathy". Weak coupling, slow surrender.',
    make: () => ({
      name: "Huygens' Clocks",
      bpm: 92,
      sympathy: 0.25,
      room: 0.2,
      oscillators: [
        osc('tick', 4, 4, { detune: 0.012, offset: 0, influence: 1, wander: 0.05, level: 0.8, pan: -0.5 }),
        osc('wood', 4, 4, { detune: -0.012, offset: 0.125, influence: 1, wander: 0.05, level: 0.6, pan: 0.5 }),
      ],
    }),
  },
  {
    id: 'reich',
    title: 'Piano Phase',
    blurb: "Reich's 12-note figure on two voices, one running 1.5 % fast. Zero sympathy = phasing. Add sympathy to pull them back.",
    make: () => ({
      name: 'Piano Phase',
      bpm: 100,
      sympathy: 0,
      room: 0.25,
      oscillators: [
        osc('pluck', 12, 12, { note: 64, melody: PIANO_PHASE, influence: 1, wander: 0, level: 0.38, pan: -0.6 }),
        osc('pluck', 12, 12, { note: 64, melody: PIANO_PHASE, detune: 0.015, influence: 1, wander: 0, level: 0.38, pan: 0.6 }),
      ],
    }),
  },
  {
    id: 'fireflies',
    title: 'Firefly Swarm',
    blurb: 'Eight bells, each flashing once per cycle at its own rate, like a tree of fireflies at dusk. Sympathy makes them flash as one.',
    make: () => {
      const notes = [64, 67, 69, 71, 74, 76, 79, 81];
      const det = [0.05, -0.04, 0.025, -0.06, 0.035, -0.015, 0.06, -0.03];
      return {
        name: 'Firefly Swarm',
        bpm: 150,
        sympathy: 0,
        room: 0.6,
        oscillators: notes.map((note, i) =>
          osc('bell', 1, 1, {
            note,
            detune: det[i],
            wander: 0.25,
            influence: 0.9,
            level: 0.26,
            pan: (i / 7) * 1.4 - 0.7,
          }),
        ),
      };
    },
  },
  {
    id: 'seance',
    title: 'Séance Circle',
    blurb: 'Polyrhythm 3 : 4 : 5 : 7 held together by strong sympathy. Lower it and the circle breaks.',
    make: () => ({
      name: 'Séance Circle',
      bpm: 84,
      sympathy: 0.6,
      room: 0.45,
      oscillators: [
        osc('bass', 2, 1, { note: 33, detune: 0.004, influence: 1, level: 0.75 }),
        osc('knock', 3, 3, { detune: -0.01, influence: 0.7, level: 0.6, pan: -0.4 }),
        osc('tom', 4, 4, { note: 45, detune: 0.008, influence: 0.7, level: 0.55, pan: 0.3 }),
        osc('hat', 5, 5, { detune: -0.006, influence: 0.5, level: 0.38, pan: 0.5 }),
        osc('ghost', 7, 2, { note: 62, detune: 0.012, influence: 0.4, level: 0.32, pan: -0.2, melody: [0, 3] }),
      ],
    }),
  },
  {
    id: 'heart',
    title: 'Heart of the Monster',
    blurb: 'Lub and dub are two oscillators held a fixed lag apart by their OFFSET. Wander makes the heart breathe.',
    make: () => ({
      name: 'Heart of the Monster',
      bpm: 272,
      sympathy: 0.45,
      room: 0.35,
      oscillators: [
        osc('kick', 1, 1, { note: 31, influence: 1, wander: 0.35, level: 0.95 }),
        osc('kick', 1, 1, { note: 36, offset: 0.16, influence: 1, wander: 0.35, level: 0.62 }),
        osc('ghost', 1, 1, { note: 50, detune: -0.05, influence: 0, wander: 0.4, level: 0.2 }),
      ],
    }),
  },
];

export function presetById(id: string): PresetInfo {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

/** A sensible new oscillator for the "+" button. */
export function newOscillator(index: number): OscPatch {
  const kit: [VoiceId, number, number][] = [
    ['hat', 8, 8],
    ['knock', 16, 5],
    ['clap', 4, 2],
    ['tom', 8, 3],
    ['bell', 12, 5],
    ['cowbell', 16, 3],
    ['pluck', 8, 5],
    ['ghost', 7, 2],
  ];
  const [voice, steps, pulses] = kit[index % kit.length];
  return osc(voice, steps, pulses, { detune: (Math.random() - 0.5) * 0.06, level: 0.5, pan: (Math.random() - 0.5) * 0.8 });
}
