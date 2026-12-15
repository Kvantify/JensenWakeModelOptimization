/**
 * Efficiency color scale used for turbines and power readouts:
 * muted terracotta (0%) → ochre (50%) → sea green (100%).
 * Stops are interpolated in HSL so the ramp stays even and desaturated.
 */
const STOPS: [number, [number, number, number]][] = [
  [0, [6, 58, 58]],
  [0.5, [38, 62, 60]],
  [1, [158, 38, 56]],
];

export const efficiencyHsl = (efficiency: number): [number, number, number] => {
  const p = Math.max(0, Math.min(1, efficiency));
  for (let i = 1; i < STOPS.length; i++) {
    const [p1, c1] = STOPS[i];
    if (p <= p1) {
      const [p0, c0] = STOPS[i - 1];
      const t = (p - p0) / (p1 - p0);
      return [0, 1, 2].map((k) => c0[k] + (c1[k] - c0[k]) * t) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
};

export const getPowerColor = (efficiency: number, alpha = 1): string => {
  const [h, s, l] = efficiencyHsl(efficiency);
  return `hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}% / ${alpha})`;
};

/** CSS gradient matching the scale (for legends). */
export const EFFICIENCY_GRADIENT = `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1]
  .map((p) => `${getPowerColor(p)} ${p * 100}%`)
  .join(", ")})`;
