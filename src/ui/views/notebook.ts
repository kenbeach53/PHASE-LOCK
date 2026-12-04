import { h } from '../dom';

/** A typewritten lab-notebook card: procedure steps plus a live observation line. */
export function notebook(title: string, steps: string[], observation: string): { el: HTMLElement; observe: (text: string) => void } {
  const obs = h('p', { class: 'nb-obs' }, observation);
  const el = h(
    'aside',
    { class: 'notebook paper' },
    h('h3', { class: 'nb-title' }, title),
    h('p', { class: 'nb-kicker' }, 'Procedure'),
    h('ol', { class: 'nb-steps' }, steps.map((s) => h('li', null, s))),
    h('p', { class: 'nb-kicker' }, 'Observation'),
    obs,
  );
  let last = observation;
  return {
    el,
    observe: (text: string) => {
      if (text !== last) {
        obs.textContent = text;
        last = text;
      }
    },
  };
}

export function plate(text: string, extra?: HTMLElement | null): HTMLElement {
  return h('header', { class: 'plate' }, h('span', { class: 'plate-text' }, text), extra ?? null);
}

/** Nixie-tube style numeric display. Unlit cathodes glow faintly behind the lit digit. */
export class Nixie {
  readonly el: HTMLElement;
  private tubes: HTMLElement[] = [];
  private last = '';

  constructor(private readonly digits: number, label: string) {
    this.el = h('div', { class: 'nixie', role: 'img', 'aria-label': label });
    for (let i = 0; i < digits; i++) {
      const tube = h(
        'span',
        { class: 'tube' },
        h('span', { class: 'cathodes', 'aria-hidden': 'true' }, '8'),
        h('span', { class: 'lit' }, '0'),
        h('span', { class: 'dp' }),
      );
      this.tubes.push(tube);
      this.el.append(tube);
    }
  }

  /** Show a number; `decimals` digits after the point use the last tubes. */
  show(value: number, decimals = 0, label?: string): void {
    const text = value.toFixed(decimals);
    if (text === this.last) return;
    this.last = text;
    const [intPart, frac = ''] = text.split('.');
    const chars = (intPart + frac).padStart(this.digits, ' ').slice(-this.digits).split('');
    const pointAt = frac ? this.digits - frac.length - 1 : -1;
    chars.forEach((c, i) => {
      const tube = this.tubes[i];
      const lit = tube.querySelector('.lit') as HTMLElement;
      lit.textContent = c === ' ' ? '' : c;
      tube.classList.toggle('off', c === ' ');
      tube.classList.toggle('point', i === pointAt);
    });
    if (label) this.el.setAttribute('aria-label', label);
  }
}
