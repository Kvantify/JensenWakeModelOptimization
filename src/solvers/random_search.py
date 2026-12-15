"""Random Search solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray
from tqdm import tqdm

from src.results import OptimizationResult
from src.solvers.solver import Solver
from src.utils import power_from_indices, squared_deficits


class RandomSearchSolver(Solver):
    """Random search baseline: sample random layouts and pick best."""

    def __init__(self, n_samples: int = 1000) -> None:
        """Initialize the random search solver.

        Args:
            n_samples: Number of random layouts to sample
        """
        self.n_samples: int = n_samples

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using random search.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed for reproducibility
            progress_bar: Show progress bar during optimization

        Returns:
            OptimizationResult with the best random solution found
        """
        start_time: float = time.time()
        N: int = D.shape[0]
        rng: np.random.Generator = np.random.default_rng(seed)

        D2: NDArray[np.float64] = squared_deficits(D)
        best_power: float = -float("inf")
        best_indices: NDArray[np.intp] = np.arange(k)

        # Create iterator with optional progress bar
        samples_range = range(self.n_samples)
        if progress_bar:
            samples_range = tqdm(
                samples_range,
                desc="Random search",
                unit="sample",
            )

        for _ in samples_range:
            indices: NDArray[np.intp] = np.sort(rng.choice(N, k, replace=False))
            power: float = power_from_indices(indices, D2)

            if power > best_power:
                best_power = power
                best_indices = indices

        best_layout: NDArray[np.bool_] = np.zeros(N, dtype=bool)
        best_layout[best_indices] = True
        computation_time: float = time.time() - start_time

        return OptimizationResult(
            layout=best_layout,
            objective_value=-best_power,
            power=best_power,
            computation_time=computation_time,
            method="Random Search",
            iterations=self.n_samples,
        )
