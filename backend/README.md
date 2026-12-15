# Backend API Server

This directory contains the local API server for the wind farm optimization application.

## Overview

The backend provides a REST API that the frontend calls to run optimization algorithms. It uses:
- **Flask** for the HTTP server
- **Rust solvers** (via PyO3 bindings) and Python/Numba metaheuristics for optimization
- **NumPy** for numerical computations

## Running the Server

From the project root directory:

```bash
# Activate virtual environment (if using one)
source .venv/bin/activate  # On macOS/Linux
# or
.venv\Scripts\activate     # On Windows

# Install dependencies (if not already installed)
pip install -r requirements.txt

# Start the server
python backend/api_server.py
```

The server will start on `http://localhost:5001`

### Shutting Down the Server

To stop the server:

- **From the same terminal:**
  Press **CTRL+C** where the server is running.
  This sends a keyboard interrupt to Flask and safely shuts it down.

- **From a new or different terminal:**
  First, find the process ID (PID) of the server:

  ```bash
  lsof -i :5001
  ```

  This will show a line like:

  ```
  12345 username   5u  IPv4  0x...  TCP *:5001 (LISTEN)
  ```

  Then kill the process using its PID (replace `12345` with your actual PID):

  ```bash
  kill 12345
  ```

  If it doesn't stop, you can force it with:

  ```bash
  kill -9 12345
  ```

This ensures you can safely shut down the server even if you've closed or lost the original terminal session.

---


## API Endpoints

### `GET /health`

Health check endpoint to verify the server is running.

**Check from terminal using curl:**

```bash
curl http://127.0.0.1:5001/health
```

**Response:**

```json
{
  "status": "healthy",
  "message": "Wind farm optimization API is running"
}
```

### `POST /optimize`

Optimize turbine placement for maximum power output.

**Request Body:**

```json
{
  "D": [[0.0, 0.1, ...], ...],  // NxN deficit matrix, D[i][j] = deficit at slot j caused by slot i
  "k": 5,                       // Number of turbines to place (1 <= k <= N)
  "windSpeed": 10.0,            // Wind speed in m/s (> 0)
  "rotorRadius": 40.0,          // Rotor radius in meters (> 0)
  "solver": "rust"              // Optional, default "rust"
}
```

Available solvers:

| `solver` | Algorithm |
|----------|-----------|
| `rust` / `optimal` | Exhaustive search in Rust (parallel). Rejected if C(N, k) exceeds `optimization.maxOptimalSolverCombinations` in `CONSTANTS.json` |
| `greedy_rust` / `greedy` | Greedy heuristic in Rust |
| `local_search` | Greedy start + simulated annealing + 1-swap local search in Rust (parallel restarts). Near-optimal in milliseconds on any grid size |
| `deep_search` | Local search, then a large batch of long annealing restarts, then annealing rounds from the best layout, on all cores. Best layouts; stops when converged or after 30 s. Use the `/jobs` endpoints for live progress |
| `random_rust` | Random search in Rust (2,000 samples) |
| `random` | Random search in Python (2,000 samples) |
| `pymoo_ga` / `ga` | Genetic algorithm (pymoo) with fixed-cardinality sampling and repair |

**Response:**

```json
{
  "placement": [0, 1, 0, 1, ...],  // Binary array (0/1) indicating turbine positions
  "total_power": 123.45,           // Total power output in MW
  "method": "Greedy Heuristic (Rust)",
  "computation_time": 0.0012,      // Solver wall-clock time in seconds
  "evaluations": 52230             // Layouts/iterations evaluated by the solver
}
```

Invalid input (missing fields, non-square `D`, non-integer or out-of-range `k`, unknown solver, …)
returns HTTP 400 with an `{"error": "..."}` body; unexpected solver failures return HTTP 500.

### Background jobs (`/jobs`)

Long-running solvers (`deep_search`) can run in the background with live progress:

- `POST /jobs` takes the same body as `/optimize` and returns `{"job_id": "..."}` (HTTP 202).
- `GET /jobs/<job_id>` returns `status` (`running`, `done`, `cancelled` or `error`), `progress`
  (0–1), `elapsed` (s), the best layout so far (`best_placement`, `best_power` in MW) and, once
  finished, `result` with the same fields as the `/optimize` response.
- `DELETE /jobs/<job_id>` stops the search early. The job then finishes with status
  `cancelled` and the best layout found so far as its `result`.

Finished jobs are kept for 10 minutes.

---

## Development

The server runs with Flask's development server (debug mode and auto-reload are off).
Restart it after changing Python files.

Run the API and solver tests from the project root:

```bash
.venv/bin/python -m pytest tests/
```

---

## Architecture

```
Frontend (React)
     ↓
  HTTP Request
     ↓
Flask API Server (api_server.py)
     ↓
Selected solver (Rust extensions or Python/Numba)
     ↓
Response with placement and power
```
