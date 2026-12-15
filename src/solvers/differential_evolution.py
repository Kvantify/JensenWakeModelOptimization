"""Differential Evolution solver for wind farm layout optimization."""

import time

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import (
    differential_evolution,  # type: ignore[reportUnknownVariableType]
)
from tqdm import tqdm

from src.results import OptimizationResult
from src.utils import objective
from src.solvers.solver import Solver

class DifferentialEvolutionSolver(Solver):
    """Differential Evolution (genetic algorithm variant) via SciPy."""

    def __init__(
        self,
        maxiter: int = 1000,
        popsize: int = 10,
        workers: int = 1,
    ) -> None:
        """Initialize the Differential Evolution solver.

        Args:
            maxiter: Maximum number of generations
            popsize: Population size multiplier (actual size is popsize * N)
            workers: Number of parallel workers (1 for serial, >1 for parallel)
                    Note: workers=-1 (all cores) is not recommended due to pickling overhead
        """
        self.maxiter: int = maxiter
        self.popsize: int = popsize
        self.workers: int = workers

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using Differential Evolution.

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
            pbar = tqdm(total=self.maxiter, desc="Differential Evolution", unit="iter")

        def callback(
            xk: NDArray[np.float64],
            convergence: float | None = None,  # noqa: ARG001
        ) -> bool:
            if pbar is not None:
                pbar.update(1)
            return False

        result = differential_evolution(  # pyright: ignore[reportUnknownVariableType]
            func=wrapped_objective,
            bounds=bounds,
            strategy="best1bin",
            maxiter=self.maxiter,
            popsize=self.popsize,
            tol=1e-4,  # Relaxed tolerance for faster convergence
            mutation=(0.5, 1),
            recombination=0.7,
            seed=seed,  # pyright: ignore[reportCallIssue]
            polish=False,  # Disable polishing for speed
            disp=False,
            callback=callback,
            workers=1,  # Keep workers=1 to avoid pickling issues
            updating="immediate",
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
            method="Differential Evolution",
            iterations=result.nit,  # pyright: ignore[reportUnknownArgumentType]
        )
