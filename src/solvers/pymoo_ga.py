"""Genetic algorithm solver (via pymoo) for wind farm layout optimization.

Every individual always holds exactly ``k`` turbines: the initial population is sampled
with exactly ``k`` ones, and a repair operator restores the cardinality after crossover
and mutation. This keeps the whole search inside the feasible region instead of relying
on a penalty constraint, which is crucial when ``k`` is much smaller than ``N``.
"""

import time
import warnings

import numpy as np
from numpy.typing import NDArray
from pymoo.algorithms.soo.nonconvex.ga import GA
from pymoo.core.callback import Callback
from pymoo.core.problem import Problem
from pymoo.core.repair import Repair
from pymoo.core.sampling import Sampling
from pymoo.operators.crossover.pntx import TwoPointCrossover
from pymoo.operators.mutation.bitflip import BitflipMutation
from pymoo.optimize import minimize  # pyright: ignore[reportUnknownVariableType]
from tqdm import tqdm

from src.results import OptimizationResult
from src.solvers.solver import Solver
from src.utils import batch_power, power_from_indices, squared_deficits


class _WindFarmProblem(Problem):
    """Single-objective binary problem: minimize negative farm power."""

    def __init__(self, D2: NDArray[np.float64], k: int) -> None:
        super().__init__(n_var=D2.shape[0], n_obj=1, xl=0, xu=1, vtype=bool)
        self.D2 = D2
        self.k = k

    def _evaluate(
        self, X: NDArray[np.bool_], out: dict[str, object], *args: object, **kwargs: object
    ) -> None:
        out["F"] = -batch_power(np.ascontiguousarray(X, dtype=np.bool_), self.D2)


class _FixedCardinalitySampling(Sampling):
    """Uniformly random layouts with exactly ``k`` turbines."""

    def _do(self, problem: _WindFarmProblem, n_samples: int, **kwargs: object) -> NDArray[np.bool_]:
        X = np.zeros((n_samples, problem.n_var), dtype=bool)
        for row in X:
            row[np.random.choice(problem.n_var, problem.k, replace=False)] = True
        return X


class _FixedCardinalityRepair(Repair):
    """Randomly add or remove turbines so every individual has exactly ``k``."""

    def _do(
        self, problem: _WindFarmProblem, X: NDArray[np.bool_], **kwargs: object
    ) -> NDArray[np.bool_]:
        X = X.astype(bool)
        for row in X:
            diff = int(row.sum()) - problem.k
            if diff > 0:
                row[np.random.choice(np.flatnonzero(row), diff, replace=False)] = False
            elif diff < 0:
                row[np.random.choice(np.flatnonzero(~row), -diff, replace=False)] = True
        return X


class _ProgressCallback(Callback):
    def __init__(self, pbar: tqdm) -> None:
        super().__init__()
        self.pbar = pbar

    def notify(self, algorithm: object) -> None:
        self.pbar.update(1)


class PymooGASolver(Solver):
    """Pymoo-based genetic algorithm solver."""

    def __init__(
        self,
        pop_size: int = 100,
        n_gen: int = 200,
        **kwargs: object,
    ) -> None:
        """Initialize pymoo solver.

        Args:
            pop_size: Population size
            n_gen: Number of generations
            **kwargs: Additional GA parameters forwarded to ``pymoo.algorithms.soo.nonconvex.ga.GA``
        """
        self.pop_size = pop_size
        self.n_gen = n_gen
        self.kwargs = kwargs

    def solve(
        self,
        D: NDArray[np.float32],
        k: int,
        seed: int | None = None,
        progress_bar: bool = False,
    ) -> OptimizationResult:
        """Solve using pymoo genetic algorithm.

        Args:
            D: Deficit matrix (N x N)
            k: Number of turbines to place
            seed: Random seed for reproducibility
            progress_bar: Show progress bar during optimization

        Returns:
            OptimizationResult with the solution
        """
        start_time = time.time()
        N = D.shape[0]
        if k <= 0 or k > N:
            msg = f"k must be in [1, N]; got k={k}, N={N}"
            raise ValueError(msg)

        D2 = squared_deficits(D)
        problem = _WindFarmProblem(D2, k)

        algorithm = GA(
            pop_size=self.pop_size,
            sampling=_FixedCardinalitySampling(),
            crossover=TwoPointCrossover(),
            mutation=BitflipMutation(),
            repair=_FixedCardinalityRepair(),
            eliminate_duplicates=True,
            **self.kwargs,
        )

        pbar = tqdm(total=self.n_gen, disable=not progress_bar, desc="Pymoo GA")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            res = minimize(
                problem,
                algorithm,
                ("n_gen", self.n_gen),
                seed=seed,
                verbose=False,
                callback=_ProgressCallback(pbar),
            )
        pbar.close()

        layout: NDArray[np.bool_] = np.asarray(res.X, dtype=bool).reshape(-1)[:N]
        power = float(power_from_indices(np.flatnonzero(layout), D2))
        computation_time = time.time() - start_time

        return OptimizationResult(
            layout=layout,
            objective_value=-power,
            power=power,
            computation_time=computation_time,
            method="pymoo (GA)",
            iterations=self.n_gen,
        )
