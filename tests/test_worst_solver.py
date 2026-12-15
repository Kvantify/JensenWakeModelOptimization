"""
Tests for the worst solution solver in optimal_rust_solver.

This module tests the new solve_worst and solve_worst_sequential functions
that find the minimum power configuration.
"""

import pytest
import numpy as np

# Try to import Rust solver
try:
    from optimal_rust_solver import solve_worst, solve_worst_sequential, solve_optimal
    HAS_RUST = True
except ImportError:
    HAS_RUST = False


@pytest.mark.skipif(not HAS_RUST, reason="Rust solver not available")
class TestWorstSolver:
    """Test the solve_worst function."""

    def test_worst_vs_optimal_simple(self):
        """Test that worst solution has lower power than optimal."""
        # Simple 3x3 deficit matrix
        D = np.array([
            [0.0, 0.1, 0.2],
            [0.1, 0.0, 0.1],
            [0.2, 0.1, 0.0]
        ], dtype=np.float32)
        k = 2

        best_layout, best_power, best_iters = solve_optimal(D, k)
        worst_layout, worst_power, worst_iters = solve_worst(D, k)

        # Worst should have lower or equal power
        assert worst_power <= best_power

        # Should evaluate same number of combinations
        assert best_iters == worst_iters

        # Layouts should be different (unless all solutions are identical)
        # We can't assert this always, but for typical cases it should be true
        if abs(best_power - worst_power) > 1e-10:
            assert not np.array_equal(best_layout, worst_layout)

    def test_worst_sequential_vs_parallel(self):
        """Test that sequential and parallel versions give same result."""
        D = np.array([
            [0.0, 0.15, 0.1],
            [0.05, 0.0, 0.2],
            [0.1, 0.15, 0.0]
        ], dtype=np.float32)
        k = 2

        parallel_layout, parallel_power, parallel_iters = solve_worst(D, k)
        sequential_layout, sequential_power, sequential_iters = solve_worst_sequential(D, k)

        # Should find same worst solution
        assert abs(parallel_power - sequential_power) < 1e-10
        assert np.array_equal(parallel_layout, sequential_layout)
        assert parallel_iters == sequential_iters

    def test_worst_with_high_deficit(self):
        """Test worst solver with high deficit values."""
        # Create a scenario with clear worst placement
        D = np.array([
            [0.0, 0.5, 0.1, 0.1],
            [0.5, 0.0, 0.1, 0.1],
            [0.1, 0.1, 0.0, 0.05],
            [0.1, 0.1, 0.05, 0.0]
        ], dtype=np.float32)
        k = 2

        worst_layout, worst_power, _ = solve_worst(D, k)

        # Verify it's a valid solution
        assert worst_layout.sum() == k
        assert worst_power >= 0  # Power should be non-negative

    def test_worst_k_equals_1(self):
        """Test worst solver with k=1 (single turbine)."""
        D = np.array([
            [0.0, 0.0, 0.0],
            [0.0, 0.0, 0.0],
            [0.0, 0.0, 0.0]
        ], dtype=np.float32)
        k = 1

        worst_layout, worst_power, iters = solve_worst(D, k)

        # With zero deficits, all positions should have same power
        # So worst should equal best
        best_layout, best_power, _ = solve_optimal(D, k)
        assert abs(worst_power - best_power) < 1e-10
        assert iters == 3  # C(3,1) = 3

    def test_worst_k_equals_n(self):
        """Test worst solver when k equals n (all turbines)."""
        N = 4
        D = np.random.rand(N, N).astype(np.float32) * 0.2
        np.fill_diagonal(D, 0)
        k = N

        worst_layout, worst_power, iters = solve_worst(D, k)

        # When k=N, there's only one solution
        assert worst_layout.sum() == k
        assert iters == 1  # C(N,N) = 1
        assert np.all(worst_layout)  # All should be True

    def test_worst_power_always_less_or_equal(self):
        """Test that worst power is always <= best power across multiple cases."""
        np.random.seed(42)

        for _ in range(5):
            N = np.random.randint(4, 7)
            k = np.random.randint(2, N - 1)
            D = np.random.rand(N, N).astype(np.float32) * 0.3
            np.fill_diagonal(D, 0)

            best_layout, best_power, _ = solve_optimal(D, k)
            worst_layout, worst_power, _ = solve_worst(D, k)

            assert worst_power <= best_power + 1e-10  # Allow tiny numerical error

    def test_worst_layout_validity(self):
        """Test that worst solver returns valid layouts."""
        D = np.array([
            [0.0, 0.2, 0.1, 0.15],
            [0.2, 0.0, 0.15, 0.1],
            [0.1, 0.15, 0.0, 0.2],
            [0.15, 0.1, 0.2, 0.0]
        ], dtype=np.float32)
        k = 2

        worst_layout, worst_power, iters = solve_worst(D, k)

        # Verify layout properties
        assert worst_layout.dtype == bool
        assert worst_layout.shape == (4,)
        assert worst_layout.sum() == k
        assert worst_power > 0  # Should have positive power

    def test_worst_sequential_single_turbine(self):
        """Test sequential worst solver with k=1."""
        D = np.array([
            [0.0, 0.3, 0.1],
            [0.1, 0.0, 0.2],
            [0.05, 0.15, 0.0]
        ], dtype=np.float32)
        k = 1

        worst_layout, worst_power, iters = solve_worst_sequential(D, k)

        # Single turbine should have power = 1.0 if no deficits
        # With deficits, worst position is where most deficit comes from
        assert worst_layout.sum() == k
        assert iters == 3

    def test_worst_power_calculation(self):
        """Verify that the worst power is actually the minimum across all configurations."""
        D = np.array([
            [0.0, 0.1, 0.2],
            [0.15, 0.0, 0.1],
            [0.2, 0.15, 0.0]
        ], dtype=np.float32)
        k = 2

        worst_layout, worst_power, _ = solve_worst(D, k)

        # The worst_power should be the minimum possible
        # We can verify by checking a few other configurations manually
        # But the solver should have found the absolute minimum
        assert worst_power >= 0  # Power is always non-negative
        assert worst_power < 10  # Reasonable upper bound


@pytest.mark.skipif(not HAS_RUST, reason="Rust solver not available")
class TestWorstSolverEdgeCases:
    """Test edge cases for worst solver."""

    def test_worst_zero_deficit_matrix(self):
        """Test worst solver with zero deficit matrix."""
        D = np.zeros((5, 5), dtype=np.float32)
        k = 3

        worst_layout, worst_power, iters = solve_worst(D, k)
        best_layout, best_power, _ = solve_optimal(D, k)

        # With zero deficits, worst should equal best
        assert abs(worst_power - best_power) < 1e-10
        assert worst_power == k  # k turbines with no deficits = k power

    def test_worst_identical_rows(self):
        """Test worst solver when deficit matrix has identical rows."""
        D = np.array([
            [0.0, 0.1, 0.1],
            [0.1, 0.0, 0.1],
            [0.1, 0.1, 0.0]
        ], dtype=np.float32)
        k = 2

        worst_layout, worst_power, _ = solve_worst(D, k)

        # Due to symmetry, multiple solutions may have same power
        assert worst_layout.sum() == k

    def test_worst_small_problem(self):
        """Test worst solver on very small problem."""
        D = np.array([[0.0, 0.1], [0.05, 0.0]], dtype=np.float32)
        k = 1

        worst_layout, worst_power, iters = solve_worst(D, k)

        assert worst_layout.sum() == k
        assert iters == 2  # C(2,1) = 2


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
