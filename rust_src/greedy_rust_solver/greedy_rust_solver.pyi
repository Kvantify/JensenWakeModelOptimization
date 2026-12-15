"""Type stubs for greedy_rust_solver Rust extension module."""

import numpy as np
from numpy.typing import NDArray

def solve_greedy(
    d: NDArray[np.float32],
    k: int,
) -> tuple[NDArray[np.bool_], float, int]:
    """
    Solve wind farm layout optimization using greedy heuristic.

    Sequentially places turbines at positions that maximize power gain
    at each step.

    Args:
        d: Deficit matrix (N x N) as float32 array
        k: Number of turbines to place

    Returns:
        tuple containing:
        - layout: Boolean array indicating turbine positions (N,)
        - power: Total power output
        - evaluations: Number of objective function evaluations

    Example:
        >>> import numpy as np
        >>> from greedy_rust_solver import solve_greedy
        >>> D = np.random.rand(10, 10).astype(np.float32)
        >>> layout, power, evals = solve_greedy(D, k=5)
        >>> print(f"Power: {power:.4f}, Evaluations: {evals}")
    """
    ...
