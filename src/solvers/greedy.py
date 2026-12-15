"""Greedy solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray
from tqdm import tqdm

from src.results import OptimizationResult
from src.solvers.solver import Solver
from src.utils import layout_power, squared_deficits


def _turbine_power(deficit_squared_sum: NDArray[np.float64]) -> NDArray[np.float64]:
    return (1.0 - np.sqrt(np.minimum(deficit_squared_sum, 1.0))) ** 3


class GreedySolver(Solver):
    """Greedy heuristic: sequentially place turbines where they add most power."""

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,  # noqa: ARG002
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using greedy heuristic.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed (not used for this deterministic solver)
            progress_bar: Show progress bar during optimization

        Returns:
            OptimizationResult with the greedy solution
        """
        start_time: float = time.time()
        N: int = D.shape[0]
        D2: NDArray[np.float64] = squared_deficits(D)
        diag: NDArray[np.float64] = np.diagonal(D2).copy()
        layout: NDArray[np.bool_] = np.zeros(N, dtype=bool)
        placed: list[int] = []
        # col_sum[j] = Σ_{i placed} d²ᵢⱼ, updated incrementally after each placement
        col_sum: NDArray[np.float64] = np.zeros(N)

        # Create iterator with optional progress bar
        iterations_range = range(k)
        if progress_bar:
            iterations_range = tqdm(
                iterations_range,
                desc="Greedy solver",
                unit="turbine",
            )

        for _ in iterations_range:
            # Total power if a turbine were added at each candidate slot c:
            # own power + updated power of every already placed turbine.
            candidate_power: NDArray[np.float64] = _turbine_power(col_sum + diag)
            if placed:
                candidate_power += _turbine_power(col_sum[placed] + D2[:, placed]).sum(axis=1)
            candidate_power[layout] = -np.inf

            best_slot = int(np.argmax(candidate_power))
            layout[best_slot] = True
            placed.append(best_slot)
            col_sum += D2[best_slot]

        computation_time: float = time.time() - start_time
        power: float = layout_power(layout, D)
        final_obj: float = -power

        return OptimizationResult(
            layout=layout,
            objective_value=final_obj,
            power=power,
            computation_time=computation_time,
            method="Greedy Heuristic",
            iterations=k,
        )
