"""Type stubs for optimal_rust_solver module."""

import numpy as np
from numpy.typing import NDArray

def solve_optimal(
    d: NDArray[np.float32],
    k: int,
) -> tuple[NDArray[np.bool_], float, int]:
    """Solve using parallel brute-force enumeration.

    Evaluates all possible turbine placements using parallel computation
    to find the layout that maximizes power output.

    Args:
        d: Deficit matrix where D[i,j] is deficit at slot j due to turbine at slot i (shape: N x N)
        k: Number of turbines to place

    Returns:
        Tuple of (layout, power, iterations) where:
        - layout: Boolean array indicating optimal turbine positions (shape: N)
        - power: Maximum power output achieved
        - iterations: Number of layouts evaluated (i.e., C(N, k))
    """

def solve_optimal_sequential(
    d: NDArray[np.float32],
    k: int,
) -> tuple[NDArray[np.bool_], float, int]:
    """Solve using sequential brute-force enumeration.

    Evaluates all possible turbine placements sequentially (single-threaded)
    to find the layout that maximizes power output. Use for small problems
    where parallelization overhead is not beneficial.

    Args:
        d: Deficit matrix where D[i,j] is deficit at slot j due to turbine at slot i (shape: N x N)
        k: Number of turbines to place

    Returns:
        Tuple of (layout, power, iterations) where:
        - layout: Boolean array indicating optimal turbine positions (shape: N)
        - power: Maximum power output achieved
        - iterations: Number of layouts evaluated (i.e., C(N, k))
    """

def solve_worst(
    d: NDArray[np.float32],
    k: int,
) -> tuple[NDArray[np.bool_], float, int]:
    """Find worst solution using parallel brute-force enumeration.

    Evaluates all possible turbine placements using parallel computation
    to find the layout that minimizes power output.

    Args:
        d: Deficit matrix where D[i,j] is deficit at slot j due to turbine at slot i (shape: N x N)
        k: Number of turbines to place

    Returns:
        Tuple of (layout, power, iterations) where:
        - layout: Boolean array indicating worst turbine positions (shape: N)
        - power: Minimum power output achieved
        - iterations: Number of layouts evaluated (i.e., C(N, k))
    """

def solve_worst_sequential(
    d: NDArray[np.float32],
    k: int,
) -> tuple[NDArray[np.bool_], float, int]:
    """Find worst solution using sequential brute-force enumeration.

    Evaluates all possible turbine placements sequentially (single-threaded)
    to find the layout that minimizes power output. Use for small problems
    where parallelization overhead is not beneficial.

    Args:
        d: Deficit matrix where D[i,j] is deficit at slot j due to turbine at slot i (shape: N x N)
        k: Number of turbines to place

    Returns:
        Tuple of (layout, power, iterations) where:
        - layout: Boolean array indicating worst turbine positions (shape: N)
        - power: Minimum power output achieved
        - iterations: Number of layouts evaluated (i.e., C(N, k))
    """
