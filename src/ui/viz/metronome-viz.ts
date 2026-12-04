import { Surface, INK, glowStroke } from '../canvas';
import { mulberry32 } from '../../dsp/rng';

const SCALE = [40, 60, 80, 100, 120, 144, 176, 208];
const MINOR = [50, 70, 90, 110, 132, 160, 192];
const MARKINGS: { bpm: number; name: string }[] = [
  { bpm: 46, name: 'Largo' },
  { bpm: 70, name: 'Adagio' },
  { bpm: 92, name: 'Andante' },
  { bpm: 114, name: 'Moderato' },
  { bpm: 138, name: 'Allegro' },
  { bpm: 184, name: 'Presto' },
];

export function tempoMarking(bpm: number): string {
  if (bpm < 60) return 'Largo — broadly';
  if (bpm < 76) return 'Adagio — at ease';
  if (bpm < 108) return 'Andante — at a walking pace';
  if (bpm < 120) return 'Moderato — moderately';
  if (bpm < 168) return 'Allegro — quick and bright';
  if (bpm < 200) return 'Presto — very fast';
  return 'Prestissimo — as fast as possible';
}

/** A Maelzel-style pyramid metronome. The rod reaches an extreme exactly on each beat. */
export class PendulumViz {
  private readonly surf: Surface;
  private cache: HTMLCanvasElement | null = null;
  private cacheKey = '';
  private angle = 0;
  private flash = 0;
  private accent = 0;
  private lastBeat = -1;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  private geometry() {
    const { w, h } = this.surf;
    const cx = w / 2;
    const baseY = h * 0.955;
    const topY = h * 0.04;
    const baseHalf = Math.min(w * 0.42, h * 0.34);
    const topHalf = baseHalf * 0.3;
    const shoulderY = topY + h * 0.055;
    const pivotY = baseY - h * 0.15;
    const faceTop = shoulderY + h * 0.06;
    const rodLen = pivotY - faceTop + h * 0.02;
    return { w, h, cx, baseY, topY, baseHalf, topHalf, shoulderY, pivotY, faceTop, rodLen };
  }

  private weightDist(bpm: number, rodLen: number): number {
    const f = Math.max(0, Math.min(1, (bpm - 40) / (208 - 40)));
    return rodLen * (0.9 - 0.62 * f);
  }

  private buildBody(): HTMLCanvasElement {
    const g = this.geometry();
    const dpr = this.surf.dpr;
    const c = document.createElement('canvas');
    c.width = Math.round(g.w * dpr);
    c.height = Math.round(g.h * dpr);
    const x = c.getContext('2d')!;
    x.scale(dpr, dpr);
    const { cx, baseY, topY, baseHalf, topHalf, shoulderY, pivotY, faceTop, rodLen } = g;

    // Plinth
    x.fillStyle = '#1a0d07';
    x.fillRect(cx - baseHalf - 10, baseY - 8, (baseHalf + 10) * 2, 12);
    // Pyramid body
    x.beginPath();
    x.moveTo(cx - baseHalf, baseY - 6);
    x.lineTo(cx - topHalf, shoulderY);
    x.lineTo(cx, topY);
    x.lineTo(cx + topHalf, shoulderY);
    x.lineTo(cx + baseHalf, baseY - 6);
    x.closePath();
    const wood = x.createLinearGradient(cx - baseHalf, 0, cx + baseHalf, 0);
    wood.addColorStop(0, '#24100a');
    wood.addColorStop(0.22, '#5a2c17');
    wood.addColorStop(0.5, '#7a3d1f');
    wood.addColorStop(0.78, '#55291a');
    wood.addColorStop(1, '#1f0e08');
    x.fillStyle = wood;
    x.fill();
    // Grain
    x.save();
    x.clip();
    const rng = mulberry32(7);
    x.strokeStyle = 'rgba(20,8,4,0.35)';
    for (let i = 0; i < 46; i++) {
      const gx = cx - baseHalf + rng() * baseHalf * 2;
      x.lineWidth = 0.5 + rng() * 1.2;
      x.beginPath();
      x.moveTo(gx, baseY);
      x.bezierCurveTo(gx + (rng() - 0.5) * 30, baseY * 0.66, gx + (rng() - 0.5) * 30, baseY * 0.33, gx + (cx - gx) * 0.7, topY);
      x.stroke();
    }
    x.restore();
    // Brass edging along the pyramid outline
    x.beginPath();
    x.moveTo(cx - baseHalf, baseY - 6);
    x.lineTo(cx - topHalf, shoulderY);
    x.lineTo(cx, topY);
    x.lineTo(cx + topHalf, shoulderY);
    x.lineTo(cx + baseHalf, baseY - 6);
    x.strokeStyle = 'rgba(201,164,106,0.55)';
    x.lineWidth = 1.5;
    x.stroke();

    // Face recess (aged scale plate)
    const fBaseHalf = baseHalf * 0.6;
    const fTopHalf = topHalf * 0.95;
    const faceBottom = pivotY + 14;
    x.beginPath();
    x.moveTo(cx - fBaseHalf, faceBottom);
    x.lineTo(cx - fTopHalf, faceTop - 6);
    x.lineTo(cx + fTopHalf, faceTop - 6);
    x.lineTo(cx + fBaseHalf, faceBottom);
    x.closePath();
    const plate = x.createLinearGradient(0, faceTop, 0, faceBottom);
    plate.addColorStop(0, '#d8c79c');
    plate.addColorStop(1, '#b89d68');
    x.fillStyle = plate;
    x.fill();
    x.strokeStyle = '#2a160b';
    x.lineWidth = 2;
    x.stroke();
    // Foxing on the plate
    x.save();
    x.clip();
    for (let i = 0; i < 26; i++) {
      x.fillStyle = `rgba(110,70,30,${0.04 + rng() * 0.08})`;
      x.beginPath();
      x.arc(cx + (rng() - 0.5) * fBaseHalf * 2, faceTop + rng() * (faceBottom - faceTop), 2 + rng() * 9, 0, Math.PI * 2);
      x.fill();
    }
    x.restore();

    // Tempo scale in the centre strip, aligned with where the weight sits for each tempo
    // (the rod sweeps over it, as on a real Maelzel metronome).
    x.fillStyle = '#2b1a0c';
    x.strokeStyle = '#2b1a0c';
    x.textBaseline = 'middle';
    x.textAlign = 'center';
    const fs = Math.max(8, Math.min(11, g.h / 40));
    x.font = `${fs}px "Share Tech Mono", monospace`;
    const halfAt = (y: number) => fTopHalf + ((fBaseHalf - fTopHalf) * (y - faceTop)) / (faceBottom - faceTop);
    const tickPair = (y: number, inner: number, len: number) => {
      const outer = Math.min(inner + len, halfAt(y) - 3);
      if (outer <= inner + 1) return;
      x.beginPath();
      x.moveTo(cx - outer, y);
      x.lineTo(cx - inner, y);
      x.moveTo(cx + inner, y);
      x.lineTo(cx + outer, y);
      x.stroke();
    };
    x.lineWidth = 1;
    for (const bpm of MINOR) tickPair(pivotY - this.weightDist(bpm, rodLen), 3, 4);
    for (const bpm of SCALE) {
      const y = pivotY - this.weightDist(bpm, rodLen);
      tickPair(y, fs * 1.25, 5);
      x.fillText(String(bpm), cx, y);
    }
    // Italian markings on the wide lower part of the plate only, where they fit.
    x.font = `italic ${fs}px "IM Fell English", serif`;
    for (const m of MARKINGS) {
      const y = pivotY - this.weightDist(m.bpm, rodLen);
      const half = halfAt(y);
      if (half < 40) continue;
      x.textAlign = 'right';
      x.fillText(m.name, cx + half - 4, y + fs * 0.9);
    }
    // Brand plaque
    x.font = `${fs + 1}px "IM Fell English SC", serif`;
    x.textAlign = 'center';
    x.fillStyle = '#e8d3a0';
    x.fillText('PHASE//LOCK', cx, baseY - g.h * 0.05);
    // Pivot hub
    const hub = x.createRadialGradient(cx - 3, pivotY - 3, 1, cx, pivotY, 12);
    hub.addColorStop(0, '#ffe7b0');
    hub.addColorStop(1, '#6b4a20');
    x.fillStyle = hub;
    x.beginPath();
    x.arc(cx, pivotY, 10, 0, Math.PI * 2);
    x.fill();
    return c;
  }

  draw(s: {
    now: number;
    running: boolean;
    bpm: number;
    prevBeat: { time: number; beatCount: number; level: number } | null;
    nextBeatTime: number | null;
    ghost: boolean;
    reduced: boolean;
  }): void {
    if (!this.surf.begin()) return;
    const { ctx } = this.surf;
    const g = this.geometry();
    const key = `${g.w}x${g.h}@${this.surf.dpr}`;
    if (key !== this.cacheKey || !this.cache) {
      this.cache = this.buildBody();
      this.cacheKey = key;
    }
    this.surf.clear();
    ctx.drawImage(this.cache, 0, 0, g.w, g.h);

    const A = (24 * Math.PI) / 180;
    if (s.running && s.prevBeat) {
      const t0 = s.prevBeat.time;
      const t1 = s.nextBeatTime ?? t0 + 60 / s.bpm;
      const p = Math.max(0, Math.min(1, (s.now - t0) / Math.max(0.05, t1 - t0)));
      const side = s.prevBeat.beatCount % 2 === 0 ? -1 : 1;
      this.angle = side * A * Math.cos(Math.PI * p);
      if (s.prevBeat.beatCount !== this.lastBeat) {
        this.lastBeat = s.prevBeat.beatCount;
        if (s.prevBeat.level > 0) {
          this.flash = 1;
          this.accent = s.prevBeat.level === 3 ? 1 : 0;
        }
      }
    } else {
      this.angle *= 0.9;
      this.lastBeat = -1;
    }

    const { cx, pivotY, rodLen } = g;
    const tipX = cx + Math.sin(this.angle) * rodLen;
    const tipY = pivotY - Math.cos(this.angle) * rodLen;
    // Rod
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, pivotY);
    ctx.lineTo(tipX, tipY);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3b2610';
    ctx.stroke();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = s.ghost ? INK.ecto : '#e6c27a';
    ctx.stroke();
    // Weight
    const d = this.weightDist(s.bpm, rodLen);
    ctx.translate(cx, pivotY);
    ctx.rotate(this.angle);
    ctx.translate(0, -d);
    const wgrad = ctx.createLinearGradient(-14, 0, 14, 0);
    wgrad.addColorStop(0, '#6b4a20');
    wgrad.addColorStop(0.45, '#f3d38c');
    wgrad.addColorStop(1, '#5d3f18');
    ctx.fillStyle = wgrad;
    ctx.beginPath();
    ctx.moveTo(-12, -9);
    ctx.lineTo(12, -9);
    ctx.lineTo(15, 9);
    ctx.lineTo(-15, 9);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#2a1a08';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Beat flash at the tip
    if (this.flash > 0.02) {
      const r = 10 + 16 * this.flash;
      const glow = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, r);
      const col = s.ghost ? '156,255,230' : this.accent ? '255,179,71' : '124,255,154';
      glow.addColorStop(0, `rgba(${col},${0.85 * this.flash})`);
      glow.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(tipX, tipY, r, 0, Math.PI * 2);
      ctx.fill();
      this.flash *= s.reduced ? 0.7 : 0.86;
    }
    ctx.fillStyle = s.ghost ? INK.ecto : '#ffe7b0';
    ctx.beginPath();
    ctx.arc(tipX, tipY, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** CRT strip chart of per-pulse timing deviation (ms) from the grid. */
export class DeviationScope {
  private readonly surf: Surface;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(devsMs: number[], sigmaMs: number, rangeMs = 40, color = INK.phosphor): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const padL = 44;
    const padR = 10;
    const mid = h / 2;
    const yOf = (ms: number) => mid - (Math.max(-rangeMs, Math.min(rangeMs, ms)) / rangeMs) * (h / 2 - 12);

    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const ms of [-30, -20, -10, 0, 10, 20, 30]) {
      if (Math.abs(ms) > rangeMs) continue;
      const y = yOf(ms);
      ctx.strokeStyle = ms === 0 ? 'rgba(124,255,154,0.35)' : 'rgba(124,255,154,0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(124,255,154,0.55)';
      ctx.fillText(ms === 0 ? '0' : `${ms > 0 ? '+' : ''}${ms}`, padL - 8, y);
    }
    ctx.save();
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(232,220,192,0.5)';
    ctx.fillText('LATE ↑', w - padR - 4, 12);
    ctx.fillText('EARLY ↓', w - padR - 4, h - 10);
    ctx.restore();

    if (sigmaMs > 0.05) {
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = 'rgba(255,179,71,0.45)';
      for (const s of [sigmaMs, -sigmaMs]) {
        ctx.beginPath();
        ctx.moveTo(padL, yOf(s));
        ctx.lineTo(w - padR, yOf(s));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    const n = devsMs.length;
    if (n === 0) return;
    const capacity = Math.max(24, Math.floor((w - padL - padR) / 7));
    const data = devsMs.slice(-capacity);
    const dx = (w - padL - padR) / (capacity - 1);
    const x0 = w - padR - (data.length - 1) * dx;
    ctx.beginPath();
    data.forEach((v, i) => {
      const x = x0 + i * dx;
      const y = yOf(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineJoin = 'round';
    glowStroke(ctx, color, 1.6, 4, 0.22);
    ctx.fillStyle = color;
    data.forEach((v, i) => {
      ctx.globalAlpha = 0.25 + 0.75 * (i / data.length);
      ctx.beginPath();
      ctx.arc(x0 + i * dx, yOf(v), i === data.length - 1 ? 3.5 : 1.8, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }
}

/** Analogue meter: where your taps land relative to the click (−120 … +120 ms). */
export class AsynchronyMeter {
  private readonly surf: Surface;
  private needle = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(s: { recent: { asynMs: number; age: number }[]; pocketMs: number; latestMs: number | null; hidden: boolean }): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const cx = w / 2;
    const cy = h * 0.9;
    const R = Math.min(w / 2 - 18, h * 0.78);
    const RANGE = 120;
    const MAXDEG = 78;
    const ang = (ms: number) => ((Math.max(-RANGE, Math.min(RANGE, ms)) / RANGE) * MAXDEG * Math.PI) / 180;
    const pt = (r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;

    // Face
    const face = ctx.createRadialGradient(cx, cy - R * 0.4, R * 0.1, cx, cy, R * 1.25);
    face.addColorStop(0, '#f4ead0');
    face.addColorStop(1, '#cdb98a');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.moveTo(cx - R - 12, cy + 4);
    ctx.arc(cx, cy, R + 12, Math.PI, 0);
    ctx.lineTo(cx + R + 12, cy + 4);
    ctx.closePath();
    ctx.fill();

    // Danger zones
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(179,36,44,0.55)';
    ctx.beginPath();
    ctx.arc(cx, cy, R - 6, -Math.PI / 2 - ang(RANGE), -Math.PI / 2 - ang(60));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, R - 6, -Math.PI / 2 + ang(60), -Math.PI / 2 + ang(RANGE));
    ctx.stroke();
    // Pocket zone
    ctx.strokeStyle = 'rgba(40,120,60,0.75)';
    ctx.beginPath();
    ctx.arc(cx, cy, R - 6, -Math.PI / 2 + ang(s.pocketMs - 12), -Math.PI / 2 + ang(s.pocketMs + 12));
    ctx.stroke();

    // Ticks
    ctx.strokeStyle = '#2b2116';
    ctx.fillStyle = '#2b2116';
    ctx.font = `${Math.max(9, R / 11)}px "Share Tech Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let ms = -RANGE; ms <= RANGE; ms += 10) {
      const a = ang(ms);
      const major = ms % 50 === 0;
      const [x0, y0] = pt(R - (major ? 18 : 12), a);
      const [x1, y1] = pt(R - 2, a);
      ctx.lineWidth = major ? 1.6 : 0.8;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      if (major) {
        const [tx, ty] = pt(R - 30, a);
        ctx.fillText(ms === 0 ? '0' : `${ms > 0 ? '+' : '−'}${Math.abs(ms)}`, tx, ty);
      }
    }
    ctx.font = `${Math.max(10, R / 9)}px "IM Fell English SC", serif`;
    ctx.fillText('early', cx - R * 0.62, cy - R * 0.2);
    ctx.fillText('late', cx + R * 0.62, cy - R * 0.2);
    ctx.font = `${Math.max(8, R / 13)}px "Share Tech Mono", monospace`;
    ctx.fillText('ASYNCHRONY · ms', cx, cy - R * 0.38);

    // Recent taps as ghost marks
    if (!s.hidden) {
      for (const t of s.recent) {
        const a = ang(t.asynMs);
        const [x, y] = pt(R - 46, a);
        ctx.globalAlpha = Math.max(0.08, 1 - t.age / 12);
        ctx.fillStyle = '#1f6b3a';
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Needle with simple ballistics
    const target = s.latestMs === null || s.hidden ? 0 : s.latestMs;
    this.needle += (target - this.needle) * 0.25;
    const a = ang(this.needle);
    const [nx, ny] = pt(R - 4, a);
    ctx.strokeStyle = '#9b1c22';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(nx, ny);
    ctx.stroke();
    ctx.fillStyle = '#2b2116';
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fill();
    // Glass sheen
    const sheen = ctx.createLinearGradient(0, cy - R, 0, cy);
    sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.arc(cx, cy, R + 12, Math.PI, 0);
    ctx.fill();
  }
}

export interface TimelineBeat {
  time: number;
  accent: boolean;
  gain: number;
}

export interface TimelineTap {
  time: number;
  asynMs: number | null;
}

/** Scrolling strip: machine beats (brass lines) and your taps (green), last ~3.5 s. */
export class TapTimeline {
  private readonly surf: Surface;

  constructor(canvas: HTMLCanvasElement) {
    this.surf = new Surface(canvas);
  }

  draw(now: number, beats: TimelineBeat[], taps: TimelineTap[], hideBeats: boolean, ghostLabel: string | null): void {
    if (!this.surf.begin()) return;
    const { ctx, w, h } = this.surf;
    this.surf.clear();
    const past = 3.4;
    const future = 0.6;
    const x = (t: number) => ((t - (now - past)) / (past + future)) * w;
    const nowX = x(now);
    ctx.fillStyle = 'rgba(124,255,154,0.05)';
    ctx.fillRect(nowX, 0, w - nowX, h);
    ctx.strokeStyle = 'rgba(232,220,192,0.35)';
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(nowX, 0);
    ctx.lineTo(nowX, h);
    ctx.stroke();
    ctx.setLineDash([]);

    const laneY = h * 0.62;
    ctx.strokeStyle = 'rgba(124,255,154,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, laneY);
    ctx.lineTo(w, laneY);
    ctx.stroke();

    if (!hideBeats) {
      for (const b of beats) {
        const bx = x(b.time);
        if (bx < -4 || bx > w + 4) continue;
        const future = b.time > now;
        ctx.globalAlpha = (future ? 0.35 : 0.9) * Math.max(0.12, b.gain);
        ctx.strokeStyle = b.accent ? INK.amber : INK.brass;
        ctx.lineWidth = b.accent ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(bx, 8);
        ctx.lineTo(bx, h - 8);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    for (const t of taps) {
      const tx = x(t.time);
      if (tx < -6 || tx > w + 6) continue;
      if (t.asynMs !== null && !hideBeats) {
        const bx = x(t.time - t.asynMs / 1000);
        ctx.strokeStyle = 'rgba(124,255,154,0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(bx, laneY);
        ctx.lineTo(tx, laneY);
        ctx.stroke();
      }
      ctx.fillStyle = INK.phosphor;
      ctx.beginPath();
      ctx.arc(tx, laneY, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(124,255,154,0.18)';
      ctx.beginPath();
      ctx.arc(tx, laneY, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = '10px "Share Tech Mono", monospace';
    ctx.fillStyle = 'rgba(232,220,192,0.55)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(hideBeats ? 'MACHINE: HIDDEN' : 'MACHINE', 8, 6);
    ctx.fillStyle = 'rgba(124,255,154,0.75)';
    ctx.fillText('YOU', 8, laneY + 10);
    if (ghostLabel) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '15px "IM Fell English SC", serif';
      ctx.fillStyle = 'rgba(156,255,230,0.75)';
      ctx.fillText(ghostLabel, w / 2, h * 0.28);
    }
  }
}
