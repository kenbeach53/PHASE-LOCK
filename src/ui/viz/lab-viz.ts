import { Surface } from '../canvas';
import { spectrum } from '../../dsp/stats';

const TAU = Math.PI * 2;

export interface PenRow {
  label: string;
  values: number[];
  ink: string;
  active: boolean;
}

/** Three-pen polygraph on scrolling chart paper. */
export class Polygraph {
  private readonly surf: Surface;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(rows: PenRow[], rangeMs: number, scroll: number): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const paper = ctx.createLinearGradient(0, 0, 0, h);
    paper.addColorStop(0, '#f1e7cc');
    paper.addColorStop(1, '#e2d3aa');
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, w, h);
    const left = 54;
    // Grid scrolls with the pulses
    const cell = 14;
    const off = (scroll * cell) % cell;
    ctx.strokeStyle = 'rgba(179,36,44,0.12)';
    ctx.lineWidth = 1;
    for (let x = left - off; x < w; x += cell) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    const rowH = h / rows.length;
    rows.forEach((row, i) => {
      const mid = rowH * (i + 0.5);
      ctx.strokeStyle = 'rgba(179,36,44,0.12)';
      for (let k = -2; k <= 2; k++) {
        const y = mid + (k / 2) * (rowH / 2 - 8);
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(43,33,22,0.35)';
      ctx.beginPath();
      ctx.moveTo(left, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();
      if (i > 0) {
        ctx.strokeStyle = 'rgba(43,33,22,0.35)';
        ctx.beginPath();
        ctx.moveTo(0, rowH * i);
        ctx.lineTo(w, rowH * i);
        ctx.stroke();
      }
      ctx.fillStyle = '#2b2116';
      ctx.font = '15px "IM Fell English SC", serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.label, 10, mid);
      const vals = row.values;
      if (vals.length < 2) return;
      const dx = (w - left - 18) / (vals.length - 1);
      const yOf = (ms: number) => mid - (Math.max(-rangeMs, Math.min(rangeMs, ms)) / rangeMs) * (rowH / 2 - 8);
      ctx.beginPath();
      vals.forEach((v, k) => {
        const x = left + k * dx;
        if (k === 0) ctx.moveTo(x, yOf(v));
        else ctx.lineTo(x, yOf(v));
      });
      ctx.lineJoin = 'round';
      ctx.lineWidth = row.active ? 2 : 1.2;
      ctx.strokeStyle = row.ink;
      ctx.globalAlpha = row.active ? 0.95 : 0.35;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (row.active) {
        const x = left + (vals.length - 1) * dx;
        const y = yOf(vals[vals.length - 1]);
        ctx.fillStyle = row.ink;
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(43,33,22,0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(w - 2, y - 14);
        ctx.stroke();
      }
    });
    ctx.fillStyle = 'rgba(43,33,22,0.6)';
    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`±${rangeMs} ms`, w - 6, 10);
  }
}

export interface LagSeries {
  values: Float64Array | number[];
  color: string;
  label: string;
}

/** Lag plot ε[k] vs ε[k+1]: a round cloud means independent, a diagonal smear means correlated. */
export class LagPlot {
  private readonly surf: Surface;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(series: LagSeries[], points = 700): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const size = Math.min(w - 30, h - 50);
    const x0 = (w - size) / 2 + 6;
    const y0 = 28;
    const lim = 3.2;
    const px = (v: number) => x0 + ((v + lim) / (2 * lim)) * size;
    const py = (v: number) => y0 + size - ((v + lim) / (2 * lim)) * size;
    ctx.strokeStyle = 'rgba(124,255,154,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y0, size, size);
    ctx.beginPath();
    ctx.moveTo(px(0), y0);
    ctx.lineTo(px(0), y0 + size);
    ctx.moveTo(x0, py(0));
    ctx.lineTo(x0 + size, py(0));
    ctx.stroke();
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(px(-lim), py(-lim));
    ctx.lineTo(px(lim), py(lim));
    ctx.stroke();
    ctx.setLineDash([]);
    for (const s of series) {
      ctx.fillStyle = s.color;
      const n = Math.min(points, s.values.length - 1);
      ctx.globalAlpha = 0.55;
      for (let k = 0; k < n; k++) {
        ctx.fillRect(px(s.values[k]) - 1, py(s.values[k + 1]) - 1, 2, 2);
      }
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(232,220,192,0.6)';
    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('deviation of beat k  →', w / 2, h - 4);
    ctx.save();
    ctx.translate(10, h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('beat k + 1  →', 0, 0);
    ctx.restore();
  }
}

/** Log-log power spectrum with fitted slopes (slope −β). */
export class SpectrumPlot {
  private readonly surf: Surface;
  private cacheKey = '';
  private cache: { color: string; label: string; spec: ReturnType<typeof spectrum> }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(series: LagSeries[], key: string): void {
    if (!this.surf.begin()) return;
    if (key !== this.cacheKey) {
      this.cache = series.map((s) => ({ color: s.color, label: s.label, spec: spectrum(s.values, 20) }));
      this.cacheKey = key;
    }
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const padL = 30;
    const padB = 20;
    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of this.cache)
      for (const p of c.spec.power) {
        const lp = Math.log10(p);
        minP = Math.min(minP, lp);
        maxP = Math.max(maxP, lp);
      }
    if (!Number.isFinite(minP)) return;
    const padT = 30;
    const fMin = Math.log10(1 / 4096);
    const fMax = Math.log10(0.5);
    const x = (lf: number) => padL + ((lf - fMin) / (fMax - fMin)) * (w - padL - 8);
    const y = (lp: number) => padT + (1 - (lp - minP) / (maxP - minP || 1)) * (h - padT - padB);
    ctx.strokeStyle = 'rgba(124,255,154,0.1)';
    for (let d = Math.ceil(fMin); d <= 0; d++) {
      ctx.beginPath();
      ctx.moveTo(x(d), padT);
      ctx.lineTo(x(d), h - padB);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(232,220,192,0.55)';
    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('log frequency →', (w + padL) / 2, h - 5);
    ctx.save();
    ctx.translate(10, h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('log power →', 0, 0);
    ctx.restore();
    for (const c of this.cache) {
      ctx.fillStyle = c.color;
      c.spec.freqs.forEach((f, i) => {
        ctx.beginPath();
        ctx.arc(x(Math.log10(f)), y(Math.log10(c.spec.power[i])), 2.6, 0, TAU);
        ctx.fill();
      });
      const lf0 = Math.log10(c.spec.freqs[0]);
      const lf1 = Math.log10(c.spec.freqs[c.spec.freqs.length - 1]);
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x(lf0), y(c.spec.intercept - c.spec.beta * lf0));
      ctx.lineTo(x(lf1), y(c.spec.intercept - c.spec.beta * lf1));
      ctx.stroke();
    }
  }
}
