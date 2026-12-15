import { windDirectionToVector } from "./windUtils";
import {
  AIR_DENSITY,
  POWER_COEFFICIENT,
  AXIAL_INDUCTION_FACTOR,
  WATTS_TO_MW,
} from "./constants";

export interface GridConfig {
  rows: number;
  cols: number;
  rowSpacing: number;
  colSpacing: number;
}

export interface WindParams {
  direction: number;
  speed: number;
  rotorRadius: number;
  wakeDecay: number;
}

export interface SlotPosition {
  x: number;
  y: number;
}

/**
 * Calculate grid slot positions based on grid configuration
 */
export const calculateSlotPositions = (gridConfig: GridConfig): SlotPosition[] => {
  const slots: SlotPosition[] = [];
  for (let row = 0; row < gridConfig.rows; row++) {
    for (let col = 0; col < gridConfig.cols; col++) {
      slots.push({
        x: col * gridConfig.colSpacing,
        y: row * gridConfig.rowSpacing,
      });
    }
  }
  return slots;
};

/**
 * Calculate distance matrix between all slot positions
 */
export const calculateDistanceMatrix = (slots: SlotPosition[]): number[][] => {
  const N = slots.length;
  const distanceMatrix: number[][] = Array(N).fill(0).map(() => Array(N).fill(0));

  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i === j) continue;

      const dx = slots[j].x - slots[i].x;
      const dy = slots[j].y - slots[i].y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      distanceMatrix[i][j] = distance;
    }
  }

  return distanceMatrix;
};

/**
 * Calculate the downstream distance of a point along the wind direction.
 * This is the projection of the displacement vector onto the wind direction vector.
 *
 * @param dx X displacement from upstream to downstream point
 * @param dy Y displacement from upstream to downstream point
 * @param windVector Normalized wind direction vector
 * @returns Downstream distance (positive if downstream, negative/zero if upstream)
 */
const calculateDownstreamDistance = (
  dx: number,
  dy: number,
  windVector: { x: number; y: number }
): number => {
  return dx * windVector.x + dy * windVector.y;
};

/**
 * Calculate the perpendicular distance from a point to the wake centerline.
 * Uses the cross product to find the perpendicular distance from the wake axis.
 *
 * @param dx X displacement from upstream to downstream point
 * @param dy Y displacement from upstream to downstream point
 * @param windVector Normalized wind direction vector
 * @returns Perpendicular distance from wake centerline (always positive)
 */
const calculatePerpendicularDistance = (
  dx: number,
  dy: number,
  windVector: { x: number; y: number }
): number => {
  // Cross product gives the perpendicular distance
  // |u × v| = |u||v|sin(θ), but since windVector is normalized, this simplifies
  const crossProduct = dx * windVector.y - dy * windVector.x;
  return Math.abs(crossProduct);
};

/**
 * Calculate the wake radius at a given downstream distance using the Jensen model.
 * The wake expands linearly: r(x) = r₀ + α·x
 *
 * @param downstreamDistance Distance downstream from the turbine
 * @param rotorRadius Initial rotor radius (r₀)
 * @param wakeDecay Wake decay constant (α)
 * @returns Wake radius at the given distance
 */
const calculateWakeRadius = (
  downstreamDistance: number,
  rotorRadius: number,
  wakeDecay: number
): number => {
  return rotorRadius + wakeDecay * downstreamDistance;
};

/**
 * Check if a downstream turbine is within the wake cone of an upstream turbine.
 *
 * @param perpendicularDistance Distance from wake centerline
 * @param wakeRadius Wake radius at the downstream position
 * @returns True if the turbine is within the wake cone
 */
const isWithinWakeCone = (
  perpendicularDistance: number,
  wakeRadius: number
): boolean => {
  return perpendicularDistance <= wakeRadius;
};

/**
 * Calculate the Jensen wake deficit at a given downstream distance.
 * Formula: d = 2a * (r₀ / (r₀ + α·x))²
 * where a = 1/3 is the Betz limit axial induction factor
 *
 * @param distance Downstream (along-wind) distance x from the upstream turbine
 * @param rotorRadius Initial rotor radius (r₀)
 * @param wakeDecay Wake decay constant (α)
 * @returns Wake deficit value (0 to 2a ≈ 0.67)
 */
export const calculateJensenDeficit = (
  distance: number,
  rotorRadius: number,
  wakeDecay: number
): number => {
  const ratio = rotorRadius / (rotorRadius + wakeDecay * distance);
  return 2 * AXIAL_INDUCTION_FACTOR * Math.pow(ratio, 2);
};

/**
 * Jensen wake deficit at slot j caused by a turbine at slot i (0 if j is not in i's wake).
 *
 * Takes into account:
 * 1. Wind direction (only downstream turbines are affected)
 * 2. Wake cone geometry (only turbines within the expanding wake cone are affected)
 * 3. Jensen wake model (deficit decreases with downstream distance)
 */
export const pairDeficit = (
  from: SlotPosition,
  to: SlotPosition,
  windVector: { x: number; y: number },
  windParams: WindParams
): number => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  // Only process if `to` is downstream of `from`
  const downstreamDistance = calculateDownstreamDistance(dx, dy, windVector);
  if (downstreamDistance <= 0) return 0;

  const perpendicularDistance = calculatePerpendicularDistance(dx, dy, windVector);
  const wakeRadius = calculateWakeRadius(
    downstreamDistance,
    windParams.rotorRadius,
    windParams.wakeDecay
  );
  if (!isWithinWakeCone(perpendicularDistance, wakeRadius)) return 0;

  return calculateJensenDeficit(downstreamDistance, windParams.rotorRadius, windParams.wakeDecay);
};

/**
 * Calculate wake deficit matrix using Jensen wake model with cone geometry.
 *
 * @param slots Array of slot positions
 * @param windParams Wind parameters including direction, speed, rotor radius, and wake decay
 * @returns NxN deficit matrix where element [i][j] is the deficit at slot j caused by a turbine at slot i
 */
export const calculateDeficitMatrix = (
  slots: SlotPosition[],
  windParams: WindParams
): number[][] => {
  const windVector = windDirectionToVector(windParams.direction);
  return slots.map((from, i) =>
    slots.map((to, j) => (i === j ? 0 : pairDeficit(from, to, windVector, windParams)))
  );
};

/**
 * Calculate deficit matrix for a specific placement configuration.
 * Rows of empty slots are left at zero since they cannot cast a wake.
 *
 * @param slots Array of slot positions
 * @param placement Binary array indicating turbine placement (1 = turbine, 0 = empty)
 * @param windParams Wind parameters
 * @returns NxN deficit matrix where element [i][j] is the deficit at slot j caused by a turbine at slot i
 */
export const calculateDeficitMatrixForPlacement = (
  slots: SlotPosition[],
  placement: number[],
  windParams: WindParams
): number[][] => {
  const windVector = windDirectionToVector(windParams.direction);
  return slots.map((from, i) =>
    slots.map((to, j) =>
      i === j || placement[i] !== 1 ? 0 : pairDeficit(from, to, windVector, windParams)
    )
  );
};

/**
 * Calculate the total wake deficit experienced by a turbine at a given index.
 * Uses the square root of sum of squares method for combining multiple wake deficits.
 *
 * @param index Index of the turbine
 * @param placement Binary array indicating turbine placement
 * @param deficitMatrix Precomputed deficit matrix
 * @returns Total wake deficit as a fraction (0-1)
 */
export const calculateTurbineDeficit = (
  index: number,
  placement: number[],
  deficitMatrix: number[][]
): number => {
  const N = placement.length;
  let deficitSquaredSum = 0;

  for (let i = 0; i < N; i++) {
    if (placement[i] === 1 && i !== index) {
      deficitSquaredSum += deficitMatrix[i][index] * deficitMatrix[i][index];
    }
  }

  // Clamp to avoid non-physical combined deficit > 1
  const clampedSq = Math.min(deficitSquaredSum, 1);
  return Math.sqrt(clampedSq);
};

/**
 * Calculate power output for a turbine given its wake deficit.
 * Uses the cubic relationship: P = (1 - deficit)³
 *
 * @param deficit Total wake deficit (0-1)
 * @returns Power output as fraction of free-stream power (0-1)
 */
export const calculatePowerFromDeficit = (deficit: number): number => {
  // Ensure deficit stays within [0, 1] for stability
  const d = Math.max(0, Math.min(deficit, 1));
  return Math.pow(1 - d, 3);
};

/**
 * Calculate the actual power output in MW for a turbine.
 * Uses the standard wind turbine power equation: P = 0.5 × ρ × A × V³ × Cp × efficiency
 *
 * For the Betz limit with axial induction factor a = 1/3:
 * Cp = 4a(1-a)² = 4(1/3)(2/3)² = 16/27 ≈ 0.5926
 *
 * This gives: P = κ₂ × V³ × (1-d)³
 * where κ₂ = (8π ρ r₀²)/27
 *
 * @param windSpeed Wind speed in m/s (u in the mathematical model)
 * @param rotorRadius Rotor radius in meters (r₀ in the mathematical model)
 * @param efficiency Power efficiency fraction (0-1) from wake effects, equals (1-d)³
 * @returns Actual power output in MW
 */
export const calculateActualPowerMW = (
  windSpeed: number,
  rotorRadius: number,
  efficiency: number
): number => {
  // Calculate rotor swept area
  const rotorArea = Math.PI * Math.pow(rotorRadius, 2); // m² (A = πr₀²)

  // Calculate base power in Watts: P = 0.5 × ρ × A × V³ × Cp
  // This equals κ₂ × V³ where κ₂ = (8π ρ r₀²)/27
  const basePowerWatts = 0.5 * AIR_DENSITY * rotorArea * Math.pow(windSpeed, 3) * POWER_COEFFICIENT;

  // Apply efficiency from wake effects: efficiency = (1-d)³
  // where d = √(Σᵢ dᵢⱼ² yᵢ) is the combined deficit
  const actualPowerWatts = basePowerWatts * efficiency;

  // Convert to MW
  return actualPowerWatts / WATTS_TO_MW;
};

/**
 * Prepare optimization payload for API call
 */
export const prepareOptimizationPayload = (
  gridConfig: GridConfig,
  windParams: WindParams,
  numTurbines: number
) => {
  const N = gridConfig.rows * gridConfig.cols;
  const slots = calculateSlotPositions(gridConfig);
  // The backend works in float32, so 7 significant digits are lossless and keep the
  // JSON payload small for large grids (up to 900x900 entries).
  const deficitMatrix = calculateDeficitMatrix(slots, windParams).map((row) =>
    row.map((d) => (d === 0 ? 0 : Number(d.toPrecision(7))))
  );

  return {
    D: deficitMatrix,
    k: numTurbines,
    N: N,
    windSpeed: windParams.speed,
    rotorRadius: windParams.rotorRadius,
  };
};

export interface WakeSource {
  /** Slot index of the upstream turbine */
  index: number;
  /** Single-wake deficit it causes at this turbine */
  deficit: number;
}

export interface TurbineState {
  /** Slot index (row-major) */
  index: number;
  row: number;
  col: number;
  /** Combined wake deficit (0-1) */
  deficit: number;
  /** Power as fraction of free-stream power (0-1) */
  efficiency: number;
  /** Power output in MW */
  powerMW: number;
  /** Upstream turbines whose wake reaches this turbine, strongest first */
  sources: WakeSource[];
}

export interface FarmSummary {
  turbines: TurbineState[];
  totalPowerMW: number;
  /** Power the same turbines would produce without any wake losses */
  freeStreamPowerMW: number;
  /** totalPowerMW / freeStreamPowerMW (1 when there are no turbines) */
  efficiency: number;
}

/**
 * Evaluate every placed turbine for the current wind conditions.
 * This mirrors the backend power model, so it can be recomputed live when parameters change.
 */
export const calculateFarmSummary = (
  gridConfig: GridConfig,
  windParams: WindParams,
  placement: number[]
): FarmSummary => {
  const slots = calculateSlotPositions(gridConfig);
  const windVector = windDirectionToVector(windParams.direction);
  const placed: number[] = [];
  for (let i = 0; i < slots.length; i++) {
    if (placement[i] === 1) placed.push(i);
  }

  const freeStreamTurbineMW = calculateActualPowerMW(windParams.speed, windParams.rotorRadius, 1);
  const turbines = placed.map((j) => {
    let deficitSquaredSum = 0;
    const sources: WakeSource[] = [];
    for (const i of placed) {
      if (i === j) continue;
      const d = pairDeficit(slots[i], slots[j], windVector, windParams);
      if (d > 0) sources.push({ index: i, deficit: d });
      deficitSquaredSum += d * d;
    }
    sources.sort((a, b) => b.deficit - a.deficit);
    const deficit = Math.sqrt(Math.min(deficitSquaredSum, 1));
    const efficiency = calculatePowerFromDeficit(deficit);
    return {
      index: j,
      row: Math.floor(j / gridConfig.cols),
      col: j % gridConfig.cols,
      deficit,
      efficiency,
      powerMW: freeStreamTurbineMW * efficiency,
      sources,
    };
  });

  const totalPowerMW = turbines.reduce((sum, t) => sum + t.powerMW, 0);
  const freeStreamPowerMW = freeStreamTurbineMW * turbines.length;
  return {
    turbines,
    totalPowerMW,
    freeStreamPowerMW,
    efficiency: freeStreamPowerMW > 0 ? totalPowerMW / freeStreamPowerMW : 1,
  };
};

/**
 * log10 of the binomial coefficient C(n, k); finite even when C(n, k) overflows a double.
 */
export const log10Binomial = (n: number, k: number): number => {
  if (k < 0 || k > n) return -Infinity;
  k = Math.min(k, n - k);
  let result = 0;
  for (let i = 0; i < k; i++) {
    result += Math.log10(n - i) - Math.log10(i + 1);
  }
  return result;
};

/** Human-readable size of the layout search space C(n, k). */
export const formatSearchSpace = (n: number, k: number): string => {
  const log = log10Binomial(n, k);
  if (log < 15) return Math.round(10 ** log).toLocaleString();
  return `≈ 10^${Math.floor(log)}`;
};
