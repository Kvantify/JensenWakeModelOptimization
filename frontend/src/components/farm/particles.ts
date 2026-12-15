import type { Bounds } from "@/lib/view";

/** Streak length expressed as travel time (s) at the particle's local wind speed. */
const STREAK_SECONDS = 0.22;

interface Particle {
  x: number;
  y: number;
  age: number;
  life: number;
  /** Local wind speed (m/s) at the last update */
  speed: number;
  /** Per-particle brightness variation */
  shade: number;
}

export interface ParticleStep {
  dt: number;
  /** Visible world rectangle; particles outside it are recycled */
  bounds: Bounds;
  count: number;
  /** Unit vector the wind blows towards */
  ux: number;
  uy: number;
  /** World distance (m) travelled per second per m/s of wind (visual time scale) */
  advect: number;
  freeStream: number;
  /** Combined wake deficit at a world point */
  deficitAt: (x: number, y: number) => number;
}

/**
 * World-anchored wind streaks. Particles drift with the *local* wind u(1 − d), so inside
 * turbine wakes they visibly slow down and their streaks get shorter.
 */
export class WindParticles {
  private particles: Particle[] = [];
  private ux = 0;
  private uy = 1;
  private advect = 1;
  private lastBounds: Bounds | null = null;

  /**
   * True if the visible area changed so much since the last redistribution (e.g. a zoom
   * out after the grid grew) that particles should be spread over the new view.
   * Pans are handled by recycling particles that leave the view.
   */
  private boundsJumped(b: Bounds): boolean {
    const area = (b.maxX - b.minX) * (b.maxY - b.minY);
    const prev = this.lastBounds;
    const prevArea = prev ? (prev.maxX - prev.minX) * (prev.maxY - prev.minY) : 0;
    if (prev && area < prevArea * 1.5 && area > prevArea / 1.5) return false;
    this.lastBounds = b;
    return prev !== null;
  }

  private spawn(p: Particle, b: Bounds, initial: boolean, freeStream: number) {
    p.x = b.minX + Math.random() * (b.maxX - b.minX);
    p.y = b.minY + Math.random() * (b.maxY - b.minY);
    p.life = 2 + Math.random() * 3;
    p.age = initial ? Math.random() * p.life : 0;
    p.speed = freeStream;
    p.shade = 0.55 + Math.random() * 0.45;
  }

  step(s: ParticleStep) {
    const b = s.bounds;
    this.ux = s.ux;
    this.uy = s.uy;
    this.advect = s.advect;
    const padX = (b.maxX - b.minX) * 0.05;
    const padY = (b.maxY - b.minY) * 0.05;
    if (this.boundsJumped(b)) {
      for (const p of this.particles) {
        this.spawn(p, b, false, s.freeStream);
        p.age = -Math.random() * 0.6;
      }
    }
    while (this.particles.length < s.count) {
      const p: Particle = { x: 0, y: 0, age: 0, life: 1, speed: 0, shade: 1 };
      this.spawn(p, b, true, s.freeStream);
      this.particles.push(p);
    }
    this.particles.length = s.count;

    for (const p of this.particles) {
      p.age += s.dt;
      if (p.age > p.life || p.x < b.minX - padX || p.x > b.maxX + padX || p.y < b.minY - padY || p.y > b.maxY + padY) {
        this.spawn(p, b, false, s.freeStream);
        continue;
      }
      p.speed = s.freeStream * (1 - s.deficitAt(p.x, p.y));
      const dist = p.speed * s.advect * s.dt;
      p.x += s.ux * dist;
      p.y += s.uy * dist;
    }
  }

  draw(ctx: CanvasRenderingContext2D, toScreen: (x: number, y: number) => { x: number; y: number }, opacity: number) {
    ctx.lineCap = "round";
    for (const p of this.particles) {
      const fade = Math.max(0, Math.min(p.age / 0.7, (p.life - p.age) / 0.7, 1));
      const alpha = fade * opacity * p.shade;
      if (alpha < 0.02) continue;
      const len = p.speed * this.advect * STREAK_SECONDS;
      const head = toScreen(p.x, p.y);
      const tail = toScreen(p.x - this.ux * len, p.y - this.uy * len);
      const mid = { x: (head.x + tail.x) / 2, y: (head.y + tail.y) / 2 };

      ctx.strokeStyle = `rgba(214, 226, 234, ${alpha * 0.18})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(mid.x, mid.y);
      ctx.stroke();

      ctx.strokeStyle = `rgba(232, 239, 244, ${alpha * 0.5})`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(mid.x, mid.y);
      ctx.lineTo(head.x, head.y);
      ctx.stroke();
    }
  }
}
