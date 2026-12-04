import { h, nextId, richText, svg } from './dom';

/**
 * Bakelite knob on a brass scale. Accessible as an ARIA slider:
 * arrows = 1 step, Page Up/Down = 10 steps, Home/End = limits, double-click = reset.
 * Drag vertically (or horizontally); hold Shift for fine control; mouse wheel works on hover.
 */

export interface KnobOptions {
  label: string;
  min: number;
  max: number;
  value: number;
  step?: number;
  defaultValue?: number;
  format?: (v: number) => string;
  ariaText?: (v: number) => string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  scale?: { at: number; text: string }[];
  ticks?: number;
  hint?: string;
  onInput: (v: number) => void;
}

const START = -135;
const SWEEP = 270;

function polar(r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [60 + r * Math.cos(a), 60 + r * Math.sin(a)];
}

function arcPath(r: number, from: number, to: number): string {
  const [x0, y0] = polar(r, from);
  const [x1, y1] = polar(r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export class Knob {
  readonly el: HTMLElement;
  readonly face: HTMLElement;
  private readonly o: KnobOptions;
  private readonly rotor: SVGGElement;
  private readonly arc: SVGPathElement;
  private readonly valueEl: HTMLElement;
  private v: number;

  constructor(o: KnobOptions) {
    this.o = o;
    this.v = o.value;
    const ticks = o.ticks ?? 11;
    const tickEls: SVGElement[] = [];
    for (let i = 0; i < ticks; i++) {
      const deg = START + (SWEEP * i) / (ticks - 1);
      const major = i === 0 || i === ticks - 1 || i === (ticks - 1) / 2;
      const [x0, y0] = polar(major ? 47 : 49, deg);
      const [x1, y1] = polar(54, deg);
      tickEls.push(svg('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: major ? 'kt major' : 'kt' }));
    }
    const scaleEls = (o.scale ?? []).map((s) => {
      const deg = START + SWEEP * this.norm(s.at);
      const [x, y] = polar(63, deg);
      return svg('text', { x, y, class: 'ks', 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, s.text);
    });
    this.arc = svg('path', { class: 'karc', d: arcPath(42, START, START + 0.01) });
    const knurl = svg('circle', { cx: 60, cy: 60, r: 35.5, class: 'kknurl' });
    this.rotor = svg(
      'g',
      { class: 'krotor' },
      knurl,
      svg('line', { x1: 60, y1: 30, x2: 60, y2: 44, class: 'kpointer' }),
      svg('circle', { cx: 60, cy: 29.5, r: 2.4, class: 'kdot' }),
    );
    const id = nextId('knob');
    const svgEl = svg(
      'svg',
      { viewBox: '-16 -12 152 144', class: 'knob-svg', 'aria-hidden': 'true', focusable: 'false' },
      svg('path', { class: 'ktrack', d: arcPath(42, START, START + SWEEP) }),
      this.arc,
      ...tickEls,
      ...scaleEls,
      svg('circle', { cx: 60, cy: 62, r: 37, class: 'kshadow' }),
      svg('circle', { cx: 60, cy: 60, r: 36, class: 'kbody' }),
      this.rotor,
      svg('circle', { cx: 60, cy: 60, r: 11, class: 'kcap' }),
    );
    this.face = h(
      'div',
      {
        class: 'knob-face',
        role: 'slider',
        tabindex: 0,
        id,
        'aria-label': o.label,
        'aria-valuemin': o.min,
        'aria-valuemax': o.max,
        title: o.hint ?? `${o.label}: drag, scroll or use the arrow keys. Double-click to reset.`,
      },
      svgEl,
    );
    this.valueEl = h('div', { class: 'knob-value', 'aria-hidden': 'true' });
    this.el = h(
      'div',
      { class: `knob knob-${o.size ?? 'md'}` },
      this.face,
      h('span', { class: 'knob-label', 'aria-hidden': 'true' }, richText(o.label)),
      this.valueEl,
    );
    this.bind();
    this.render();
  }

  get value(): number {
    return this.v;
  }

  private norm(v: number): number {
    return (v - this.o.min) / (this.o.max - this.o.min || 1);
  }

  private quantize(v: number): number {
    const step = this.o.step ?? 0;
    let q = Math.min(this.o.max, Math.max(this.o.min, v));
    if (step > 0) q = Math.round((q - this.o.min) / step) * step + this.o.min;
    return Number(q.toFixed(6));
  }

  set(v: number, emit = false): void {
    const q = this.quantize(v);
    if (q === this.v && !emit) {
      this.render();
      return;
    }
    this.v = q;
    this.render();
    if (emit) this.o.onInput(q);
  }

  private render(): void {
    const n = this.norm(this.v);
    const deg = START + SWEEP * n;
    this.rotor.setAttribute('transform', `rotate(${deg.toFixed(2)} 60 60)`);
    this.arc.setAttribute('d', arcPath(42, START, Math.max(START + 0.01, deg)));
    const text = this.o.format ? this.o.format(this.v) : String(this.v);
    this.valueEl.textContent = text;
    this.face.setAttribute('aria-valuenow', String(this.v));
    this.face.setAttribute('aria-valuetext', this.o.ariaText ? this.o.ariaText(this.v) : text);
  }

  private bind(): void {
    const range = this.o.max - this.o.min;
    const step = this.o.step && this.o.step > 0 ? this.o.step : range / 100;
    let startY = 0;
    let startX = 0;
    let startV = 0;
    let dragging = false;

    this.face.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      startY = e.clientY;
      startX = e.clientX;
      startV = this.v;
      this.face.setPointerCapture(e.pointerId);
      this.face.classList.add('active');
      this.face.focus({ preventScroll: true });
      e.preventDefault();
    });
    this.face.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const delta = startY - e.clientY + (e.clientX - startX) * 0.6;
      const px = e.shiftKey ? 900 : 220;
      this.set(startV + (delta / px) * range, true);
    });
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      this.face.classList.remove('active');
      if (this.face.hasPointerCapture(e.pointerId)) this.face.releasePointerCapture(e.pointerId);
    };
    this.face.addEventListener('pointerup', end);
    this.face.addEventListener('pointercancel', end);
    this.face.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        this.set(this.v + dir * step * (e.shiftKey ? 1 : Math.max(1, Math.round(range / step / 60))), true);
      },
      { passive: false },
    );
    this.face.addEventListener('dblclick', () => {
      if (this.o.defaultValue !== undefined) this.set(this.o.defaultValue, true);
    });
    this.face.addEventListener('keydown', (e) => {
      let next: number | null = null;
      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowRight':
          next = this.v + step;
          break;
        case 'ArrowDown':
        case 'ArrowLeft':
          next = this.v - step;
          break;
        case 'PageUp':
          next = this.v + step * 10;
          break;
        case 'PageDown':
          next = this.v - step * 10;
          break;
        case 'Home':
          next = this.o.min;
          break;
        case 'End':
          next = this.o.max;
          break;
      }
      if (next !== null) {
        e.preventDefault();
        e.stopPropagation();
        this.set(next, true);
      }
    });
  }
}
