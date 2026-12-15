"""Simulated Annealing solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import dual_annealing  # type: ignore[reportUnknownVariableType]
from tqdm import tqdm

from src.results import OptimizationResult
from src.utils import objective
from src.solvers.solver import Solver

class SimulatedAnnealingSolver(Solver):
    """Simulated Annealing via SciPy's dual_annealing."""

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using Simulated Annealing.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed for reproducibility
            progress_bar: Show progress bar during optimization

        Returns:
            OptimizationResult with the solution
        """
        start_time: float = time.time()
        N: int = D.shape[0]
        bounds: list[tuple[int, int]] = [(0, 1)] * N

        def wrapped_objective(Y: NDArray[np.float64]) -> float:
            return objective(Y, D, k)

        # Setup progress bar callback if requested
        pbar = None
        if progress_bar:
            pbar = tqdm(total=1000, desc="Simulated Annealing", unit="iter")

        def callback(
            x: NDArray[np.float64],
            f: float,
            context: int,  # noqa: ARG001
        ) -> bool:
            if pbar is not None:
                pbar.update(1)
            return False

        result = dual_annealing(  # pyright: ignore[reportUnknownVariableType]
            func=wrapped_objective,
            bounds=bounds,
            maxiter=1000,
            seed=seed,  # pyright: ignore[reportCallIssue]
            callback=callback,
        )

        if pbar is not None:
            pbar.close()

        # Round continuous solution to exactly k turbines
        Y_continuous = result.x  # pyright: ignore[reportUnknownVariableType]
        indices = np.argsort(Y_continuous)[::-1][:k]  # pyright: ignore[reportUnknownArgumentType]
        Y_opt: NDArray[np.bool_] = np.zeros(N, dtype=bool)
        Y_opt[indices] = True

        computation_time: float = time.time() - start_time
        final_obj: float = objective(Y_opt.astype(np.float64), D, k, penalty=0)

        return OptimizationResult(
            layout=Y_opt,
            objective_value=final_obj,
            power=-final_obj,
            computation_time=computation_time,
            method="Simulated Annealing",
            iterations=result.nit,  # pyright: ignore[reportUnknownArgumentType]
        )
