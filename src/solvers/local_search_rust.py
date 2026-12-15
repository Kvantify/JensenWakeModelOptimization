"""Rust-accelerated local search solver for wind farm layout optimization."""

import time

import numpy as np
from local_search_rust_solver import solve_local_search
from numpy.typing import NDArray

from src.results import OptimizationResult
from src.solvers.solver import Solver


class LocalSearchRustSolver(Solver):
    """Greedy start + simulated annealing over swap moves + exhaustive 1-swap local search.

    Every swap (move one turbine to a free slot) is scored exactly using only the slots inside
    the two affected wakes, so hundreds of thousands of moves take milliseconds. Restarts run
    in parallel; the result is never worse than the greedy layout and is a 1-swap local
    optimum. Results are deterministic for a given seed.
    """

    def __init__(self, restarts: int = 8, sweeps: int = 200, seed: int | None = None) -> None:
        """Initialize the solver.

        Args:
            restarts: Independent annealing runs (executed in parallel); the best is returned.
            sweeps: Annealing moves per restart, in units of the number of slots N.
            seed: Base random seed (defaults to 0, so results are reproducible).
        """
        self.restarts = restarts
        self.sweeps = sweeps
        self.seed = seed

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using the Rust local search.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed (overrides the seed given at construction)
            progress_bar: Not supported, kept for API compatibility

        Returns:
            OptimizationResult with the best layout found
        """
        start_time = time.time()
        layout, power, evaluations = solve_local_search(
            np.ascontiguousarray(D, dtype=np.float32),
            k,
            restarts=self.restarts,
            sweeps=self.sweeps,
            seed=seed if seed is not None else self.seed,
        )
        computation_time = time.time() - start_time

        return OptimizationResult(
            layout=layout,
            objective_value=-power,
            power=power,
            computation_time=computation_time,
            method="Local Search (Rust)",
            iterations=evaluations,
        )
