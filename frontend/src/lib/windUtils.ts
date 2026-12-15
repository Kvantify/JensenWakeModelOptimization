/**
 * Wind-related utility functions and calculations
 *
 * This module centralizes wind physics calculations used across the application,
 * following the meteorological convention where wind direction indicates where
 * the wind is coming FROM (0° = North, 90° = East, etc.)
 */

export interface WindVector {
  x: number;
  y: number;
}

/**
 * Convert wind direction (in degrees) to a velocity vector
 * Uses meteorological convention:
 * - 0° = FROM North = TO South = moving down (+Y)
 * - 90° = FROM East = TO West = moving left (-X)
 * - 180° = FROM South = TO North = moving up (-Y)
 * - 270° = FROM West = TO East = moving right (+X)
 *
 * @param direction Wind direction in degrees (0-360)
 * @param magnitude Optional magnitude multiplier (default: 1)
 * @returns WindVector with x and y components
 */
export function windDirectionToVector(direction: number, magnitude: number = 1): WindVector {
  const windDir = (direction * Math.PI) / 180;
  return {
    x: -Math.sin(windDir) * magnitude,
    y: Math.cos(windDir) * magnitude,
  };
}

/**
 * Convert wind direction to radians
 *
 * @param direction Wind direction in degrees (0-360)
 * @returns Wind direction in radians
 */
export function windDirectionToRadians(direction: number): number {
  return (direction * Math.PI) / 180;
}

/**
 * Calculate the canvas rotation angle for visualizing wind direction
 * Canvas rotation convention: 0 = East, Math.PI/2 = South
 *
 * @param direction Wind direction in degrees (0-360)
 * @returns Rotation angle in radians for canvas context
 */
export function windDirectionToCanvasRotation(direction: number): number {
  const windDirRad = windDirectionToRadians(direction);
  // Wind from North (0°) travels South, needs Math.PI/2 rotation
  return windDirRad + Math.PI / 2;
}

const COMPASS_POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/**
 * 8-point compass name for a meteorological wind direction (where the wind comes FROM).
 */
export function compassName(direction: number): string {
  const normalized = ((direction % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(normalized / 45) % 8];
}
