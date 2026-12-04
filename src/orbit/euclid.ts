/**
 * Euclidean rhythm E(pulses, steps): spreads `pulses` onsets as evenly as possible over `steps`
 * (Toussaint, 2005). Uses the Bresenham formulation, which yields a rotation of Bjorklund's pattern
 * with an onset on step 0. `rotate` delays the pattern by that many steps.
 */
export function euclid(steps: number, pulses: number, rotate = 0): boolean[] {
  const n = Math.max(1, Math.floor(steps));
  const k = Math.max(0, Math.min(n, Math.floor(pulses)));
  const base: boolean[] = [];
  for (let i = 0; i < n; i++) base.push(k > 0 && (i * k) % n < k);
  const r = ((Math.floor(rotate) % n) + n) % n;
  const out: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) out[i] = base[(i - r + n) % n];
  return out;
}

export function patternString(p: readonly boolean[]): string {
  return p.map((x) => (x ? 'x' : '.')).join('');
}
