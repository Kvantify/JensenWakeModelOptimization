"""Tests for the Flask optimization API."""

import time

import numpy as np
import pytest

from backend.api_server import app, turbine_powers_mw


@pytest.fixture
def client():
    app.config["TESTING"] = True
    return app.test_client()


def _payload(**overrides):
    D = [[0.0, 0.3, 0.1], [0.0, 0.0, 0.3], [0.0, 0.0, 0.0]]
    body = {"D": D, "k": 2, "windSpeed": 10.0, "rotorRadius": 40.0, "solver": "rust"}
    body.update(overrides)
    return body


def test_optimize_returns_best_layout_and_power(client):
    res = client.post("/optimize", json=_payload())
    assert res.status_code == 200
    data = res.get_json()
    # Slots 0 and 2 interact least (deficit 0.1), so they are optimal.
    assert data["placement"] == [1, 0, 1]
    kappa2_u3 = 8 * np.pi * 1.225 * 40.0**2 / 27 * 10.0**3 / 1e6
    assert data["total_power"] == pytest.approx(kappa2_u3 * (1 + (1 - 0.1) ** 3), rel=1e-6)
    assert data["evaluations"] == 3
    assert "method" in data and "computation_time" in data


@pytest.mark.parametrize("solver", ["greedy", "greedy_rust", "local_search", "deep_search", "random_rust", "random", "ga"])
def test_all_solvers_are_reachable(client, solver):
    res = client.post("/optimize", json=_payload(solver=solver))
    assert res.status_code == 200
    assert sum(res.get_json()["placement"]) == 2


@pytest.mark.parametrize(
    ("body", "message"),
    [
        (_payload(D=[[0.0, 0.1]]), "square"),
        (_payload(D=[[0.0, "x"], [0.0, 0.0]]), "'D'"),
        (_payload(k="2"), "'k' must be an integer"),
        (_payload(k=True), "'k' must be an integer"),
        (_payload(k=4), "Invalid k"),
        (_payload(windSpeed=-1), "windSpeed"),
        (_payload(rotorRadius="big"), "rotorRadius"),
        (_payload(solver="nope"), "Invalid solver"),
        ({"k": 1}, "Missing required parameters"),
        (
            _payload(D=np.zeros((60, 60)).tolist(), k=20),
            "Too many combinations",
        ),
    ],
)
def test_invalid_requests_are_rejected_with_400(client, body, message):
    res = client.post("/optimize", json=body)
    assert res.status_code == 400
    assert message in res.get_json()["error"]


def test_non_json_body_is_rejected_with_400(client):
    res = client.post("/optimize", data="not json", content_type="text/plain")
    assert res.status_code == 400


def test_turbine_powers_ignore_diagonal_and_clamp_deficit():
    D = np.array([[0.5, 2.0], [0.0, 0.5]], dtype=np.float32)
    powers = turbine_powers_mw(D, np.array([True, True]), 10.0, 40.0)
    # Turbine 1 is fully waked (combined deficit clamped to 1), turbine 0 is free-stream.
    assert powers[1] == 0.0
    assert powers[0] == pytest.approx(8 * np.pi * 1.225 * 1600 / 27 * 1000 / 1e6)


def _wait_for_job(client, job_id, timeout=20):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/jobs/{job_id}").get_json()
        if job["status"] != "running":
            return job
        time.sleep(0.05)
    raise AssertionError("job did not finish")


def test_jobs_run_in_background_and_report_the_result(client):
    res = client.post("/jobs", json=_payload(solver="deep_search"))
    assert res.status_code == 202
    job = _wait_for_job(client, res.get_json()["job_id"])
    assert job["status"] == "done"
    assert job["progress"] == 1.0
    assert job["result"]["placement"] == [1, 0, 1]
    assert job["best_power"] == pytest.approx(job["result"]["total_power"])


def test_cancelled_job_returns_best_layout_so_far(client):
    D = np.random.default_rng(0).random((400, 400)) * 0.3
    res = client.post("/jobs", json=_payload(D=D.tolist(), k=80, solver="deep_search"))
    job_id = res.get_json()["job_id"]
    deadline = time.time() + 20
    while client.get(f"/jobs/{job_id}").get_json()["best_placement"] is None:
        assert time.time() < deadline
        time.sleep(0.05)
    assert client.delete(f"/jobs/{job_id}").status_code == 200
    job = _wait_for_job(client, job_id)
    assert job["status"] == "cancelled"
    assert sum(job["result"]["placement"]) == 80


def test_jobs_validate_input_and_unknown_ids(client):
    assert client.post("/jobs", json=_payload(solver="nope")).status_code == 400
    assert client.get("/jobs/missing").status_code == 404
    assert client.delete("/jobs/missing").status_code == 404
