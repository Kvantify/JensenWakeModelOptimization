"""Display and printing utilities for optimization results."""

import math

import numpy as np
from numpy.typing import NDArray
from rich import box
from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from src.results import OptimizationResult


def print_results(
    results: OptimizationResult | list[OptimizationResult],
    D: NDArray[np.float32],
    k: int,
) -> None:
    """Print optimization results in a nicely formatted table.

    Results are sorted by power (highest first), then by computation time
    (fastest first) for methods that achieve equivalent solutions.

    Args:
        results: Single result or list of results to display
        D: Deficit matrix used in optimization
        k: Number of turbines placed
    """
    if not isinstance(results, list):
        results = [results]

    console: Console = Console()

    # Problem info
    N: int = D.shape[0]
    console.print(
        Panel(
            f"[bold cyan]Wind Farm Layout Optimization[/bold cyan]\n\n"
            f"Number of slots (N): {N}\n"
            f"Number of turbines (k): {k}\n"
            f"Search space size: C({N},{k}) = {math.comb(N, k):,}",
            box=box.ROUNDED,
        ),
    )

    # Results table
    table: Table = Table(title="Optimization Results", box=box.ROUNDED)
    table.add_column("Method", style="cyan", no_wrap=True)
    table.add_column("Power", justify="right", style="green")
    table.add_column("Time (s)", justify="right", style="yellow")
    table.add_column("Iterations", justify="right", style="blue")
    table.add_column("Turbine Positions", style="magenta")

    # Group results by turbine positions (to identify equivalent solutions)
    layout_groups: dict[tuple[int, ...], list[OptimizationResult]] = {}
    for result in results:
        positions: tuple[int, ...] = tuple(int(p) for p in np.where(result.layout)[0])
        if positions not in layout_groups:
            layout_groups[positions] = []
        layout_groups[positions].append(result)

    # Sort each group by computation time
    for layout_key in layout_groups.keys():
        layout_groups[layout_key].sort(key=lambda x: x.computation_time)

    # Sort groups by power (descending), then by fastest time in group
    sorted_groups: list[tuple[tuple[int, ...], list[OptimizationResult]]] = sorted(
        layout_groups.items(),
        key=lambda x: (-x[1][0].power, x[1][0].computation_time),
    )

    # Flatten results
    results_sorted: list[OptimizationResult] = [
        result for _, group in sorted_groups for result in group
    ]

    for result in results_sorted:
        positions_array: NDArray[np.intp] = np.where(result.layout)[0]
        pos_str: str = str([int(p) for p in positions_array])

        table.add_row(
            result.method,
            f"{result.power:.6f}",
            f"{result.computation_time:.4f}",
            f"{result.iterations:,}",
            pos_str,
        )

    console.print(table)

    # Best result highlight
    best_result: OptimizationResult = results_sorted[0]
    best_positions: list[int] = [int(p) for p in np.where(best_result.layout)[0]]
    console.print(
        Panel(
            f"[bold green]Best Method: {best_result.method}[/bold green]\n"
            f"Power: {best_result.power:.6f}\n"
            f"Layout: {best_positions}",
            title="Winner",
            box=box.DOUBLE,
        ),
    )
