/**
 * Tiny localStorage persistence. Stored data is treated as untrusted: it is merged onto the
 * defaults key by key, and only values of the same type as the default are accepted.
 */

const PREFIX = 'phaselock.v1.';
const timers = new Map<string, number>();

function sanitize<T>(fallback: T, raw: unknown): T {
  if (Array.isArray(fallback)) {
    if (!Array.isArray(raw)) return clone(fallback);
    // Arrays of primitives: accept elements of the matching type.
    if (fallback.length > 0 && typeof fallback[0] !== 'object') {
      const t = typeof fallback[0];
      return raw.filter((x) => typeof x === t) as unknown as T;
    }
    return raw as T;
  }
  if (fallback !== null && typeof fallback === 'object') {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return clone(fallback);
    const out: Record<string, unknown> = { ...(fallback as Record<string, unknown>) };
    for (const [k, v] of Object.entries(fallback as Record<string, unknown>)) {
      if (k in (raw as Record<string, unknown>)) out[k] = sanitize(v, (raw as Record<string, unknown>)[k]);
    }
    return out as T;
  }
  if (typeof raw === typeof fallback) {
    if (typeof raw === 'number' && !Number.isFinite(raw)) return fallback;
    return raw as T;
  }
  return fallback;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return clone(fallback);
    return sanitize(fallback, JSON.parse(raw));
  } catch {
    return clone(fallback);
  }
}

/** Untyped load for free-form data the caller validates itself. */
export function loadRaw(key: string): unknown {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function save(key: string, value: unknown, debounceMs = 250): void {
  const prev = timers.get(key);
  if (prev !== undefined) window.clearTimeout(prev);
  timers.set(
    key,
    window.setTimeout(() => {
      timers.delete(key);
      try {
        localStorage.setItem(PREFIX + key, JSON.stringify(value));
      } catch {
        /* storage full or disabled: the app still works, it just forgets */
      }
    }, debounceMs),
  );
}
