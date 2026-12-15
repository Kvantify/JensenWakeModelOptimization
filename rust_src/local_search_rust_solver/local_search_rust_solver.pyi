"""Type stubs for local_search_rust_solver Rust extension module."""

from collections.abc import Callable

import numpy as np
from numpy.typing import NDArray

def solve_local_search(
    d: NDArray[np.float32],
    k: int,
    restarts: int = 8,
    sweeps: int = 200,
    seed: int | None = None,
) -> tuple[NDArray[np.bool_], float, int]:
    """Solve wind farm layout optimization with greedy + annealing + 1-swap local search.

    Args:
        d: Deficit matrix (N x N) as float32 array
        k: Number of turbines to place
        restarts: Independent annealing runs, executed in parallel; the best is returned
        sweeps: Annealing moves per restart, in units of N
        seed: Base random seed (defaults to 0)

    Returns:
        tuple containing:
        - layout: Boolean array indicating turbine positions (N,)
        - power: Total power output
        - evaluations: Number of candidate layouts scored
    """
    ...

def solve_deep_search(
    d: NDArray[np.float32],
    k: int,
    time_limit: float = 30.0,
    seed: int | None = None,
    progress: Callable[[float, float | None, NDArray[np.bool_] | None], bool | None]
    | None = None,
) -> tuple[NDArray[np.bool_], float, int]:
    """Time-limited deep search: local search result refined by parallel annealing rounds.

    Stops at ``time_limit`` seconds, or earlier once several rounds bring no improvement.

    Args:
        d: Deficit matrix (N x N) as float32 array
        k: Number of turbines to place
        time_limit: Maximum search time in seconds
        seed: Base random seed (defaults to 0)
        progress: Called about every 100 ms as ``progress(fraction, best_power, best_layout)``;
            the last two are None until a first layout exists. Returning False cancels.

    Returns:
        tuple containing:
        - layout: Boolean array indicating turbine positions (N,)
        - power: Total power output
        - evaluations: Number of candidate layouts scored
    """
    ...
