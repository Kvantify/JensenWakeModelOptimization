"""Rust-accelerated random search solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray

from random_rust_solver import solve_random
from src.results import OptimizationResult
from src.solvers.solver import Solver


class RandomRustSolver(Solver):
    """Random search implemented in Rust for speed."""

    def __init__(self, n_samples: int = 1000, seed: int | None = None) -> None:
        self.n_samples = n_samples
        self.seed = seed

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        start_time: float = time.time()

        # prefer per-call seed if provided
        use_seed = seed if seed is not None else self.seed

        layout, power, evaluations = solve_random(
            np.ascontiguousarray(D, dtype=np.float32), k, self.n_samples, use_seed
        )

        computation_time: float = time.time() - start_time

        return OptimizationResult(
            layout=layout,
            objective_value=-power,
            power=power,
            computation_time=computation_time,
            method="Random Search (Rust)",
            iterations=evaluations,
        )
