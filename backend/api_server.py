"""Local API server for wind farm optimization.

This server provides a REST API endpoint that the frontend can call to run
optimization algorithms on turbine placement configurations.

To run:
    python backend/api_server.py

The server will start on http://localhost:5001
"""

import json
import math
import sys
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# Add project root to Python path so we can import from src/
project_root = Path(__file__).parent.parent
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

import numpy as np
from flask import Flask, Response, jsonify, request
from flask_cors import CORS
from numpy.typing import NDArray

from src.results import OptimizationResult
from src.solvers import (
    DeepSearchRustSolver,
    GreedyRustSolver,
    LocalSearchRustSolver,
    OptimalRustSolver,
    PymooGASolver,
    RandomRustSolverRust,
    RandomSearchSolver,
    Solver,
)

# Load constants from centralized JSON file
CONSTANTS_PATH = project_root / "CONSTANTS.json"
with open(CONSTANTS_PATH, encoding="utf-8") as f:
    CONSTANTS = json.load(f)

# Extract commonly used constants
AIR_DENSITY = CONSTANTS["physical"]["airDensity"]["value"]
WATTS_TO_MW = CONSTANTS["unitConversion"]["wattsToMW"]["value"]
MAX_OPTIMAL_SOLVER_COMBINATIONS = CONSTANTS["optimization"]["maxOptimalSolverCombinations"]["value"]

app = Flask(__name__)
CORS(app)  # Enable CORS so the frontend can call this API

# Solver factories keyed by API name (aliases map to the same solver).
SOLVERS: dict[str, Callable[[], Solver]] = {
    "rust": OptimalRustSolver,
    "optimal": OptimalRustSolver,
    "greedy_rust": GreedyRustSolver,
    "greedy": GreedyRustSolver,
    "local_search": LocalSearchRustSolver,
    "deep_search": DeepSearchRustSolver,
    "random_rust": lambda: RandomRustSolverRust(n_samples=2000),
    "random": lambda: RandomSearchSolver(n_samples=2000),
    "pymoo_ga": PymooGASolver,
    "ga": PymooGASolver,
}
EXHAUSTIVE_SOLVERS = {"rust", "optimal"}
# Solvers that accept a progress callback (used by the /jobs endpoints).
PROGRESS_SOLVERS: dict[str, Callable[..., Solver]] = {"deep_search": DeepSearchRustSolver}
# Finished jobs are kept this long (seconds) so the client can fetch the result.
JOB_RETENTION_SECONDS = 600


class RequestError(ValueError):
    """Invalid client input (reported as HTTP 400)."""


def _positive_number(data: dict[str, Any], key: str) -> float:
    value = data.get(key)
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        raise RequestError(f"'{key}' must be a finite number")
    if value <= 0:
        raise RequestError(f"'{key}' must be positive")
    return float(value)


def _parse_request(data: Any) -> tuple[NDArray[np.float32], int, float, float, str]:  # noqa: ANN401
    if not isinstance(data, dict):
        raise RequestError("Request body must be a JSON object")

    missing = [key for key in ("D", "k", "windSpeed", "rotorRadius") if data.get(key) is None]
    if missing:
        raise RequestError(f"Missing required parameters: {', '.join(missing)}")

    try:
        D = np.asarray(data["D"], dtype=np.float32)
    except (TypeError, ValueError) as e:
        raise RequestError("'D' must be a square matrix of numbers") from e
    if D.ndim != 2 or D.shape[0] != D.shape[1] or D.shape[0] == 0:  # noqa: PLR2004
        raise RequestError(f"'D' must be a non-empty square matrix, got shape {D.shape}")
    if not np.all(np.isfinite(D)) or np.any(D < 0):
        raise RequestError("'D' must contain finite, non-negative values")

    N = D.shape[0]
    k = data["k"]
    if isinstance(k, bool) or not isinstance(k, int):
        raise RequestError("'k' must be an integer")
    if not 1 <= k <= N:
        raise RequestError(f"Invalid k: must be between 1 and {N}")

    wind_speed = _positive_number(data, "windSpeed")
    rotor_radius = _positive_number(data, "rotorRadius")

    solver_type = data.get("solver", "rust")
    if solver_type not in SOLVERS:
        raise RequestError(f"Invalid solver type: {solver_type}. Options: {', '.join(SOLVERS)}")
    if solver_type in EXHAUSTIVE_SOLVERS and math.comb(N, k) > MAX_OPTIMAL_SOLVER_COMBINATIONS:
        raise RequestError(
            f"Too many combinations (C({N},{k}) = {math.comb(N, k):,}) for the optimal solver; "
            f"the limit is {MAX_OPTIMAL_SOLVER_COMBINATIONS:,}. Use a heuristic solver instead."
        )
    return D, k, wind_speed, rotor_radius, solver_type


def turbine_powers_mw(
    D: NDArray[np.float32],
    layout: NDArray[np.bool_],
    wind_speed: float,
    rotor_radius: float,
) -> NDArray[np.float64]:
    """Power of every placed turbine in MW (in slot order).

    P_j = κ₂ u³ (1 - √min(Σ_{i≠j} d²ᵢⱼ yᵢ, 1))³ with κ₂ = 8πρr₀²/27.
    """
    idx = np.flatnonzero(layout)
    D_sub = D[np.ix_(idx, idx)].astype(np.float64)
    np.fill_diagonal(D_sub, 0.0)
    combined_deficit = np.sqrt(np.minimum((D_sub**2).sum(axis=0), 1.0))
    return free_stream_power_mw(wind_speed, rotor_radius) * (1 - combined_deficit) ** 3


def free_stream_power_mw(wind_speed: float, rotor_radius: float) -> float:
    """Power of an unwaked turbine in MW: κ₂u³ with κ₂ = 8πρr₀²/27."""
    kappa2 = (8 * np.pi * AIR_DENSITY * rotor_radius**2) / 27
    return kappa2 * wind_speed**3 / WATTS_TO_MW


@app.route("/health", methods=["GET"])
def health_check() -> tuple[Response, int]:
    """Health check endpoint to verify the server is running."""
    return jsonify({"status": "healthy", "message": "Wind farm optimization API is running"}), 200


@app.route("/optimize", methods=["POST"])
def optimize() -> tuple[Response, int]:
    """Optimize turbine placement for maximum power output.

    Request body should contain:
        - D: NxN deficit matrix (list of lists)
        - k: Number of turbines to place (int)
        - windSpeed: Wind speed in m/s (float)
        - rotorRadius: Rotor radius in meters (float)
        - solver: Solver type (string, optional, default: "rust")
            Options: "rust"/"optimal", "greedy_rust"/"greedy", "local_search", "deep_search",
            "random_rust", "random", "pymoo_ga"/"ga"

    Returns:
        - placement: Binary array indicating turbine positions (list of 0/1)
        - total_power: Total power output in MW (float)
        - method: Human-readable solver name (str)
        - computation_time: Solver wall-clock time in seconds (float)
        - evaluations: Number of layouts/iterations evaluated by the solver (int)
    """
    try:
        D, k, wind_speed, rotor_radius, solver_type = _parse_request(request.get_json(silent=True))
    except RequestError as e:
        return jsonify({"error": str(e)}), 400

    try:
        result: OptimizationResult = SOLVERS[solver_type]().solve(D, k)
    except Exception as e:
        app.logger.error(f"Optimization error: {e!s}", exc_info=True)
        return jsonify({"error": f"Optimization failed: {e!s}"}), 500

    return jsonify(_result_payload(result, D, wind_speed, rotor_radius)), 200


def _result_payload(
    result: OptimizationResult, D: NDArray[np.float32], wind_speed: float, rotor_radius: float
) -> dict[str, Any]:
    layout = np.asarray(result.layout, dtype=bool)
    return {
        "placement": layout.astype(int).tolist(),
        "total_power": float(turbine_powers_mw(D, layout, wind_speed, rotor_radius).sum()),
        "method": result.method,
        "computation_time": float(result.computation_time),
        "evaluations": int(result.iterations),
    }


@dataclass
class Job:
    """A solver running in a background thread, polled through the /jobs endpoints."""

    solver: str
    status: str = "running"  # running | done | cancelled | error
    progress: float = 0.0
    best_power: float | None = None  # MW
    best_placement: list[int] | None = None
    result: dict[str, Any] | None = None
    error: str | None = None
    started: float = field(default_factory=time.time)
    finished: float | None = None
    cancel: threading.Event = field(default_factory=threading.Event)

    def snapshot(self) -> dict[str, Any]:
        """JSON-serializable job state."""
        return {
            "status": self.status,
            "solver": self.solver,
            "progress": self.progress,
            "elapsed": (self.finished or time.time()) - self.started,
            "best_power": self.best_power,
            "best_placement": self.best_placement,
            "result": self.result,
            "error": self.error,
        }


jobs: dict[str, Job] = {}
jobs_lock = threading.Lock()


def _prune_jobs() -> None:
    cutoff = time.time() - JOB_RETENTION_SECONDS
    with jobs_lock:
        for job_id in [j for j, job in jobs.items() if job.finished and job.finished < cutoff]:
            del jobs[job_id]


def _run_job(
    job: Job, D: NDArray[np.float32], k: int, wind_speed: float, rotor_radius: float
) -> None:
    mw_per_unit = free_stream_power_mw(wind_speed, rotor_radius)

    def on_progress(fraction: float, power: float | None, layout: NDArray[np.bool_] | None) -> bool:
        job.progress = fraction
        if power is not None and layout is not None:
            job.best_power = float(power * mw_per_unit)
            job.best_placement = np.asarray(layout, dtype=int).tolist()
        return not job.cancel.is_set()

    try:
        factory = PROGRESS_SOLVERS.get(job.solver)
        solver = factory(progress_callback=on_progress) if factory else SOLVERS[job.solver]()
        result = solver.solve(D, k)
        job.result = _result_payload(result, D, wind_speed, rotor_radius)
        job.progress = 1.0
        job.status = "cancelled" if job.cancel.is_set() else "done"
    except Exception as e:
        app.logger.error(f"Optimization error: {e!s}", exc_info=True)
        job.error = f"Optimization failed: {e!s}"
        job.status = "error"
    finally:
        job.finished = time.time()


@app.route("/jobs", methods=["POST"])
def start_job() -> tuple[Response, int]:
    """Start an optimization in the background (same body as /optimize).

    Returns ``{"job_id": ...}`` with HTTP 202. Poll ``GET /jobs/<job_id>`` for progress, the
    best layout so far (``best_placement``, ``best_power`` in MW) and finally ``result``, which
    has the same fields as the /optimize response. ``DELETE /jobs/<job_id>`` stops the search
    early; the job then finishes with status "cancelled" and the best layout found so far.
    """
    try:
        D, k, wind_speed, rotor_radius, solver_type = _parse_request(request.get_json(silent=True))
    except RequestError as e:
        return jsonify({"error": str(e)}), 400

    _prune_jobs()
    job_id = uuid.uuid4().hex
    job = Job(solver=solver_type)
    with jobs_lock:
        jobs[job_id] = job
    threading.Thread(
        target=_run_job, args=(job, D, k, wind_speed, rotor_radius), daemon=True
    ).start()
    return jsonify({"job_id": job_id}), 202


@app.route("/jobs/<job_id>", methods=["GET"])
def get_job(job_id: str) -> tuple[Response, int]:
    """Progress and (once finished) result of a background optimization."""
    with jobs_lock:
        job = jobs.get(job_id)
    if job is None:
        return jsonify({"error": "Unknown job"}), 404
    return jsonify(job.snapshot()), 200


@app.route("/jobs/<job_id>", methods=["DELETE"])
def cancel_job(job_id: str) -> tuple[Response, int]:
    """Ask a background optimization to stop and return its best layout so far."""
    with jobs_lock:
        job = jobs.get(job_id)
    if job is None:
        return jsonify({"error": "Unknown job"}), 404
    job.cancel.set()
    return jsonify(job.snapshot()), 200


if __name__ == "__main__":
    print("=" * 60)
    print("🌬️  Wind Farm Optimization API Server")
    print("=" * 60)
    print("Server starting on http://localhost:5001")
    print("Endpoints:")
    print("  - GET  /health    - Health check")
    print("  - POST /optimize  - Run optimization")
    print("  - POST /jobs      - Start a background optimization (with progress)")
    print("  - GET  /jobs/<id> - Job progress / result;  DELETE /jobs/<id> - cancel")
    print("=" * 60)
    app.run(host="0.0.0.0", port=5001, debug=False, use_reloader=False)
