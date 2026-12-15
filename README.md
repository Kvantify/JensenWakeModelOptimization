# Wind Farm Layout Optimization

Interactive wind farm layout optimization using the Jensen wake model, combining a React/Canvas wake visualizer with parallel Rust and Python solvers.

![Optimized 8x8 wind farm layout with 26 turbines showing wake cones and per-turbine efficiency](docs/images/layout-optimization.png)

*8×8 grid with 26 turbines optimized under NW wind using Rust local search — showing Jensen wake cones, per-turbine efficiency, and farm power output.*

![Wind direction compass, speed, rotor radius, and wake decay controls with a wake-free 6x6 layout](docs/images/wind-wake-controls.png)

*Interactive wind compass, speed, rotor radius, and wake decay (α) controls with a wake-free 6×6 layout.*

## Quick Start

The installer checks for Python 3.12, Rust and Node.js and installs whatever is missing.

**macOS / Linux** (in a terminal, inside the project folder):

```bash
make install   # or: bash install.sh
make start     # opens http://localhost:8080
make stop
```

**Windows:** double-click `install.bat`, then `start.bat` (and `stop.bat` to stop).

Something broken? Run `make clean` (Windows: delete `.venv`) and install again.

## Solvers

Place *k* turbines on an *m × n* grid to maximize farm power:

| Solver | API key | Notes |
|--------|---------|-------|
| **Local search** *(recommended)* | `local_search` | Greedy start + parallel simulated annealing + 1-swap hill climb in Rust; milliseconds on any grid size |
| **Deep search** | `deep_search` | Multi-round parallel annealing on all cores (≤ 30 s) with live progress and early stop |
| **Exhaustive** | `rust` | Exact parallel Rust search (small grids only) |
| **Greedy** | `greedy_rust` | Fastest baseline heuristic in Rust |
| **Genetic algorithm** | `pymoo_ga` | Evolutionary search via `pymoo` |
| **Random** | `random_rust` | Best of 2,000 random layouts in Rust |

## Project Structure

- [`src/`](src/) — Jensen wake deficit model (`windfarm_configuration.py`) and Python solver wrappers (`solvers/`)
- [`rust_src/`](rust_src/) — PyO3 Rust extensions (`optimal`, `local_search`, `greedy`, `random`)
- [`backend/`](backend/README.md) — Flask REST API (`POST /optimize`, `POST /jobs`)
- [`frontend/`](frontend/README.md) — React + TypeScript wake visualization UI
