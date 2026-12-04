import { VOICES, type VoiceId } from '../audio/voices';
import { MAX_OSC, type OrbitPatch, type OscPatch } from './engine';

/** Patches arrive from URLs and localStorage: treat them as untrusted and rebuild them field by field. */

const VOICE_IDS = new Set<string>(VOICES.map((v) => v.id));

function num(v: unknown, lo: number, hi: number, fallback: number, integer = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  const c = Math.min(hi, Math.max(lo, v));
  return integer ? Math.round(c) : c;
}

function sanitizeOsc(raw: unknown): OscPatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.voice !== 'string' || !VOICE_IDS.has(o.voice)) return null;
  const steps = num(o.steps, 1, 16, 4, true);
  const melody = Array.isArray(o.melody)
    ? o.melody
        .filter((m): m is number => typeof m === 'number' && Number.isFinite(m))
        .slice(0, 16)
        .map((m) => Math.round(Math.min(24, Math.max(-24, m))))
    : undefined;
  return {
    voice: o.voice as VoiceId,
    steps,
    pulses: num(o.pulses, 0, steps, steps, true),
    rotate: num(o.rotate, 0, steps - 1, 0, true),
    detune: num(o.detune, -0.12, 0.12, 0),
    offset: num(o.offset, 0, 1, 0),
    influence: num(o.influence, 0, 1, 0.8),
    wander: num(o.wander, 0, 1, 0.15),
    level: num(o.level, 0, 1, 0.7),
    pan: num(o.pan, -1, 1, 0),
    note: num(o.note, 24, 96, 60, true),
    melody: melody && melody.length ? melody : undefined,
    mute: o.mute === true,
  };
}

export function sanitizePatch(raw: unknown): OrbitPatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!Array.isArray(p.oscillators)) return null;
  const oscillators = p.oscillators.slice(0, MAX_OSC).map(sanitizeOsc).filter((o): o is OscPatch => o !== null);
  if (oscillators.length === 0) return null;
  return {
    name: typeof p.name === 'string' ? p.name.slice(0, 40) : 'Shared specimen',
    bpm: num(p.bpm, 30, 320, 104),
    sympathy: num(p.sympathy, 0, 1, 0),
    room: num(p.room, 0, 1, 0.3),
    oscillators,
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function encodePatch(p: OrbitPatch): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(p)));
}

export function decodePatch(s: string): OrbitPatch | null {
  if (s.length > 8000) return null;
  try {
    return sanitizePatch(JSON.parse(new TextDecoder().decode(fromBase64Url(s))));
  } catch {
    return null;
  }
}
