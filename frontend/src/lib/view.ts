import type { GridConfig, WindParams } from "./optimizationUtils";
import { windDirectionToVector } from "./windUtils";

/**
 * Camera for the farm canvas. World coordinates are meters with x = East (column) and
 * y = South (row), so the grid origin (row 0, col 0) is the north-west slot.
 * The grid center is drawn at the screen center offset by (panX, panY).
 */
export interface View {
  /** Pixels per meter */
  scale: number;
  panX: number;
  panY: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const gridExtent = (grid: GridConfig) => ({
  width: (grid.cols - 1) * grid.colSpacing,
  height: (grid.rows - 1) * grid.rowSpacing,
});

export const worldToScreen = (view: View, vp: Viewport, grid: GridConfig, wx: number, wy: number) => {
  const { width: gw, height: gh } = gridExtent(grid);
  return {
    x: vp.width / 2 + (wx - gw / 2) * view.scale + view.panX,
    y: vp.height / 2 + (wy - gh / 2) * view.scale + view.panY,
  };
};

export const screenToWorld = (view: View, vp: Viewport, grid: GridConfig, sx: number, sy: number) => {
  const { width: gw, height: gh } = gridExtent(grid);
  return {
    x: (sx - vp.width / 2 - view.panX) / view.scale + gw / 2,
    y: (sy - vp.height / 2 - view.panY) / view.scale + gh / 2,
  };
};

/**
 * Region worth framing: the grid (padded by one rotor radius) and, when turbines are
 * placed, enough water downstream to show how the wakes develop.
 */
export const farmBounds = (grid: GridConfig, wind: WindParams, includeWakes: boolean): Bounds => {
  const { width: gw, height: gh } = gridExtent(grid);
  // Matches the dashed site boundary (half a grid pitch) so it and its labels stay in view.
  const pad = Math.max(1.2 * wind.rotorRadius, 0.5 * Math.min(grid.rowSpacing, grid.colSpacing));
  const corners = [
    [-pad, -pad],
    [gw + pad, -pad],
    [-pad, gh + pad],
    [gw + pad, gh + pad],
  ];
  if (includeWakes) {
    const u = windDirectionToVector(wind.direction);
    const reach = Math.max(0.35 * Math.max(gw, gh), 5 * wind.rotorRadius);
    for (const [x, y] of corners.slice(0, 4)) corners.push([x + u.x * reach, y + u.y * reach]);
  }
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
};

/** View that fits `bounds` inside the viewport minus `insets`. */
export const fitBounds = (
  bounds: Bounds,
  vp: Viewport,
  grid: GridConfig,
  insets: Insets,
  maxScale: number
): View => {
  const availW = Math.max(vp.width - insets.left - insets.right, 40);
  const availH = Math.max(vp.height - insets.top - insets.bottom, 40);
  const bw = Math.max(bounds.maxX - bounds.minX, 1);
  const bh = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.max(Math.min(availW / bw, availH / bh, maxScale), 1e-3);
  const { width: gw, height: gh } = gridExtent(grid);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const targetX = insets.left + availW / 2;
  const targetY = insets.top + availH / 2;
  return {
    scale,
    panX: targetX - vp.width / 2 - (cx - gw / 2) * scale,
    panY: targetY - vp.height / 2 - (cy - gh / 2) * scale,
  };
};

/** Round number (1, 2 or 5 × 10ⁿ meters) whose on-screen length is close to `targetPx`. */
export const niceScaleLength = (scale: number, targetPx = 110): number => {
  const raw = targetPx / scale;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n >= 5 ? 5 : n >= 2 ? 2 : 1) * pow;
};

export const formatDistance = (m: number): string => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
