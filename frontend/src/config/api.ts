/**
 * API Configuration
 *
 * Configure the backend API endpoint here.
 * For local development, the backend server runs on localhost:5001
 */

export const API_CONFIG = {
  BASE_URL: import.meta.env.VITE_API_URL || 'http://localhost:5001',
  ENDPOINTS: {
    OPTIMIZE: '/optimize',
    JOBS: '/jobs',
    HEALTH: '/health',
  },
} as const;

/**
 * Get the full URL for an API endpoint
 */
export function getApiUrl(endpoint: keyof typeof API_CONFIG.ENDPOINTS): string {
  return `${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS[endpoint]}`;
}
