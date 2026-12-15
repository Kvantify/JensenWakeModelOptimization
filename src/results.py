"""Optimization result data structure."""

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray


@dataclass
class OptimizationResult:
    """Store optimization results."""

    layout: NDArray[np.bool_]
    objective_value: float
    power: float
    computation_time: float
    method: str
    iterations: int = 0
