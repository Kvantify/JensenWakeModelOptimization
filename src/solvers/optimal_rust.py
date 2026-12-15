"""Rust-based optimal solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray
from optimal_rust_solver import solve_optimal, solve_optimal_sequential

from src.results import OptimizationResult
from src.solvers.solver import Solver

class OptimalRustSolver(Solver):
    """Optimal solver using high-performance Rust backend.

    This solver uses brute-force enumeration to find the exact optimal
    turbine layout by evaluating all possible placements. The Rust
    implementation uses parallel computation for maximum performance.

    Example:
        >>> solver = OptimalRustSolver()
        >>> result = solver.solve(D, k=10)
        >>> print(f"Optimal power: {result.power:.4f}")
    """

    def __init__(self, use_parallel: bool = True):
        """Initialize the solver.

        Args:
            use_parallel: If True, use parallel Rust implementation.
                         If False, use sequential implementation.

        """
        self.use_parallel = use_parallel

        if use_parallel:
            self._solve_fn = solve_optimal
        else:
            self._solve_fn = solve_optimal_sequential

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,  # Not used, kept for API compatibility
        progress_bar: bool = False,  # Not used, kept for API compatibility
    ) -> OptimizationResult:
        """Solve using Rust brute-force enumeration.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed (not used for this deterministic solver, kept for compatibility)
            progress_bar: Show progress bar (not used, kept for compatibility)

        Returns:
            OptimizationResult with the optimal solution
        """
        start_time = time.time()

        # Call Rust solver
        # Returns: (layout, power, iterations)
        layout, power, iterations = self._solve_fn(np.ascontiguousarray(D, dtype=np.float32), k)

        computation_time = time.time() - start_time

        method = "Rust Brute Force parallel (Optimal)"
        if not self.use_parallel:
            method = "Rust Brute Force Sequential (Optimal)"

        return OptimizationResult(
            layout=layout,
            objective_value=-power,  # Negative power for minimization convention
            power=power,
            computation_time=computation_time,
            method=method,
            iterations=iterations,
        )
