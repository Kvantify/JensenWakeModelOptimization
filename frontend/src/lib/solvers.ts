import CONSTANTS_JSON from "../../../CONSTANTS.json";
import { log10Binomial } from "./optimizationUtils";

export const MAX_OPTIMAL_SOLVER_COMBINATIONS =
  CONSTANTS_JSON.optimization.maxOptimalSolverCombinations.value;

export interface SolverInfo {
  id: string;
  name: string;
  /** Compact name for summaries */
  short: string;
  description: string;
  badge: string;
  exhaustive?: boolean;
  /** Runs as a background job with live progress, for at most this many seconds. */
  timeLimitSeconds?: number;
}

/** Solvers exposed by the backend `/optimize` endpoint. */
export const SOLVERS: SolverInfo[] = [
  {
    id: "rust",
    name: "Exhaustive search",
    short: "Exhaustive",
    description: "Evaluates every layout in parallel. Guaranteed optimum, small grids only.",
    badge: "Optimal",
    exhaustive: true,
  },
  {
    id: "local_search",
    name: "Local search",
    short: "Local search",
    description:
      "Greedy start refined by simulated annealing and swap moves. Near-optimal in milliseconds, any grid size.",
    badge: "Recommended",
  },
  {
    id: "deep_search",
    name: "Deep search",
    short: "Deep",
    description:
      "Refines the local search result with rounds of parallel annealing on all cores. Best layouts; stops when converged or after 30 s.",
    badge: "Best · ≤30 s",
    timeLimitSeconds: 30,
  },
  {
    id: "greedy_rust",
    name: "Greedy",
    short: "Greedy",
    description: "Adds one turbine at a time where it increases farm power most.",
    badge: "Fastest",
  },
  {
    id: "pymoo_ga",
    name: "Genetic algorithm",
    short: "Genetic",
    description: "Evolves a population of layouts with crossover and mutation (pymoo).",
    badge: "Metaheuristic",
  },
  {
    id: "random_rust",
    name: "Random search",
    short: "Random",
    description: "Best of 2,000 random layouts. Useful as a baseline.",
    badge: "Baseline",
  },
];

export const getSolver = (id: string): SolverInfo => SOLVERS.find((s) => s.id === id) ?? SOLVERS[0];

/** True if exhaustive search over C(n, k) layouts exceeds the configured limit. */
export const exceedsExhaustiveLimit = (n: number, k: number): boolean =>
  log10Binomial(n, k) > Math.log10(MAX_OPTIMAL_SOLVER_COMBINATIONS);
