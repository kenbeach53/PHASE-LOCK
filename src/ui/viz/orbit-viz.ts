import { Surface, OSC_COLORS, INK } from '../canvas';
import type { Hit, OscPatch } from '../../orbit/engine';

const TAU = Math.PI * 2;

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function bolt(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, jag: number, segs = 7): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  for (let i = 1; i < segs; i++) {
    const f = i / segs;
    const off = (Math.random() - 0.5) * jag * Math.sin(Math.PI * f) * 2;
    ctx.lineTo(x0 + dx * f + nx * off, y0 + dy * f + ny * off);
  }
  ctx.lineTo(x1, y1);
}

export interface OrreryState {
  now: number;
  phases: number[];
  oscs: OscPatch[];
  patterns: boolean[][];
  r: number;
  psi: number;
  K: number;
  freqs: number[];
  hits: Hit[];
  shocks: number[];
  locked: boolean;
  lockFlash: number;
  reduced: boolean;
}

/** The orrery: one ring per oscillator, drawn in the offset frame ψ = φ + δ so lock = alignment. */
export class Orrery {
  private readonly surf: Surface;
  private bg: HTMLCanvasElement | null = null;
  private bgKey = '';
  private jitterSeed = 0;
  private lastJitter = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  private background(w: number, h: number): HTMLCanvasElement {
    const key = `${w}x${h}@${this.surf.dpr}`;
    if (this.bg && key === this.bgKey) return this.bg;
    const c = document.createElement('canvas');
    const dpr = this.surf.dpr;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const x = c.getContext('2d')!;
    x.scale(dpr, dpr);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 6;
    // Brass astrolabe rim
    const rim = x.createRadialGradient(cx, cy, R - 16, cx, cy, R);
    rim.addColorStop(0, '#5a4220');
    rim.addColorStop(0.5, '#d9b77e');
    rim.addColorStop(1, '#4b3517');
    x.fillStyle = rim;
    x.beginPath();
    x.arc(cx, cy, R, 0, TAU);
    x.arc(cx, cy, R - 14, 0, TAU, true);
    x.fill();
    x.strokeStyle = '#2a1c0b';
    x.lineWidth = 1;
    for (let d = 0; d < 360; d += 5) {
      const a = (d * Math.PI) / 180;
      const long = d % 30 === 0;
      x.beginPath();
      x.moveTo(cx + Math.cos(a) * (R - 14), cy + Math.sin(a) * (R - 14));
      x.lineTo(cx + Math.cos(a) * (R - (long ? 4 : 9)), cy + Math.sin(a) * (R - (long ? 4 : 9)));
      x.stroke();
    }
    x.fillStyle = '#2a1c0b';
    x.font = '9px "Share Tech Mono", monospace';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    for (let q = 0; q < 4; q++) {
      const a = (q / 4) * TAU - Math.PI / 2;
      x.fillText(['0', '¼', '½', '¾'][q], cx + Math.cos(a) * (R - 21), cy + Math.sin(a) * (R - 21) + 0.5);
    }
    // Polar grid on the "glass"
    x.strokeStyle = 'rgba(124,255,154,0.05)';
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU;
      x.beginPath();
      x.moveTo(cx, cy);
      x.lineTo(cx + Math.cos(a) * (R - 26), cy + Math.sin(a) * (R - 26));
      x.stroke();
    }
    this.bg = c;
    this.bgKey = key;
    return c;
  }

  draw(s: OrreryState): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    ctx.drawImage(this.background(w, h), 0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const outer = Math.min(w, h) / 2 - 34;
    const inner = outer * 0.2;
    const n = s.phases.length;
    if (n === 0) return;
    const ringR = (i: number) => inner + ((i + 0.6) / n) * (outer - inner);
    const angle = (p: number) => TAU * p - Math.PI / 2;
    const pos = (i: number, p: number) => {
      const r = ringR(i);
      const a = angle(p);
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as const;
    };
    const psiOf = (i: number) => s.phases[i] + s.oscs[i].offset;

    // Rings + step studs
    for (let i = 0; i < n; i++) {
      const o = s.oscs[i];
      const col = OSC_COLORS[i % OSC_COLORS.length];
      const r = ringR(i);
      ctx.strokeStyle = rgba(col, o.mute ? 0.08 : 0.16);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.stroke();
      const pat = s.patterns[i] ?? [];
      for (let k = 0; k < o.steps; k++) {
        const p = k / o.steps + o.offset;
        const [x, y] = pos(i, p);
        if (pat[k]) {
          let glow = 0;
          for (let j = s.hits.length - 1; j >= 0; j--) {
            const hit = s.hits[j];
            if (hit.t > s.now) continue;
            if (s.now - hit.t > 0.35) break;
            if (hit.osc === i && hit.step === k) {
              glow = Math.max(glow, 1 - (s.now - hit.t) / 0.35);
            }
          }
          if (glow > 0 && !o.mute) {
            // An expanding ripple, so a struck stud never looks like a planet.
            ctx.strokeStyle = rgba(col, 0.75 * glow);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(x, y, 5 + 13 * (1 - glow), 0, TAU);
            ctx.stroke();
          }
          ctx.fillStyle = glow > 0 ? col : rgba('#c9a46a', o.mute ? 0.3 : 0.85);
          ctx.beginPath();
          ctx.arc(x, y, k === 0 ? 4.2 : 3.2, 0, TAU);
          ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(232,220,192,0.18)';
          ctx.beginPath();
          ctx.arc(x, y, 1.4, 0, TAU);
          ctx.fill();
        }
      }
    }

    // Coupling arcs: tension ∝ K · c_j · |sin Δ| — they fade away once the system is locked.
    if (s.K > 0.002 && n > 1) {
      if (!s.reduced || s.now - this.lastJitter > 0.5) {
        this.jitterSeed++;
        this.lastJitter = s.now;
      }
      ctx.lineWidth = 1.2;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const d = psiOf(j) - psiOf(i);
          const tension = Math.sqrt(s.K) * Math.abs(Math.sin(TAU * d)) * Math.max(s.oscs[i].influence, s.oscs[j].influence);
          if (tension < 0.03) continue;
          const [x0, y0] = pos(i, psiOf(i));
          const [x1, y1] = pos(j, psiOf(j));
          ctx.strokeStyle = `rgba(170,210,255,${Math.min(0.55, tension)})`;
          bolt(ctx, x0, y0, x1, y1, 6 + 14 * Math.min(1, tension));
          ctx.stroke();
        }
      }
    }

    // Mean-field hand: length = r
    const ha = angle(s.psi);
    const handLen = inner * 0.6 + s.r * (outer - inner * 0.6);
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(201,164,106,${0.25 + 0.6 * s.r})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ha) * handLen, cy + Math.sin(ha) * handLen);
    ctx.stroke();
    if (s.locked) {
      ctx.strokeStyle = 'rgba(124,255,154,0.35)';
      ctx.lineWidth = 9;
      ctx.stroke();
    }

    // Planets with trails
    for (let i = 0; i < n; i++) {
      const o = s.oscs[i];
      const col = OSC_COLORS[i % OSC_COLORS.length];
      const p = psiOf(i);
      const trail = Math.min(0.2, Math.max(0.02, (s.freqs[i] || 0.4) * 0.22));
      for (let k = 8; k >= 1; k--) {
        const [tx, ty] = pos(i, p - (trail * k) / 8);
        ctx.fillStyle = rgba(col, (o.mute ? 0.05 : 0.14) * (1 - k / 9));
        ctx.beginPath();
        ctx.arc(tx, ty, 6 - k * 0.4, 0, TAU);
        ctx.fill();
      }
      const [x, y] = pos(i, p);
      const g = ctx.createRadialGradient(x, y, 0, x, y, 16);
      g.addColorStop(0, rgba(col, o.mute ? 0.25 : 0.65));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, TAU);
      ctx.fill();
      ctx.fillStyle = o.mute ? rgba(col, 0.45) : col;
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,12,10,0.8)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Core
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, inner * 0.75);
    core.addColorStop(0, s.locked ? 'rgba(124,255,154,0.55)' : 'rgba(255,179,71,0.35)');
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, inner * 0.75, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#e8dcc0';
    ctx.font = `${Math.max(11, inner * 0.32)}px "Share Tech Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`r ${s.r.toFixed(2)}`, cx, cy);

    // Galvanic shock bolts
    for (const t of s.shocks) {
      const age = s.now - t;
      if (age < 0 || age > 0.45) continue;
      const a = 1 - age / 0.45;
      ctx.strokeStyle = `rgba(210,235,255,${0.85 * a})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < n; i++) {
        const [x, y] = pos(i, psiOf(i));
        const ra = Math.random() * TAU;
        bolt(ctx, cx + Math.cos(ra) * (outer + 20), cy + Math.sin(ra) * (outer + 20), x, y, 22, 9);
        ctx.stroke();
      }
    }

    // Lock flash: bolts from the core to every planet
    if (s.lockFlash > 0.02) {
      ctx.strokeStyle = `rgba(200,255,220,${0.8 * s.lockFlash})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < n; i++) {
        const [x, y] = pos(i, psiOf(i));
        bolt(ctx, cx, cy, x, y, 16, 8);
        ctx.stroke();
      }
      const fl = ctx.createRadialGradient(cx, cy, 0, cx, cy, outer);
      fl.addColorStop(0, `rgba(190,255,215,${0.25 * s.lockFlash})`);
      fl.addColorStop(1, 'rgba(190,255,215,0)');
      ctx.fillStyle = fl;
      ctx.beginPath();
      ctx.arc(cx, cy, outer, 0, TAU);
      ctx.fill();
    }
  }
}

/** Player-piano roll: punched holes scroll past a brass reading bar. */
export class PianoRoll {
  private readonly surf: Surface;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(now: number, hits: Hit[], oscs: OscPatch[], running: boolean): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const n = Math.max(1, oscs.length);
    const labelW = 92;
    const past = 6;
    const future = 0.25;
    const x = (t: number) => labelW + ((t - (now - past)) / (past + future)) * (w - labelW);
    const rowH = (h - 12) / n;
    const rowY = (i: number) => 6 + rowH * (i + 0.5);

    // Paper
    const paper = ctx.createLinearGradient(0, 0, 0, h);
    paper.addColorStop(0, '#efe4c8');
    paper.addColorStop(1, '#dccb9f');
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, w, h);
    // Sprocket holes
    ctx.fillStyle = 'rgba(43,33,22,0.18)';
    const scroll = ((now * 40) % 24) / 24;
    for (let sx = labelW - scroll * 24; sx < w; sx += 24) {
      ctx.fillRect(sx, 1, 8, 3);
      ctx.fillRect(sx, h - 4, 8, 3);
    }
    for (let i = 0; i < n; i++) {
      const y = rowY(i);
      ctx.strokeStyle = 'rgba(43,33,22,0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(labelW, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      const col = OSC_COLORS[i % OSC_COLORS.length];
      ctx.fillStyle = col;
      ctx.fillRect(6, y - 5, 4, 10);
      ctx.fillStyle = oscs[i]?.mute ? 'rgba(43,33,22,0.35)' : '#2b2116';
      ctx.font = '11px "Share Tech Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${i + 1} ${oscs[i]?.voice ?? ''}`.toUpperCase(), 16, y);
    }
    // Holes
    const hr = Math.max(2.2, Math.min(5, rowH * 0.32));
    for (const hit of hits) {
      if (hit.osc >= n) continue;
      const hx = x(hit.t);
      if (hx < labelW - 6 || hx > w + 6) continue;
      const y = rowY(hit.osc);
      const fresh = hit.t <= now && now - hit.t < 0.15;
      ctx.fillStyle = fresh ? OSC_COLORS[hit.osc % OSC_COLORS.length] : hit.t > now ? 'rgba(43,33,22,0.35)' : '#1d140b';
      ctx.beginPath();
      ctx.ellipse(hx, y, hr * (hit.vel > 0.9 ? 1.5 : 1.15), hr, 0, 0, TAU);
      ctx.fill();
    }
    // Reading bar
    const nx = x(now);
    ctx.fillStyle = running ? 'rgba(179,36,44,0.75)' : 'rgba(43,33,22,0.3)';
    ctx.fillRect(nx - 1, 0, 2, h);
    ctx.fillStyle = 'rgba(43,33,22,0.06)';
    ctx.fillRect(nx, 0, w - nx, h);
  }
}

/** Needle meter for the Kuramoto order parameter r (0 … 1). */
export class CoherenceMeter {
  private readonly surf: Surface;
  private needle = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(r: number, reduced: boolean): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const cx = w / 2;
    const cy = h * 0.92;
    const R = Math.min(w / 2 - 14, h * 0.82);
    const A0 = (-58 * Math.PI) / 180;
    const A1 = (58 * Math.PI) / 180;
    const ang = (v: number) => A0 + (A1 - A0) * Math.max(0, Math.min(1, v));
    const pt = (rad: number, a: number) => [cx + rad * Math.sin(a), cy - rad * Math.cos(a)] as const;
    const face = ctx.createLinearGradient(0, 0, 0, h);
    face.addColorStop(0, '#f2e7cb');
    face.addColorStop(1, '#cdb88a');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.moveTo(cx - R - 10, cy + 2);
    ctx.arc(cx, cy, R + 10, Math.PI, 0);
    ctx.lineTo(cx + R + 10, cy + 2);
    ctx.closePath();
    ctx.fill();
    // Lock zone
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(40,120,60,0.8)';
    ctx.beginPath();
    ctx.arc(cx, cy, R - 6, -Math.PI / 2 + ang(0.95), -Math.PI / 2 + ang(1));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(179,36,44,0.45)';
    ctx.beginPath();
    ctx.arc(cx, cy, R - 6, -Math.PI / 2 + ang(0), -Math.PI / 2 + ang(0.3));
    ctx.stroke();
    ctx.strokeStyle = '#2b2116';
    ctx.fillStyle = '#2b2116';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.max(9, R / 9)}px "Share Tech Mono", monospace`;
    for (let k = 0; k <= 10; k++) {
      const v = k / 10;
      const a = ang(v);
      const major = k % 5 === 0;
      const [x0, y0] = pt(R - (major ? 16 : 11), a);
      const [x1, y1] = pt(R - 2, a);
      ctx.lineWidth = major ? 1.6 : 0.8;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      if (major) {
        const [tx, ty] = pt(R - 27, a);
        ctx.fillText(v.toFixed(1), tx, ty);
      }
    }
    ctx.font = `${Math.max(10, R / 7.5)}px "IM Fell English SC", serif`;
    ctx.fillText('chaos', cx - R * 0.66, cy - R * 0.14);
    ctx.fillText('lock', cx + R * 0.66, cy - R * 0.14);
    ctx.font = `${Math.max(8, R / 11)}px "Share Tech Mono", monospace`;
    ctx.fillText('COHERENCE r', cx, cy - R * 0.3);
    this.needle += (r - this.needle) * (reduced ? 0.5 : 0.18);
    const [nx, ny] = pt(R - 4, ang(this.needle));
    ctx.strokeStyle = '#9b1c22';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(nx, ny);
    ctx.stroke();
    ctx.fillStyle = '#2b2116';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, TAU);
    ctx.fill();
  }
}

/** Oscilloscope trace of r over the last few seconds. */
export class Trace {
  private readonly surf: Surface;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(values: number[], lockLine = 0.95): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const y = (v: number) => h - 6 - v * (h - 28);
    ctx.strokeStyle = 'rgba(124,255,154,0.12)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(0, y(lockLine));
    ctx.lineTo(w, y(lockLine));
    ctx.stroke();
    ctx.setLineDash([]);
    if (values.length < 2) return;
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = (i / (values.length - 1)) * w;
      if (i === 0) ctx.moveTo(x, y(v));
      else ctx.lineTo(x, y(v));
    });
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = INK.phosphor;
    ctx.stroke();
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(124,255,154,0.12)';
    ctx.stroke();
  }
}
