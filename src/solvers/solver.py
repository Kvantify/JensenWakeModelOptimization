"""Protocol definition for optimization solvers."""

from typing import Protocol

import numpy as np
from numpy.typing import NDArray

from src.results import OptimizationResult


class Solver(Protocol):
    """Protocol for wind farm layout optimization solvers."""

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve the wind farm layout optimization problem.

        Args:
            D: Deficit matrix (N x N) where D[i,j] is deficit at slot j due to turbine at slot i
            k: Number of turbines to place
            seed: Random seed for reproducibility (optional)
            progress_bar: Show progress bar during optimization (optional)

        Returns:
            OptimizationResult containing the solution and metadata
        """
        ...
