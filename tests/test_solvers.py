"""Consistency tests for the classical solvers (Python and Rust)."""

import numpy as np
import pytest

import time

from src.solvers import (
    DeepSearchRustSolver,
    GreedyRustSolver,
    GreedySolver,
    LocalSearchRustSolver,
    OptimalRustSolver,
    OptimalSolver,
    PymooGASolver,
    RandomRustSolverRust,
    RandomSearchSolver,
)
from src.utils import layout_power, objective


def _random_deficits(rng, n):
    D = rng.random((n, n)) * 0.6 * (rng.random((n, n)) < 0.5)
    np.fill_diagonal(D, 0.0)
    return D.astype(np.float32)


@pytest.mark.parametrize("seed", range(5))
def test_exact_and_greedy_solvers_agree(seed):
    rng = np.random.default_rng(seed)
    n = int(rng.integers(6, 13))
    k = int(rng.integers(1, n + 1))
    D = _random_deficits(rng, n)

    rust_opt = OptimalRustSolver().solve(D, k)
    py_opt = OptimalSolver().solve(D, k)
    seq_opt = OptimalRustSolver(use_parallel=False).solve(D, k)
    assert rust_opt.power == pytest.approx(py_opt.power, abs=1e-5)
    assert np.array_equal(rust_opt.layout, seq_opt.layout)
    assert rust_opt.power == pytest.approx(-objective(rust_opt.layout.astype(float), D, k, 0), abs=1e-5)

    greedy_py = GreedySolver().solve(D, k)
    greedy_rust = GreedyRustSolver().solve(D, k)
    assert np.array_equal(greedy_py.layout, greedy_rust.layout)
    assert greedy_py.power == pytest.approx(greedy_rust.power, abs=1e-5)


def test_parallel_optimal_matches_sequential_on_large_search():
    # Large enough (C(20, 6) = 38,760) to exercise the chunked parallel enumeration.
    D = _random_deficits(np.random.default_rng(42), 20)
    par = OptimalRustSolver().solve(D, 6)
    seq = OptimalRustSolver(use_parallel=False).solve(D, 6)
    assert np.array_equal(par.layout, seq.layout)
    assert par.power == seq.power
    assert par.iterations == 38_760


@pytest.mark.parametrize(
    "solver",
    [
        RandomSearchSolver(n_samples=200),
        RandomRustSolverRust(n_samples=200, seed=1),
        LocalSearchRustSolver(restarts=2, sweeps=20),
        PymooGASolver(pop_size=20, n_gen=10),
    ],
)
def test_heuristics_return_feasible_layouts(solver):
    D = _random_deficits(np.random.default_rng(7), 30)
    k = 4
    result = solver.solve(D, k, seed=1)
    assert result.layout.sum() == k
    assert result.power == pytest.approx(layout_power(result.layout, D), abs=1e-5)


def test_ga_beats_random_when_k_much_smaller_than_n():
    # Regression: random binary sampling put ~N/2 turbines in each individual, so the GA
    # practically never sampled a feasible layout when k << N.
    D = _random_deficits(np.random.default_rng(1), 60)
    ga = PymooGASolver(pop_size=30, n_gen=30).solve(D, 5, seed=1)
    assert ga.layout.sum() == 5
    assert ga.power >= RandomSearchSolver(n_samples=30).solve(D, 5, seed=1).power


@pytest.mark.parametrize(
    "call",
    [
        lambda D: OptimalRustSolver().solve(D, 0),
        lambda D: GreedyRustSolver().solve(D, D.shape[0] + 1),
        lambda D: RandomRustSolverRust(n_samples=10).solve(D[:3], 2),
        lambda D: RandomRustSolverRust(n_samples=0).solve(D, 2),
        lambda D: LocalSearchRustSolver().solve(D, 0),
        lambda D: LocalSearchRustSolver().solve(D[:, :5], 2),
        lambda D: DeepSearchRustSolver(time_limit=0).solve(D, 2),
        lambda D: OptimalRustSolver().solve(np.zeros((900, 900), np.float32), 450),
    ],
)
def test_rust_solvers_raise_instead_of_aborting(call):
    D = _random_deficits(np.random.default_rng(0), 6)
    with pytest.raises(ValueError):
        call(D)


def test_rust_solvers_accept_non_contiguous_and_float64_input():
    D = _random_deficits(np.random.default_rng(3), 9)
    expected = OptimalRustSolver().solve(D, 3)
    assert OptimalRustSolver().solve(np.asfortranarray(D), 3).power == expected.power
    assert OptimalRustSolver().solve(D.astype(np.float64), 3).power == expected.power


@pytest.mark.parametrize(
    "solver",
    [
        OptimalSolver(),
        OptimalRustSolver(),
        GreedySolver(),
        GreedyRustSolver(),
        RandomSearchSolver(n_samples=50),
        RandomRustSolverRust(n_samples=50, seed=1),
        LocalSearchRustSolver(),
        DeepSearchRustSolver(time_limit=2),
        PymooGASolver(pop_size=10, n_gen=5),
    ],
)
def test_solvers_ignore_self_deficit_on_diagonal(solver):
    # A turbine never wakes itself; a non-zero diagonal (e.g. user-supplied random D)
    # must not change the reported power, matching the backend's Σ_{i≠j} power model.
    D = _random_deficits(np.random.default_rng(5), 8)
    D_diag = D.copy()
    np.fill_diagonal(D_diag, 0.9)
    result = solver.solve(D_diag, 3, seed=1)
    assert result.power == pytest.approx(layout_power(result.layout, D), abs=1e-5)
    assert -objective(result.layout.astype(float), D_diag, 3, 0) == pytest.approx(result.power, abs=1e-5)


def test_local_search_finds_exhaustive_optimum_on_wake_grids():
    from src.windfarm_configuration import WindFarmConfiguration

    rng = np.random.default_rng(0)
    beats_greedy = 0
    for _ in range(15):
        D = WindFarmConfiguration(
            rows=5,
            cols=5,
            row_spacing=float(rng.choice([50, 100, 200])),
            col_spacing=float(rng.choice([50, 100, 200])),
            wind_direction=float(rng.uniform(0, 360)),
            wind_speed=10,
            rotor_radius=float(rng.uniform(20, 80)),
            wake_decay=float(rng.uniform(0.01, 0.2)),
        ).deficit_matrix.astype(np.float32)
        k = int(rng.integers(5, 15))
        optimum = OptimalRustSolver().solve(D, k).power
        result = LocalSearchRustSolver().solve(D, k)
        assert result.power == pytest.approx(optimum, abs=1e-5)
        beats_greedy += result.power > GreedyRustSolver().solve(D, k).power + 1e-6
    assert beats_greedy > 0


def test_local_search_is_deterministic_and_never_worse_than_greedy():
    D = _random_deficits(np.random.default_rng(9), 120)
    a = LocalSearchRustSolver().solve(D, 40, seed=3)
    b = LocalSearchRustSolver().solve(D, 40, seed=3)
    assert np.array_equal(a.layout, b.layout)
    assert a.layout.sum() == 40
    assert a.power >= GreedyRustSolver().solve(D, 40).power - 1e-9
    assert a.power == pytest.approx(layout_power(a.layout, D), abs=1e-5)


def test_deep_search_reports_progress_and_stops_on_request():
    D = _random_deficits(np.random.default_rng(11), 400)
    calls = []

    def progress(fraction, power, layout):
        calls.append((fraction, power, layout))
        return power is None  # stop as soon as a first layout exists

    start = time.time()
    result = DeepSearchRustSolver(time_limit=30, progress_callback=progress).solve(D, 60)
    assert time.time() - start < 10
    assert calls and calls[-1][1] is not None and calls[-1][2].sum() == 60
    assert result.layout.sum() == 60
    assert result.power >= LocalSearchRustSolver().solve(D, 60).power - 1e-9
    assert result.power == pytest.approx(layout_power(result.layout, D), abs=1e-5)


def test_deep_search_propagates_callback_errors():
    D = _random_deficits(np.random.default_rng(12), 100)

    def progress(fraction, power, layout):
        raise RuntimeError("boom")

    with pytest.raises(RuntimeError, match="boom"):
        DeepSearchRustSolver(time_limit=30, progress_callback=progress).solve(D, 20)
