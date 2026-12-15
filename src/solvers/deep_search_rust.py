"""Rust-accelerated, time-limited deep search solver for wind farm layout optimization."""

import time
from collections.abc import Callable

import numpy as np
from local_search_rust_solver import solve_deep_search
from numpy.typing import NDArray
from tqdm import tqdm

from src.results import OptimizationResult
from src.solvers.solver import Solver

ProgressCallback = Callable[[float, float | None, NDArray[np.bool_] | None], bool | None]


class DeepSearchRustSolver(Solver):
    """Local search result refined by rounds of parallel simulated annealing, up to a time limit.

    Each round restarts annealing on all cores from the best layout so far, with schedules that
    double every round. The search stops at the time limit, or earlier once several rounds in a
    row bring no improvement. The result is never worse than :class:`LocalSearchRustSolver`.
    Because the stopping point depends on wall-clock time, results may vary between runs.
    """

    def __init__(
        self,
        time_limit: float = 30.0,
        seed: int | None = None,
        progress_callback: ProgressCallback | None = None,
    ) -> None:
        """Initialize the solver.

        Args:
            time_limit: Maximum search time in seconds.
            seed: Base random seed (defaults to 0).
            progress_callback: Called about every 100 ms as
                ``callback(fraction, best_power, best_layout)``; ``best_power`` and
                ``best_layout`` are None until the first layout is found. Returning False
                cancels the search, which then returns the best layout found so far.
        """
        self.time_limit = time_limit
        self.seed = seed
        self.progress_callback = progress_callback

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using the Rust deep search.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed (overrides the seed given at construction)
            progress_bar: Show a progress bar of the elapsed time budget

        Returns:
            OptimizationResult with the best layout found
        """
        callback = self.progress_callback
        pbar = None
        if progress_bar:
            pbar = tqdm(total=100, desc="Deep search", unit="%")

            def callback(
                fraction: float, power: float | None, layout: NDArray[np.bool_] | None
            ) -> bool | None:
                pbar.update(round(fraction * 100) - pbar.n)
                if self.progress_callback is not None:
                    return self.progress_callback(fraction, power, layout)
                return None

        start_time = time.time()
        try:
            layout, power, evaluations = solve_deep_search(
                np.ascontiguousarray(D, dtype=np.float32),
                k,
                time_limit=self.time_limit,
                seed=seed if seed is not None else self.seed,
                progress=callback,
            )
        finally:
            if pbar is not None:
                pbar.close()
        computation_time = time.time() - start_time

        return OptimizationResult(
            layout=layout,
            objective_value=-power,
            power=power,
            computation_time=computation_time,
            method="Deep Search (Rust)",
            iterations=evaluations,
        )
