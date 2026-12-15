import type { WakeInstance } from "./OceanRenderer";

export interface WakeModel {
  /** Unit vector the wind blows towards */
  ux: number;
  uy: number;
  rotorRadius: number;
  wakeDecay: number;
  axialInduction: number;
  /** Full wake length (m); combined with each turbine's `reveal` for the intro animation */
  wakeLength: number;
}

/**
 * Combined Jensen deficit √min(Σᵢ dᵢ², 1) at world point (px, py) — the CPU twin of the
 * GPU wake field, used to slow wind particles down inside wakes.
 */
export const sampleDeficit = (px: number, py: number, turbines: WakeInstance[], m: WakeModel): number => {
  let sum = 0;
  for (let i = 0; i < turbines.length; i++) {
    const t = turbines[i];
    const dx = px - t.x;
    const dy = py - t.y;
    const x = dx * m.ux + dy * m.uy;
    if (x <= 0 || x > t.reveal * m.wakeLength) continue;
    const R = m.rotorRadius + m.wakeDecay * x;
    if (Math.abs(dy * m.ux - dx * m.uy) > R) continue;
    const ratio = m.rotorRadius / R;
    const d = 2 * m.axialInduction * ratio * ratio;
    sum += d * d;
  }
  return Math.sqrt(Math.min(sum, 1));
};
