import { audibleTime } from '../audio/core';
import { load, save } from '../state/persist';

/**
 * The Nerves: every way of hitting PHASE//LOCK (keys, pointer, MIDI drum, microphone) becomes the
 * same TapEvent, stamped in *audible* AudioContext time so it can be compared with clicks directly.
 */

export type TapSource = 'key' | 'pointer' | 'midi' | 'mic';

export interface TapEvent {
  time: number;
  source: TapSource;
  velocity: number;
}

export interface InputSettings {
  /** extra delay to remove from key / touch / MIDI taps (e.g. Bluetooth headphones), ms */
  trimMs: number;
  /** measured mic round-trip latency, ms (−1 = not calibrated) */
  micLatencyMs: number;
  micSensitivity: number;
  /** listen only below ~1.2 kHz so the metronome's own high clicks are ignored */
  speakerSafe: boolean;
}

export const inputSettings: InputSettings = load<InputSettings>('input', {
  trimMs: 0,
  micLatencyMs: -1,
  micSensitivity: 0.6,
  speakerSafe: true,
});

export function saveInputSettings(): void {
  save('input', inputSettings);
}

type Listener = (e: TapEvent) => void;
const listeners = new Set<Listener>();

export function onTap(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(e: TapEvent): void {
  for (const fn of listeners) fn(e);
}

/** Taps from DOM / MIDI events, stamped with event.timeStamp (performance clock). */
export function tapAtPerf(perfMs: number, source: TapSource, velocity = 1): void {
  emit({ time: audibleTime(perfMs) - inputSettings.trimMs / 1000, source, velocity });
}

/** Taps already expressed in audible context time (microphone path). */
export function tapAtContext(time: number, source: TapSource, velocity = 1): void {
  emit({ time, source, velocity });
}
