"""Utility functions for wind farm optimization."""

import numpy as np
from numba import njit  # pyright: ignore[reportUnknownVariableType]
from numpy.typing import NDArray


@njit(cache=True, fastmath=True)  # pyright: ignore[reportUntypedFunctionDecorator]
def _objective_core(
    Y: NDArray[np.float64],
    D: NDArray[np.float32],
    k: int,
    penalty: float,
) -> float:
    """Core objective function computation (JIT-compiled).

    This is the performance-critical inner loop, compiled with Numba for speed.

    Args:
        Y: Binary/continuous array indicating turbine placement
        D: Deficit matrix where D[i,j] is deficit at slot j due to turbine at slot i
        k: Number of turbines to place
        penalty: Penalty coefficient for constraint violation

    Returns:
        Negative power plus constraint penalty (for minimization)
    """
    N: int = D.shape[0]

    # Calculate power at each slot
    power: float = 0.0
    for j in range(N):
        # Sum of squared deficits from all other turbines (a turbine never wakes itself)
        deficit_squared_sum: float = 0.0
        for i in range(N):
            if i != j:
                deficit_squared_sum += D[i, j] * D[i, j] * Y[i]

        # Ensure deficit term does not exceed 1 to avoid math domain errors
        deficit_squared_sum = min(deficit_squared_sum, 1.0)

        wake_effect: float = np.sqrt(deficit_squared_sum)

        # Power at slot j if turbine is present
        power += Y[j] * (1.0 - wake_effect) ** 3

    # Constraint: exactly k turbines
    turbine_sum: float = 0.0
    for i in range(N):
        turbine_sum += Y[i]
    constraint_violation: float = (turbine_sum - k) ** 2

    return -power + penalty * constraint_violation


def objective(
    Y: NDArray[np.float64],
    D: NDArray[np.float32],
    k: int,
    penalty: float = 1e6,
) -> float:
    """Objective function for wind farm layout optimization.

    Minimizes negative power with constraint penalty.
    Based on equation from the paper:
    P = κ₂ Σⱼ yⱼ(1 - √(Σᵢ d²ᵢⱼ yᵢ))³

    Args:
        Y: Binary/continuous array indicating turbine placement
        D: Deficit matrix where D[i,j] is deficit at slot j due to turbine at slot i
        k: Number of turbines to place
        penalty: Penalty coefficient for constraint violation

    Returns:
        Negative power plus constraint penalty (for minimization)
    """
    # Clip Y to be within [0, 1] to handle potential floating point inaccuracies from solvers
    Y_clipped: NDArray[np.float64] = np.clip(Y, 0.0, 1.0)

    # Call JIT-compiled core function
    return _objective_core(Y_clipped, D, k, penalty)


def squared_deficits(D: NDArray[np.floating]) -> NDArray[np.float64]:
    """Return the element-wise squared deficit matrix as a contiguous float64 array.

    The diagonal is zeroed: a turbine never sits in its own wake, so d_jj must not
    contribute to Σᵢ d²ᵢⱼ yᵢ even if the caller supplies a non-zero diagonal.
    """
    D64: NDArray[np.float64] = np.ascontiguousarray(D, dtype=np.float64)
    D2 = D64 * D64
    np.fill_diagonal(D2, 0.0)
    return D2


@njit(cache=True, fastmath=True)  # pyright: ignore[reportUntypedFunctionDecorator]
def power_from_indices(idx: NDArray[np.intp], D2: NDArray[np.float64]) -> float:
    """Total farm power (in units of κ₂u³) for turbines placed at ``idx``.

    Only placed turbines contribute, so this costs O(k²) instead of O(N²).

    Args:
        idx: Indices of the slots that hold a turbine
        D2: Element-wise squared deficit matrix (see :func:`squared_deficits`)

    Returns:
        Total power Σⱼ (1 - √min(Σᵢ d²ᵢⱼ, 1))³ over placed turbines j
    """
    power = 0.0
    for a in range(idx.shape[0]):
        j = idx[a]
        deficit_squared_sum = 0.0
        for b in range(idx.shape[0]):
            deficit_squared_sum += D2[idx[b], j]
        deficit_squared_sum = min(deficit_squared_sum, 1.0)
        power += (1.0 - np.sqrt(deficit_squared_sum)) ** 3
    return power


@njit(cache=True, fastmath=True)  # pyright: ignore[reportUntypedFunctionDecorator]
def batch_power(X: NDArray[np.bool_], D2: NDArray[np.float64]) -> NDArray[np.float64]:
    """Evaluate :func:`power_from_indices` for every row of a boolean layout matrix."""
    n_rows, n_slots = X.shape
    out = np.empty(n_rows)
    idx = np.empty(n_slots, dtype=np.intp)
    for r in range(n_rows):
        count = 0
        for s in range(n_slots):
            if X[r, s]:
                idx[count] = s
                count += 1
        out[r] = power_from_indices(idx[:count], D2)
    return out


def layout_power(layout: NDArray[np.bool_], D: NDArray[np.floating]) -> float:
    """Total farm power (in units of κ₂u³) for a boolean layout."""
    idx: NDArray[np.intp] = np.flatnonzero(layout)
    return float(power_from_indices(idx, squared_deficits(D)))
