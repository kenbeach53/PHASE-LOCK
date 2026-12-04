/** Minimal hyperscript helpers: no framework, the real-time loops stay in canvas + rAF. */

export type Child = Node | string | number | null | undefined | false | Child[];
export type Attrs = Record<string, unknown>;

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'indeterminate']);

function apply(el: Element, attrs: Attrs | null | undefined, isSvg: boolean): void {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') {
      el.setAttribute('class', String(v));
    } else if (k === 'style') {
      if (typeof v === 'string') (el as HTMLElement).style.cssText = v;
      else Object.assign((el as HTMLElement).style, v);
    } else if (k === 'dataset' && typeof v === 'object') {
      Object.assign((el as HTMLElement).dataset, v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (!isSvg && PROPS.has(k)) {
      (el as unknown as Record<string, unknown>)[k] = v;
    } else {
      el.setAttribute(k, v === true ? '' : String(v));
    }
  }
}

function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  apply(el, attrs, false);
  append(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  apply(el, attrs, true);
  append(el, children);
  return el;
}

const GREEK = /([\u0370-\u03ff]+)/;

/**
 * Text that survives `text-transform: uppercase`: Greek letters are wrapped so σ, β, α stay
 * lower-case symbols instead of turning into Σ (sum), Β and Α.
 */
export function richText(text: string): Child[] {
  return text
    .split(GREEK)
    .filter((part) => part.length > 0)
    .map((part) => (GREEK.test(part) ? h('span', { class: 'nt' }, part) : part));
}

let uid = 0;
export function nextId(prefix = 'pl'): string {
  uid += 1;
  return `${prefix}-${uid}`;
}

let liveRegion: HTMLElement | null = null;

/** Screen-reader announcement (polite live region). */
export function announce(message: string): void {
  if (!liveRegion) {
    liveRegion = h('div', { class: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' });
    document.body.append(liveRegion);
  }
  liveRegion.textContent = '';
  window.setTimeout(() => {
    if (liveRegion) liveRegion.textContent = message;
  }, 30);
}

export function prefersReducedMotion(): boolean {
  return document.documentElement.classList.contains('reduce-motion');
}

/** Transient on-screen notice (also announced). */
export function toast(message: string, kind: 'info' | 'alive' | 'warn' = 'info', ms = 3200): void {
  let host = document.querySelector<HTMLElement>('.toasts');
  if (!host) {
    host = h('div', { class: 'toasts', 'aria-hidden': 'true' });
    document.body.append(host);
  }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  host.append(t);
  announce(message);
  window.setTimeout(() => t.classList.add('out'), ms);
  window.setTimeout(() => t.remove(), ms + 600);
}
