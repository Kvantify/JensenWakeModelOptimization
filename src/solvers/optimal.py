"""Optimal (brute-force) solver for wind farm layout optimization."""

import math
import time
from itertools import combinations

import numpy as np
from numpy.typing import NDArray
from tqdm import tqdm

from src.results import OptimizationResult
from src.solvers.solver import Solver
from src.utils import power_from_indices, squared_deficits


class OptimalSolver(Solver):
    """Solve the binary optimization problem exactly using brute-force enumeration.

    Only feasible for small N due to combinatorial explosion.
    """

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,  # noqa: ARG002
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using brute-force enumeration of all possible layouts.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed (not used for this deterministic solver)
            progress_bar: Show progress bar during optimization

        Returns:
            OptimizationResult with the optimal solution
        """
        start_time: float = time.time()
        N: int = D.shape[0]

        D2: NDArray[np.float64] = squared_deficits(D)

        best_power: float = -float("inf")
        best_indices: tuple[int, ...] = ()
        iterations: int = 0

        # Create iterator with optional progress bar
        combos = combinations(range(N), k)
        if progress_bar:
            total_combos: int = math.comb(N, k)
            combos = tqdm(
                combos,
                total=total_combos,
                desc="Optimal solver",
                unit="layout",
            )

        for indices in combos:
            iterations += 1
            power: float = power_from_indices(np.array(indices, dtype=np.intp), D2)

            if power > best_power:
                best_power = power
                best_indices = indices

        best_layout: NDArray[np.bool_] = np.zeros(N, dtype=bool)
        best_layout[list(best_indices)] = True
        computation_time: float = time.time() - start_time

        return OptimizationResult(
            layout=best_layout,
            objective_value=-best_power,
            power=best_power,
            computation_time=computation_time,
            method="Brute Force (Optimal)",
            iterations=iterations,
        )
