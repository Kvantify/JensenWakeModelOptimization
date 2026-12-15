"""Rust-accelerated greedy solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray

from greedy_rust_solver import solve_greedy
from src.results import OptimizationResult
from src.solvers.solver import Solver


class GreedyRustSolver(Solver):
    """Greedy heuristic implemented in Rust for maximum performance."""

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using Rust-accelerated greedy heuristic.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed (not used for this deterministic solver)
            progress_bar: Show progress bar (not implemented in Rust version)

        Returns:
            OptimizationResult with the greedy solution
        """
        start_time: float = time.time()

        # Call Rust implementation
        layout, power, evaluations = solve_greedy(np.ascontiguousarray(D, dtype=np.float32), k)

        computation_time: float = time.time() - start_time

        return OptimizationResult(
            layout=layout,
            objective_value=-power,  # Convert power to objective (negative)
            power=power,
            computation_time=computation_time,
            method="Greedy Heuristic (Rust)",
            iterations=evaluations,
        )
