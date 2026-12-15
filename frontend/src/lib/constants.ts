/**
 * Physical and Model Constants for Wind Farm Optimization
 *
 * These constants are based on the Jensen Wake Model and standard
 * wind turbine physics as described in the mathematical model.
 *
 * Note: These constants are loaded from the centralized CONSTANTS.json
 * file in the project root.
 */

import CONSTANTS_JSON from '../../../CONSTANTS.json';

// ============================================================================
// Physical Constants
// ============================================================================

/**
 * Air density at sea level (ρ)
 * Unit: kg/m³
 */
export const AIR_DENSITY = CONSTANTS_JSON.physical.airDensity.value;

// ============================================================================
// Jensen Wake Model Constants
// ============================================================================

/**
 * Axial induction factor for Betz limit (a)
 *
 * At the Betz limit, a = 1/3, which maximizes power extraction.
 * This means the wind speed at the rotor plane is u(1-a) = 2u/3,
 * and the wind speed far downstream is u(1-2a) = u/3.
 */
export const AXIAL_INDUCTION_FACTOR = CONSTANTS_JSON.jensenWakeModel.axialInductionFactor.value;

/**
 * Power coefficient for Betz limit (Cp)
 *
 * Formula: Cp = 4a(1-a)²
 * With a = 1/3: Cp = 4(1/3)(2/3)² = 16/27 ≈ 0.5926
 *
 * This is the maximum theoretical efficiency for power extraction
 * from the wind according to the Betz limit.
 */
export const POWER_COEFFICIENT = CONSTANTS_JSON.jensenWakeModel.powerCoefficient.value;

// ============================================================================
// Animation Constants
// ============================================================================

/**
 * Base animation speed for wind particles on canvas
 * Unit: pixels per frame at base wind speed
 */
export const BASE_PARTICLE_SPEED = CONSTANTS_JSON.animation.baseParticleSpeed.value;

/**
 * Reference wind speed for animation scaling
 * Unit: m/s
 */
export const BASE_WIND_SPEED = CONSTANTS_JSON.animation.baseWindSpeed.value;

/**
 * Base animation duration for UI overlay wind particles
 * Unit: seconds at base wind speed
 */
export const BASE_ANIMATION_DURATION = CONSTANTS_JSON.animation.baseAnimationDuration.value;

/**
 * Number of animated wind particles on canvas
 */
export const PARTICLE_COUNT = CONSTANTS_JSON.animation.particleCount.value;

/**
 * Number of animated wind flow lines in UI overlay
 */
export const WIND_FLOW_LINE_COUNT = CONSTANTS_JSON.animation.windFlowLineCount.value;

// ============================================================================
// Visualization Constants
// ============================================================================

/**
 * Hover detection radius for turbine tooltips
 * Unit: pixels
 */
export const TURBINE_HOVER_RADIUS = CONSTANTS_JSON.visualization.turbineHoverRadius.value;

// ============================================================================
// Unit Conversion Constants
// ============================================================================

/**
 * Conversion factor from Watts to Megawatts
 */
export const WATTS_TO_MW = CONSTANTS_JSON.unitConversion.wattsToMW.value;

// ============================================================================
// UI helpers
// ============================================================================

/**
 * Pick only the slider bounds from a CONSTANTS.json constraint entry
 * (entries also carry `unit`/`description`, which must not leak into component props).
 */
export const sliderRange = ({ min, max, step }: { min: number; max: number; step: number }) => ({
  min,
  max,
  step,
});
