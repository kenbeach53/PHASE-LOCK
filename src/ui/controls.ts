import { h, nextId, richText } from './dom';

/** Controls built on native inputs wherever possible, so keyboard and screen readers work for free. */

export interface Option<T extends string> {
  value: T;
  label: string;
  title?: string;
}

export class Segmented<T extends string> {
  readonly el: HTMLElement;
  private inputs = new Map<T, HTMLInputElement>();

  constructor(o: { label: string; options: Option<T>[]; value: T; onChange: (v: T) => void; className?: string }) {
    const name = nextId('seg');
    const labelId = nextId('seglabel');
    this.el = h(
      'div',
      { class: `segmented ${o.className ?? ''}`, role: 'radiogroup', 'aria-labelledby': labelId },
      h('span', { class: 'ctl-label', id: labelId }, o.label),
      h(
        'div',
        { class: 'seg-options' },
        o.options.map((opt) => {
          const input = h('input', {
            type: 'radio',
            name,
            value: opt.value,
            checked: opt.value === o.value,
            onChange: () => o.onChange(opt.value),
          });
          this.inputs.set(opt.value, input);
          return h('label', { class: 'seg', title: opt.title ?? null }, input, h('span', null, opt.label));
        }),
      ),
    );
  }

  set(v: T): void {
    const input = this.inputs.get(v);
    if (input) input.checked = true;
  }
}

export class Stepper {
  readonly el: HTMLElement;
  private readonly out: HTMLElement;
  private v: number;

  constructor(
    private readonly o: {
      label: string;
      min: number;
      max: number;
      value: number;
      onChange: (v: number) => void;
      format?: (v: number) => string;
    },
  ) {
    this.v = o.value;
    const id = nextId('step');
    this.out = h('div', {
      class: 'step-value',
      id,
      role: 'spinbutton',
      tabindex: 0,
      'aria-label': o.label,
      'aria-valuemin': o.min,
      'aria-valuemax': o.max,
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') this.change(1, e);
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') this.change(-1, e);
      },
    });
    this.el = h(
      'div',
      { class: 'stepper' },
      h('span', { class: 'ctl-label' }, o.label),
      h(
        'div',
        { class: 'step-row' },
        h('button', { class: 'step-btn', type: 'button', 'aria-label': `Decrease ${o.label}`, onClick: () => this.change(-1) }, '−'),
        this.out,
        h('button', { class: 'step-btn', type: 'button', 'aria-label': `Increase ${o.label}`, onClick: () => this.change(1) }, '+'),
      ),
    );
    this.render();
  }

  private change(d: number, e?: Event): void {
    e?.preventDefault();
    e?.stopPropagation();
    const nv = Math.min(this.o.max, Math.max(this.o.min, this.v + d));
    if (nv === this.v) return;
    this.v = nv;
    this.render();
    this.o.onChange(nv);
  }

  set(v: number): void {
    this.v = v;
    this.render();
  }

  private render(): void {
    const t = this.o.format ? this.o.format(this.v) : String(this.v);
    this.out.textContent = t;
    this.out.setAttribute('aria-valuenow', String(this.v));
    this.out.setAttribute('aria-valuetext', t);
  }
}

export class Toggle {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;

  constructor(o: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
    this.input = h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: o.checked,
      onChange: () => o.onChange(this.input.checked),
    });
    this.el = h(
      'label',
      { class: 'toggle', title: o.hint ?? null },
      this.input,
      h('span', { class: 'toggle-track', 'aria-hidden': 'true' }, h('span', { class: 'toggle-bat' })),
      h('span', { class: 'toggle-text' }, o.label),
    );
  }

  set(v: boolean): void {
    this.input.checked = v;
  }
}

export class Select<T extends string> {
  readonly el: HTMLElement;
  readonly select: HTMLSelectElement;

  constructor(o: { label: string; options: Option<T>[]; value: T; onChange: (v: T) => void; hideLabel?: boolean }) {
    const id = nextId('sel');
    this.select = h(
      'select',
      { id, onChange: () => o.onChange(this.select.value as T) },
      o.options.map((opt) => h('option', { value: opt.value, selected: opt.value === o.value }, opt.label)),
    );
    this.el = h(
      'div',
      { class: 'select' },
      h('label', { class: o.hideLabel ? 'sr-only' : 'ctl-label', for: id }, o.label),
      h('div', { class: 'select-wrap' }, this.select),
    );
  }

  set(v: T): void {
    this.select.value = v;
  }

  setOptions(options: Option<T>[], value: T): void {
    this.select.replaceChildren(...options.map((opt) => h('option', { value: opt.value, selected: opt.value === value }, opt.label)));
  }
}

export class Range {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private readonly out: HTMLElement;

  constructor(
    private readonly o: {
      label: string;
      min: number;
      max: number;
      step: number;
      value: number;
      onInput: (v: number) => void;
      format?: (v: number) => string;
      left?: string;
      right?: string;
      className?: string;
    },
  ) {
    const id = nextId('rng');
    this.input = h('input', {
      type: 'range',
      id,
      min: o.min,
      max: o.max,
      step: o.step,
      value: String(o.value),
      onInput: () => {
        const v = Number(this.input.value);
        this.render(v);
        o.onInput(v);
      },
    });
    this.out = h('output', { for: id, class: 'range-out' });
    this.el = h(
      'div',
      { class: `range ${o.className ?? ''}` },
      h('div', { class: 'range-head' }, h('label', { class: 'ctl-label', for: id }, richText(o.label)), this.out),
      this.input,
      o.left || o.right
        ? h('div', { class: 'range-ends', 'aria-hidden': 'true' }, h('span', null, o.left ?? ''), h('span', null, o.right ?? ''))
        : null,
    );
    this.render(o.value);
  }

  set(v: number): void {
    this.input.value = String(v);
    this.render(v);
  }

  private render(v: number): void {
    const t = this.o.format ? this.o.format(v) : String(v);
    this.out.textContent = t;
    this.input.setAttribute('aria-valuetext', t);
  }
}

export function button(
  label: string | Node,
  onClick: (e: MouseEvent) => void,
  attrs: Record<string, unknown> = {},
): HTMLButtonElement {
  return h('button', { type: 'button', class: 'btn', ...attrs, onClick }, label);
}

/** A labelled numeric read-out (role=status is avoided: values update many times per second). */
export function readout(label: string, initial = '—', className = ''): { el: HTMLElement; set: (v: string) => void } {
  const val = h('span', { class: 'ro-value' }, initial);
  const el = h('div', { class: `readout ${className}` }, h('span', { class: 'ro-label' }, richText(label)), val);
  let last = initial;
  return {
    el,
    set: (v: string) => {
      if (v !== last) {
        val.textContent = v;
        last = v;
      }
    },
  };
}
