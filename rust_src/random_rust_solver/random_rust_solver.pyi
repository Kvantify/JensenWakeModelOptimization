"""Type stubs for random_rust_solver Rust extension module."""

import numpy as np
from numpy.typing import NDArray

def solve_random(
    d: NDArray[np.float32],
    k: int,
    n_samples: int,
    seed: int | None = None,
) -> tuple[NDArray[np.bool_], float, int]:
    """Solve wind farm layout optimization using random sampling.

    Args:
        d: Deficit matrix (N x N) as float32 array
        k: Number of turbines to place
        n_samples: Number of random layouts to sample
        seed: Optional random seed for reproducibility

    Returns:
        tuple containing:
        - layout: Boolean array indicating turbine positions (N,)
        - power: Total power output
        - evaluations: Number of objective function evaluations (n_samples)
    """
    ...
