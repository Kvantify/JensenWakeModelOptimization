import {
  AXIAL_INDUCTION_FACTOR,
  BASE_PARTICLE_SPEED,
  BASE_WIND_SPEED,
  PARTICLE_COUNT,
  TURBINE_HOVER_RADIUS,
} from "@/lib/constants";
import type { GridConfig, TurbineState, WindParams } from "@/lib/optimizationUtils";
import { EFFICIENCY_GRADIENT, getPowerColor } from "@/lib/powerColor";
import { farmBounds, fitBounds, gridExtent, screenToWorld, type Insets, type View, type Viewport } from "@/lib/view";
import { compassName, windDirectionToVector } from "@/lib/windUtils";
import { useEffect, useRef, useState } from "react";
import {
  drawFallbackWakes,
  drawScaleBar,
  drawSite,
  drawSourceLink,
  drawTurbine,
  drawTurbineLabel,
  drawWakeOutline,
  rowLabel,
  type TurbineGlyph,
} from "./farm/draw";
import { OceanRenderer, type WakeInstance } from "./farm/OceanRenderer";
import { WindParticles } from "./farm/particles";
import { sampleDeficit } from "./farm/wakeField";

interface WindCanvasProps {
  gridConfig: GridConfig;
  windParams: WindParams;
  turbines: TurbineState[];
  /** Incrementing this re-frames the grid (e.g. after a reset). */
  fitKey: number;
  /** Incrementing this plays the reveal animation and frames the farm with its wakes. */
  revealKey: number;
  isOptimizing: boolean;
  /** Extra space (px) kept free for overlays when framing the farm. */
  insets?: Partial<Insets>;
}

interface Tween {
  from: View;
  to: View;
  start: number;
  duration: number;
}

interface Hover {
  turbine: TurbineState;
  number: number;
  x: number;
  y: number;
}

const BASE_INSETS: Insets = { top: 104, right: 56, bottom: 72, left: 64 };
const COMPACT_INSETS: Insets = { top: 96, right: 28, bottom: 72, left: 36 };
const MAX_FIT_SCALE = 3;
const MAX_SCALE = 40;
/** Tip-speed ratio used for the rotor animation (ω = λ·u / r₀). */
const TIP_SPEED_RATIO = 7;

const clamp01 = (t: number) => Math.min(Math.max(t, 0), 1);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

const lerpView = (a: View, b: View, t: number): View => ({
  scale: a.scale * (b.scale / a.scale) ** t,
  panX: a.panX + (b.panX - a.panX) * t,
  panY: a.panY + (b.panY - a.panY) * t,
});

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export const WindCanvas = ({ gridConfig, windParams, turbines, fitKey, revealKey, isOptimizing, insets }: WindCanvasProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const oceanRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);

  // Latest props for the render loop (which lives for the component's lifetime).
  const propsRef = useRef({ gridConfig, windParams, turbines, isOptimizing, insets });
  propsRef.current = { gridConfig, windParams, turbines, isOptimizing, insets };

  const sizeRef = useRef<Viewport & { dpr: number }>({ width: 0, height: 0, dpr: 1 });
  const viewRef = useRef<View>({ scale: 1, panX: 0, panY: 0 });
  const tweenRef = useRef<Tween | null>(null);
  const userAdjustedRef = useRef(false);
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const hoverRef = useRef<Hover | null>(null);
  const revealRef = useRef({ key: revealKey, start: -Infinity });
  if (revealRef.current.key !== revealKey) revealRef.current = { key: revealKey, start: performance.now() };

  const [hover, setHoverState] = useState<Hover | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const setHover = (h: Hover | null) => {
    if (hoverRef.current?.turbine.index === h?.turbine.index) return;
    hoverRef.current = h;
    setHoverState(h);
  };

  const effectiveInsets = (): Insets => {
    const vp = sizeRef.current;
    if (vp.width < 640) return COMPACT_INSETS;
    const extra = propsRef.current.insets ?? {};
    const merged = { ...BASE_INSETS };
    for (const key of Object.keys(merged) as (keyof Insets)[]) {
      // Only honour large overlay insets when the canvas is wide enough for them.
      const value = extra[key];
      if (value !== undefined && value < vp.width * 0.4) merged[key] = Math.max(merged[key], value);
    }
    return merged;
  };

  const computeFit = (withWakes: boolean) => {
    const { gridConfig: grid, windParams: wind } = propsRef.current;
    return fitBounds(farmBounds(grid, wind, withWakes), sizeRef.current, grid, effectiveInsets(), MAX_FIT_SCALE);
  };

  const animateTo = (to: View, duration: number) => {
    if (duration <= 0 || prefersReducedMotion()) {
      tweenRef.current = null;
      viewRef.current = to;
    } else {
      tweenRef.current = { from: viewRef.current, to, start: performance.now(), duration };
    }
    setHover(null);
  };

  const frameFarm = (duration: number, withWakes = propsRef.current.turbines.length > 0) => {
    userAdjustedRef.current = false;
    if (sizeRef.current.width > 0) animateTo(computeFit(withWakes), duration);
  };

  // Zoom by `factor` keeping the screen point (sx, sy) fixed.
  const zoomAt = (factor: number, sx: number, sy: number, duration: number) => {
    const { width, height } = sizeRef.current;
    const base = duration > 0 && tweenRef.current ? tweenRef.current.to : viewRef.current;
    const minScale = computeFit(false).scale * 0.2;
    const scale = Math.min(Math.max(base.scale * factor, minScale), MAX_SCALE);
    const ratio = scale / base.scale;
    const cx = sx - width / 2;
    const cy = sy - height / 2;
    userAdjustedRef.current = true;
    animateTo({ scale, panX: cx - (cx - base.panX) * ratio, panY: cy - (cy - base.panY) * ratio }, duration);
  };

  const hasTurbines = turbines.length > 0;
  const insetsKey = JSON.stringify(insets ?? {});
  const firstRevealRef = useRef(revealKey);

  // Re-frame whenever the grid geometry changes or a refit is requested.
  useEffect(() => {
    frameFarm(650);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, gridConfig.rows, gridConfig.cols, gridConfig.rowSpacing, gridConfig.colSpacing]);

  // Make room for overlays / wakes that appear or disappear, unless the user took control.
  useEffect(() => {
    if (!userAdjustedRef.current) frameFarm(600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insetsKey, hasTurbines]);

  // New optimization result: fly to the farm and its wakes (declared last so it wins).
  useEffect(() => {
    if (firstRevealRef.current === revealKey) return;
    frameFarm(1300, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealKey]);

  useEffect(() => setHover(null), [gridConfig, windParams, turbines]);

  // Canvas sizing and the render loop.
  useEffect(() => {
    const container = containerRef.current;
    const oceanCanvas = oceanRef.current;
    const overlay = overlayRef.current;
    if (!container || !oceanCanvas || !overlay) return;
    const ctx = overlay.getContext("2d");
    if (!ctx) return;

    const ocean = OceanRenderer.create(oceanCanvas);
    if (!ocean) setWebglFailed(true);
    const particles = new WindParticles();
    const rotorAngles = new Map<number, number>();
    const reducedMotion = prefersReducedMotion();
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const first = sizeRef.current.width === 0;
      sizeRef.current = { width: rect.width, height: rect.height, dpr };
      overlay.width = Math.max(1, Math.round(rect.width * dpr));
      overlay.height = Math.max(1, Math.round(rect.height * dpr));
      ocean?.resize(rect.width, rect.height, Math.min(dpr, 1.5));
      if (rect.width > 0 && (first || !userAdjustedRef.current)) {
        userAdjustedRef.current = false;
        tweenRef.current = null;
        viewRef.current = computeFit(propsRef.current.turbines.length > 0);
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      if (!reducedMotion) elapsed += dt;

      const vp = sizeRef.current;
      if (vp.width === 0 || vp.height === 0) return;
      const { gridConfig: grid, windParams: wind, turbines: placed, isOptimizing: optimizing } = propsRef.current;

      // Camera tween
      const tween = tweenRef.current;
      if (tween) {
        const t = clamp01((now - tween.start) / tween.duration);
        viewRef.current = lerpView(tween.from, tween.to, easeInOutCubic(t));
        if (t >= 1) tweenRef.current = null;
        if (hoverRef.current) setHover(null);
      }
      const view = viewRef.current;
      const s = view.scale;

      const { width: gw, height: gh } = gridExtent(grid);
      const ox = vp.width / 2 - (gw / 2) * s + view.panX;
      const oy = vp.height / 2 - (gh / 2) * s + view.panY;
      const toScreen = (wx: number, wy: number) => ({ x: ox + wx * s, y: oy + wy * s });
      const u = windDirectionToVector(wind.direction);

      // Reveal animation: turbines appear from upstream to downstream, then wakes grow.
      const rt = (now - revealRef.current.start) / 1000;
      let minProj = Infinity;
      let maxProj = -Infinity;
      for (const t of placed) {
        const proj = t.col * grid.colSpacing * u.x + t.row * grid.rowSpacing * u.y;
        minProj = Math.min(minProj, proj);
        maxProj = Math.max(maxProj, proj);
      }
      const projRange = Math.max(maxProj - minProj, 1e-9);
      const pops: number[] = [];
      const instances: WakeInstance[] = placed.map((t) => {
        const x = t.col * grid.colSpacing;
        const y = t.row * grid.rowSpacing;
        if (reducedMotion || !Number.isFinite(rt)) {
          pops.push(1);
          return { x, y, reveal: 1 };
        }
        const delay = 0.05 + 0.55 * ((x * u.x + y * u.y - minProj) / projRange);
        pops.push(easeOutBack(clamp01((rt - delay) / 0.45)));
        return { x, y, reveal: easeOutCubic(clamp01((rt - delay - 0.15) / 1.7)) };
      });

      const wakeLength = Math.hypot(vp.width, vp.height) / s + Math.hypot(gw, gh) + 4 * wind.rotorRadius;
      const model = {
        ux: u.x,
        uy: u.y,
        rotorRadius: wind.rotorRadius,
        wakeDecay: wind.wakeDecay,
        axialInduction: AXIAL_INDUCTION_FACTOR,
        wakeLength,
      };

      ocean?.render({
        xform: [(2 * s) / vp.width, (2 * view.panX - gw * s) / vp.width, (-2 * s) / vp.height, (gh * s - 2 * view.panY) / vp.height],
        scale: s,
        time: elapsed,
        wind: u,
        windSpeed: wind.speed,
        rotorRadius: wind.rotorRadius,
        wakeDecay: wind.wakeDecay,
        axialInduction: AXIAL_INDUCTION_FACTOR,
        wakeLength,
        turbines: instances,
      });

      // ---- 2D overlay ----
      ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
      ctx.clearRect(0, 0, vp.width, vp.height);

      const r0Px = wind.rotorRadius * s;
      if (!ocean) {
        drawFallbackWakes(
          ctx,
          instances.map((w) => ({ p: toScreen(w.x, w.y), reveal: w.reveal })),
          u.x,
          u.y,
          r0Px,
          wind.wakeDecay,
          wakeLength * s
        );
      }

      const occupied = new Set(placed.map((t) => t.index));
      drawSite(ctx, grid, toScreen, s, occupied, { active: optimizing, time: elapsed, ux: u.x, uy: u.y });

      // Wind particles, advected by the local (waked) wind speed.
      const tl = screenToWorld(view, vp, grid, 0, 0);
      const br = screenToWorld(view, vp, grid, vp.width, vp.height);
      const refScale = computeFit(false).scale;
      if (!reducedMotion) {
        particles.step({
          dt,
          bounds: { minX: tl.x, minY: tl.y, maxX: br.x, maxY: br.y },
          count: Math.round(Math.min(Math.max((vp.width * vp.height) / 3400, PARTICLE_COUNT), 600)),
          ux: u.x,
          uy: u.y,
          advect: (BASE_PARTICLE_SPEED * 60) / (BASE_WIND_SPEED * refScale),
          freeStream: wind.speed,
          deficitAt: (x, y) => sampleDeficit(x, y, instances, model),
        });
        particles.draw(ctx, toScreen, 1);
      }

      // Hover analysis: the hovered turbine's wake cone and the turbines waking it.
      const hovered = hoverRef.current?.turbine;
      const byIndex = new Map(placed.map((t, i) => [t.index, i]));
      if (hovered && byIndex.has(hovered.index)) {
        const hp = toScreen(hovered.col * grid.colSpacing, hovered.row * grid.rowSpacing);
        drawWakeOutline(ctx, hp, u.x, u.y, r0Px, wind.wakeDecay, Math.hypot(vp.width, vp.height));
        const strongest = hovered.sources[0]?.deficit ?? 1;
        for (const src of hovered.sources) {
          const st = placed[byIndex.get(src.index)!];
          if (!st) continue;
          drawSourceLink(ctx, toScreen(st.col * grid.colSpacing, st.row * grid.rowSpacing), hp, src.deficit / strongest);
        }
      }

      // Turbines (rotor speed follows the local wind: ω = λ·u(1 − d) / r₀)
      const pitchPx = Math.min(grid.rowSpacing, grid.colSpacing) * s;
      const showLabels = r0Px >= 9 && pitchPx >= 64;
      const glyphs: TurbineGlyph[] = placed.map((t, i) => {
        const omega = (TIP_SPEED_RATIO * wind.speed * (1 - t.deficit)) / wind.rotorRadius;
        const angle = (rotorAngles.get(t.index) ?? t.index * 1.7) + (reducedMotion ? 0 : omega * dt);
        rotorAngles.set(t.index, angle);
        return {
          p: toScreen(instances[i].x, instances[i].y),
          radius: r0Px,
          ux: u.x,
          uy: u.y,
          angle,
          efficiency: t.efficiency,
          pop: pops[i],
          highlighted: hovered?.index === t.index,
        };
      });
      for (const g of glyphs) drawTurbine(ctx, g);
      if (showLabels) {
        glyphs.forEach((g, i) => drawTurbineLabel(ctx, g, `${(placed[i].efficiency * 100).toFixed(0)}%`));
      }
      if (hovered && byIndex.has(hovered.index)) {
        const g = glyphs[byIndex.get(hovered.index)!];
        ctx.beginPath();
        ctx.arc(g.p.x, g.p.y, Math.max(g.radius, 6) + 6, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(236, 242, 246, 0.7)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      drawScaleBar(ctx, 20, vp.height - 20, s);
    };
    rafId = requestAnimationFrame(frame);

    // Wheel zoom needs a non-passive listener to prevent page scrolling.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = overlay.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-delta * 0.0015), e.clientX - rect.left, e.clientY - rect.top, 0);
    };
    overlay.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      overlay.removeEventListener("wheel", onWheel);
      ocean?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const localPoint = (e: React.PointerEvent) => {
    const rect = overlayRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const findTurbine = (x: number, y: number): Hover | null => {
    const view = viewRef.current;
    const vp = sizeRef.current;
    const { width: gw, height: gh } = gridExtent(gridConfig);
    const hitRadius = Math.max(windParams.rotorRadius * view.scale * 0.8, TURBINE_HOVER_RADIUS * 0.6);
    let best: Hover | null = null;
    let bestDist = hitRadius;
    turbines.forEach((t, i) => {
      const sx = vp.width / 2 + (t.col * gridConfig.colSpacing - gw / 2) * view.scale + view.panX;
      const sy = vp.height / 2 + (t.row * gridConfig.rowSpacing - gh / 2) * view.scale + view.panY;
      const dist = Math.hypot(sx - x, sy - y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = { turbine: t, number: i + 1, x: sx, y: sy };
      }
    });
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { ...localPoint(e), moved: false };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const point = localPoint(e);
    const drag = dragRef.current;
    if (drag) {
      const dx = point.x - drag.x;
      const dy = point.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      if (!drag.moved) setIsDragging(true);
      drag.moved = true;
      drag.x = point.x;
      drag.y = point.y;
      userAdjustedRef.current = true;
      tweenRef.current = null;
      const view = viewRef.current;
      viewRef.current = { ...view, panX: view.panX + dx, panY: view.panY + dy };
      setHover(null);
      return;
    }
    if (!tweenRef.current) setHover(findTurbine(point.x, point.y));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
    setIsDragging(false);
  };

  const { width: viewWidth, height: viewHeight } = sizeRef.current;
  const tooltipLeft = hover && hover.x + 270 > viewWidth ? hover.x - 256 : (hover?.x ?? 0) + 22;
  const tooltipTop = hover ? Math.min(Math.max(hover.y - 60, 12), Math.max(viewHeight - 230, 12)) : 0;
  const localSpeed = hover ? windParams.speed * (1 - hover.turbine.deficit) : 0;
  const numberBySlot = new Map(turbines.map((t, i) => [t.index, i + 1]));

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden bg-ocean">
      <canvas ref={oceanRef} className="absolute inset-0 h-full w-full" aria-hidden />
      <canvas
        ref={overlayRef}
        className={`absolute inset-0 h-full w-full touch-none ${
          isDragging ? "cursor-grabbing" : hover ? "cursor-pointer" : "cursor-grab"
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={() => frameFarm(600)}
        aria-label="Wind farm layout visualization"
        role="img"
      />

      {isOptimizing && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden bg-white/5">
          <div className="h-full w-1/3 animate-indeterminate bg-gradient-to-r from-transparent via-foreground/70 to-transparent" />
        </div>
      )}

      {/* Wind indicator */}
      <div className="panel pointer-events-none absolute left-4 top-4 flex items-center gap-3 py-2 pl-2 pr-4">
        <svg viewBox="0 0 40 40" className="h-10 w-10 shrink-0" aria-hidden>
          <circle cx="20" cy="20" r="18.5" fill="none" stroke="hsl(var(--border))" />
          {Array.from({ length: 12 }, (_, i) => (
            <line
              key={i}
              x1="20"
              y1="2.5"
              x2="20"
              y2={i % 3 === 0 ? 6 : 4.5}
              stroke="hsl(var(--muted-foreground))"
              strokeOpacity={i % 3 === 0 ? 0.8 : 0.4}
              transform={`rotate(${i * 30} 20 20)`}
            />
          ))}
          <text x="20" y="13" textAnchor="middle" fontSize="6" fontWeight="600" fill="hsl(var(--muted-foreground))">
            N
          </text>
          <g
            style={{ transform: `rotate(${windParams.direction}deg)`, transformOrigin: "20px 20px", transition: "transform 250ms ease-out" }}
          >
            <line x1="20" y1="11" x2="20" y2="27" stroke="hsl(var(--foreground))" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M15.8 25 L20 31 L24.2 25 Z" fill="hsl(var(--foreground))" />
          </g>
        </svg>
        <div className="leading-tight">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Wind</div>
          <div className="text-sm font-semibold tabular-nums">
            {compassName(windParams.direction)}
            <span className="ml-1.5 font-normal text-muted-foreground">
              {windParams.direction}° · {windParams.speed} m/s
            </span>
          </div>
        </div>
      </div>

      {/* Efficiency legend, next to the scale bar */}
      {turbines.length > 0 && (
        <div className="pointer-events-none absolute bottom-[14px] left-[168px] hidden items-center gap-2.5 text-[10px] tabular-nums text-muted-foreground sm:flex">
          <span className="uppercase tracking-[0.14em]">Efficiency</span>
          <span>0</span>
          <span className="h-1 w-24 rounded-full" style={{ background: EFFICIENCY_GRADIENT }} />
          <span>100%</span>
        </div>
      )}

      {webglFailed && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 text-[11px] text-muted-foreground/70">
          WebGL2 unavailable — using simplified rendering
        </div>
      )}

      {/* Turbine tooltip */}
      {hover && !isDragging && (
        <div
          className="panel pointer-events-none absolute z-20 w-[236px] p-3.5 text-xs animate-in fade-in-0 zoom-in-95"
          style={{ left: tooltipLeft, top: tooltipTop }}
        >
          <div className="mb-2.5 flex items-baseline justify-between">
            <span className="text-sm font-semibold">Turbine {hover.number}</span>
            <span className="text-[11px] text-muted-foreground">
              Row {rowLabel(hover.turbine.row)} · Col {hover.turbine.col + 1}
            </span>
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 tabular-nums">
            <span className="text-muted-foreground">Power</span>
            <span className="font-semibold text-foreground">{hover.turbine.powerMW.toFixed(3)} MW</span>
            <span className="text-muted-foreground">Efficiency</span>
            <span className="font-semibold" style={{ color: getPowerColor(hover.turbine.efficiency) }}>
              {(hover.turbine.efficiency * 100).toFixed(1)}%
            </span>
            <span className="text-muted-foreground">Combined deficit</span>
            <span>{(hover.turbine.deficit * 100).toFixed(1)}%</span>
            <span className="text-muted-foreground">Local wind</span>
            <span>{localSpeed.toFixed(2)} m/s</span>
          </div>
          <div className="mt-3 border-t border-border/60 pt-2.5">
            {hover.turbine.sources.length === 0 ? (
              <span className="text-muted-foreground">Free stream — no upstream wakes</span>
            ) : (
              <>
                <div className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  In the wake of
                </div>
                <div className="space-y-1 tabular-nums">
                  {hover.turbine.sources.slice(0, 4).map((src) => (
                    <div key={src.index} className="flex items-center justify-between">
                      <span>Turbine {numberBySlot.get(src.index)}</span>
                      <span className="text-muted-foreground">d = {(src.deficit * 100).toFixed(1)}%</span>
                    </div>
                  ))}
                  {hover.turbine.sources.length > 4 && (
                    <div className="text-muted-foreground">+{hover.turbine.sources.length - 4} more</div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
