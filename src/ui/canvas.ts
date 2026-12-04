/** HiDPI canvas wrapper that tracks its CSS size and skips work while hidden. */
export class Surface {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr = 1;
  private dirty = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not available');
    this.ctx = ctx;
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        this.dirty = true;
      }).observe(canvas);
    }
  }

  /** Prepare for drawing. Returns false when the canvas has no area (hidden view). */
  begin(): boolean {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.dirty || dpr !== this.dpr) {
      const rect = this.canvas.getBoundingClientRect();
      this.w = Math.round(rect.width);
      this.h = Math.round(rect.height);
      this.dpr = dpr;
      this.canvas.width = Math.max(1, Math.round(this.w * dpr));
      this.canvas.height = Math.max(1, Math.round(this.h * dpr));
      this.dirty = false;
    }
    if (this.w < 2 || this.h < 2) return false;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    return true;
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.w, this.h);
  }
}

export const INK = {
  phosphor: '#7cff9a',
  phosphorDim: 'rgba(124,255,154,0.28)',
  amber: '#ffb347',
  amberDim: 'rgba(255,179,71,0.3)',
  bone: '#e8dcc0',
  boneDim: 'rgba(232,220,192,0.35)',
  blood: '#ff5a4f',
  ecto: '#9cffe6',
  brass: '#c9a46a',
  paper: '#efe4c8',
  ink: '#2b2116',
  red: '#b3242c',
};

export const OSC_COLORS = ['#ffb347', '#7cff9a', '#9cffe6', '#ff7a6b', '#d6b4ff', '#ffe27a', '#6fd6ff', '#f2e6c9'];

/** Glowing stroke: a wide faint pass under a thin bright one (cheaper than shadowBlur). */
export function glowStroke(ctx: CanvasRenderingContext2D, color: string, width: number, glow = 4, alpha = 0.18): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineWidth = width + glow * 2;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}
