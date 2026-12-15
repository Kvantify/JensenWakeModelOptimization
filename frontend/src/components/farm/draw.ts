import type { GridConfig } from "@/lib/optimizationUtils";
import { getPowerColor } from "@/lib/powerColor";
import { formatDistance, niceScaleLength } from "@/lib/view";

type Point = { x: number; y: number };
type ToScreen = (wx: number, wy: number) => Point;

const FONT = '500 10px Inter, ui-sans-serif, system-ui, sans-serif';

export const rowLabel = (row: number): string => {
  let s = "";
  let n = row + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

/** Dashed site boundary, survey-style slot markers and row/column labels. */
export const drawSite = (
  ctx: CanvasRenderingContext2D,
  grid: GridConfig,
  toScreen: ToScreen,
  scale: number,
  occupied: Set<number>,
  scan: { active: boolean; time: number; ux: number; uy: number }
) => {
  const gw = (grid.cols - 1) * grid.colSpacing;
  const gh = (grid.rows - 1) * grid.rowSpacing;
  const margin = Math.min(grid.rowSpacing, grid.colSpacing) * 0.5;
  const a = toScreen(-margin, -margin);
  const b = toScreen(gw + margin, gh + margin);

  ctx.save();
  ctx.setLineDash([4, 5]);
  ctx.strokeStyle = "rgba(190, 208, 222, 0.22)";
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x), Math.round(b.y - a.y));
  ctx.restore();

  // Slot markers ("+"), dimmed when the grid is dense.
  const pitch = Math.min(grid.rowSpacing, grid.colSpacing) * scale;
  const arm = Math.max(2, Math.min(5, pitch * 0.09));
  const baseAlpha = pitch < 10 ? 0.4 : 0.66;
  const extent = Math.max(gw, gh, 1);
  ctx.lineWidth = pitch < 10 ? 1 : 1.25;
  ctx.lineCap = "butt";
  ctx.beginPath();
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      if (occupied.has(row * grid.cols + col)) continue;
      const q = toScreen(col * grid.colSpacing, row * grid.rowSpacing);
      // Snap to the pixel grid so the 1px crosses stay crisp.
      const x = Math.round(q.x) + 0.5;
      const y = Math.round(q.y) + 0.5;
      ctx.moveTo(x - arm, y);
      ctx.lineTo(x + arm + 1, y);
      ctx.moveTo(x, y - arm);
      ctx.lineTo(x, y + arm + 1);
    }
  }
  ctx.strokeStyle = `rgba(214, 228, 238, ${baseAlpha})`;
  ctx.stroke();

  // While optimizing, a soft scan sweeps through the slots along the wind direction.
  if (scan.active) {
    for (let row = 0; row < grid.rows; row++) {
      for (let col = 0; col < grid.cols; col++) {
        const wx = col * grid.colSpacing;
        const wy = row * grid.rowSpacing;
        const phase = ((wx - gw / 2) * scan.ux + (wy - gh / 2) * scan.uy) / extent;
        const wave = Math.sin((phase - scan.time * 0.9) * Math.PI * 2);
        const glow = Math.max(0, wave) ** 6;
        if (glow < 0.05) continue;
        const p = toScreen(wx, wy);
        ctx.fillStyle = `rgba(226, 236, 243, ${glow * 0.55})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, arm * 0.9 + glow * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Row (A, B, …) and column (1, 2, …) labels outside the boundary.
  const colPitch = grid.colSpacing * scale;
  const rowPitch = grid.rowSpacing * scale;
  ctx.font = FONT;
  ctx.fillStyle = "rgba(180, 198, 212, 0.55)";
  if (colPitch >= 9) {
    const every = Math.ceil(22 / colPitch);
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (let col = 0; col < grid.cols; col += every) {
      const p = toScreen(col * grid.colSpacing, 0);
      ctx.fillText(String(col + 1), p.x, a.y - 6);
    }
  }
  if (rowPitch >= 9) {
    const every = Math.ceil(16 / rowPitch);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let row = 0; row < grid.rows; row += every) {
      const p = toScreen(0, row * grid.rowSpacing);
      ctx.fillText(rowLabel(row), a.x - 7, p.y);
    }
  }
};

export interface TurbineGlyph {
  p: Point;
  /** Rotor radius in pixels */
  radius: number;
  /** Unit vector the wind blows towards (screen space) */
  ux: number;
  uy: number;
  /** Rotor angle (rad) */
  angle: number;
  efficiency: number;
  /** Intro animation scale (0-1) */
  pop: number;
  highlighted: boolean;
}

const clampPx = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/**
 * Plan view of a turbine yawed into the wind: an efficiency-colored hub disc, with the rotor
 * seen edge-on as a line perpendicular to the wind and the nacelle trailing downstream.
 * Blades are drawn foreshortened (r·sin φ), which reads as rotation from above. The rotor
 * fades in as it grows on screen, so the glyph changes smoothly with rotor size and zoom.
 */
export const drawTurbine = (ctx: CanvasRenderingContext2D, t: TurbineGlyph) => {
  const { p, ux, uy } = t;
  const pop = t.pop;
  if (pop <= 0) return;
  const R = t.radius * pop;
  const px = -uy;
  const py = ux;
  const color = getPowerColor(t.efficiency);
  const x = clampPx((t.radius - 3.5) / 5, 0, 1);
  const detail = x * x * (3 - 2 * x);
  // Continuous in the rotor size: 0.9·r for tiny rotors, then growing slowly up to 7.5 px.
  const dotR = (t.radius < 5 ? Math.max(2.2, t.radius * 0.9) : Math.min(4.5 + (t.radius - 5) * 0.1, 7.5)) * pop;
  const nl = clampPx(R * 0.3, 4, 16);
  const nw = clampPx(R * 0.09, 2.4, 5.5);

  if (detail > 0) {
    ctx.globalAlpha = detail;
    // Soft shadow (sun in the north-west).
    const sx = R * 0.1 + 1.5;
    const sy = R * 0.14 + 2;
    ctx.strokeStyle = "rgba(2, 8, 14, 0.25)";
    ctx.lineCap = "round";
    ctx.lineWidth = clampPx(R * 0.06, 1.5, 4);
    ctx.beginPath();
    ctx.moveTo(p.x + px * R + sx, p.y + py * R + sy);
    ctx.lineTo(p.x - px * R + sx, p.y - py * R + sy);
    ctx.moveTo(p.x + sx, p.y + sy);
    ctx.lineTo(p.x + ux * nl + sx, p.y + uy * nl + sy);
    ctx.stroke();

    // Nacelle
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(uy, ux));
    ctx.beginPath();
    ctx.roundRect(-nw * 0.2, -nw / 2, nl, nw, nw / 2);
    ctx.fillStyle = "#dfe6eb";
    ctx.fill();
    ctx.strokeStyle = "rgba(20, 32, 44, 0.55)";
    ctx.lineWidth = 0.75;
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // Hub disc colored by efficiency, visible at every zoom level.
  ctx.beginPath();
  ctx.arc(p.x, p.y, dotR + 1.25, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(6, 14, 22, 0.7)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  if (detail <= 0) return;
  ctx.globalAlpha = detail;

  // Swept rotor disc seen edge-on: exactly 2·r₀ wide, the same width the wake starts at.
  ctx.lineCap = "butt";
  ctx.lineWidth = clampPx(R * 0.025, 1.25, 2.5);
  ctx.strokeStyle = t.highlighted ? "rgba(240, 245, 248, 0.75)" : "rgba(226, 234, 240, 0.42)";
  ctx.beginPath();
  ctx.moveTo(p.x + px * R, p.y + py * R);
  ctx.lineTo(p.x - px * R, p.y - py * R);
  ctx.stroke();

  // Blades (foreshortened)
  ctx.lineCap = "round";
  ctx.strokeStyle = "#f1f5f8";
  ctx.lineWidth = clampPx(R * 0.04, 1.4, 3.2);
  ctx.beginPath();
  for (let b = 0; b < 3; b++) {
    const phi = t.angle + (b * 2 * Math.PI) / 3;
    const along = Math.sin(phi) * R;
    const depth = Math.cos(phi) * R * 0.05;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + px * along - ux * depth, p.y + py * along - uy * depth);
  }
  ctx.stroke();

  // Spinner
  ctx.beginPath();
  ctx.arc(p.x, p.y, clampPx(R * 0.05, 1.6, 3.2), 0, Math.PI * 2);
  ctx.fillStyle = "#f6f8fa";
  ctx.fill();
  ctx.globalAlpha = 1;
};

/** Efficiency label on the upstream side of a turbine. */
export const drawTurbineLabel = (ctx: CanvasRenderingContext2D, t: TurbineGlyph, text: string) => {
  const offset = Math.max(t.radius * 0.5, 8) + 9;
  const x = t.p.x - t.ux * offset;
  const y = t.p.y - t.uy * offset;
  ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 8;
  const alpha = Math.max(0, Math.min((t.pop - 0.6) / 0.4, 1));
  if (alpha <= 0) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(8, 16, 24, 0.72)";
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 7.5, w, 15, 4);
  ctx.fill();
  ctx.fillStyle = getPowerColor(t.efficiency);
  ctx.fillText(text, x, y + 0.5);
  ctx.globalAlpha = 1;
};

/** Outline of one wake cone (r₀ + αx) for the hovered turbine. */
export const drawWakeOutline = (
  ctx: CanvasRenderingContext2D,
  p: Point,
  ux: number,
  uy: number,
  r0Px: number,
  wakeDecay: number,
  lengthPx: number
) => {
  const px = -uy;
  const py = ux;
  const end = { x: p.x + ux * lengthPx, y: p.y + uy * lengthPx };
  const rEnd = r0Px + wakeDecay * lengthPx;
  ctx.save();
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(226, 236, 243, 0.45)";
  ctx.beginPath();
  ctx.moveTo(p.x + px * r0Px, p.y + py * r0Px);
  ctx.lineTo(end.x + px * rEnd, end.y + py * rEnd);
  ctx.moveTo(p.x - px * r0Px, p.y - py * r0Px);
  ctx.lineTo(end.x - px * rEnd, end.y - py * rEnd);
  ctx.stroke();
  ctx.restore();
};

/** Thin connector from an upstream wake source to the hovered turbine. */
export const drawSourceLink = (ctx: CanvasRenderingContext2D, from: Point, to: Point, strength: number) => {
  ctx.save();
  ctx.lineWidth = 1 + strength * 2;
  ctx.strokeStyle = `rgba(232, 196, 150, ${0.35 + strength * 0.5})`;
  ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.restore();
};

export const drawScaleBar = (ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) => {
  const meters = niceScaleLength(scale);
  const len = meters * scale;
  ctx.save();
  ctx.strokeStyle = "rgba(214, 226, 234, 0.75)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + 0.5, y - 5);
  ctx.lineTo(x + 0.5, y + 0.5);
  ctx.lineTo(x + len + 0.5, y + 0.5);
  ctx.lineTo(x + len + 0.5, y - 5);
  ctx.moveTo(x + len / 2 + 0.5, y);
  ctx.lineTo(x + len / 2 + 0.5, y - 3);
  ctx.stroke();
  ctx.font = FONT;
  ctx.fillStyle = "rgba(214, 226, 234, 0.8)";
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText(formatDistance(meters), x, y - 8);
  ctx.restore();
};

/** Fallback when WebGL2 is unavailable: flat cones shaded by the Jensen deficit. */
export const drawFallbackWakes = (
  ctx: CanvasRenderingContext2D,
  points: { p: Point; reveal: number }[],
  ux: number,
  uy: number,
  r0Px: number,
  wakeDecay: number,
  lengthPx: number
) => {
  const px = -uy;
  const py = ux;
  for (const { p, reveal } of points) {
    const len = lengthPx * reveal;
    if (len <= 1) continue;
    const e = { x: p.x + ux * len, y: p.y + uy * len };
    const rEnd = r0Px + wakeDecay * len;
    const gradient = ctx.createLinearGradient(p.x, p.y, e.x, e.y);
    for (let i = 0; i <= 8; i++) {
      const f = (i / 8) ** 2;
      const ratio = r0Px / (r0Px + wakeDecay * f * len);
      gradient.addColorStop(f, `rgba(150, 180, 200, ${0.38 * ratio * ratio})`);
    }
    ctx.beginPath();
    ctx.moveTo(p.x + px * r0Px, p.y + py * r0Px);
    ctx.lineTo(e.x + px * rEnd, e.y + py * rEnd);
    ctx.lineTo(e.x - px * rEnd, e.y - py * rEnd);
    ctx.lineTo(p.x - px * r0Px, p.y - py * r0Px);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  }
};
