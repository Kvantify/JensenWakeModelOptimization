use numpy::{PyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

/// Validate the deficit matrix and return its element-wise square (row-major, f64).
fn squared_deficits(d: &PyReadonlyArray2<f32>, k: usize) -> PyResult<(Vec<f64>, usize)> {
    let shape = d.shape();
    if shape[0] != shape[1] {
        return Err(PyValueError::new_err(format!(
            "Deficit matrix must be square, got shape ({}, {})",
            shape[0], shape[1]
        )));
    }
    let n = shape[0];
    if k == 0 || k > n {
        return Err(PyValueError::new_err(format!(
            "k must be in [1, {n}], got k={k}"
        )));
    }
    let arr = d.as_array();
    let mut d2 = Vec::with_capacity(n * n);
    for i in 0..n {
        for j in 0..n {
            let v = arr[[i, j]] as f64;
            if !v.is_finite() {
                return Err(PyValueError::new_err("Deficit matrix contains NaN or infinite values"));
            }
            // A turbine never sits in its own wake, so the diagonal must not contribute.
            d2.push(if i == j { 0.0 } else { v * v });
        }
    }
    Ok((d2, n))
}

#[inline]
fn turbine_power(deficit_sq_sum: f64) -> f64 {
    (1.0 - deficit_sq_sum.min(1.0).sqrt()).powi(3)
}

/// Farm power for the turbine set `idx` (sorted ascending). O(k²).
fn layout_power(idx: &[usize], d2: &[f64], n: usize) -> f64 {
    idx.iter()
        .map(|&j| turbine_power(idx.iter().map(|&i| d2[i * n + j]).sum()))
        .sum()
}

/// Greedy placement: add turbines one at a time at the slot that maximizes total farm power.
///
/// Column sums of squared deficits are maintained incrementally, so evaluating a
/// candidate costs O(k) instead of a full O(k·N) objective evaluation.
fn greedy(d2: &[f64], n: usize, k: usize) -> (Vec<usize>, usize) {
    // col_sum[j] = Σ_{i placed} d2[i][j]
    let mut col_sum = vec![0.0f64; n];
    let mut placed: Vec<usize> = Vec::with_capacity(k);
    let mut is_placed = vec![false; n];
    let mut evaluations = 0usize;

    for _ in 0..k {
        let mut best_power = f64::NEG_INFINITY;
        let mut best_slot = usize::MAX;

        for c in 0..n {
            if is_placed[c] {
                continue;
            }
            let row = &d2[c * n..(c + 1) * n];
            let mut power = turbine_power(col_sum[c] + row[c]);
            for &l in &placed {
                power += turbine_power(col_sum[l] + row[l]);
            }
            evaluations += 1;

            // Small tolerance keeps the first slot on (near-)exact ties, independent of
            // floating-point summation order.
            if power > best_power + 1e-12 {
                best_power = power;
                best_slot = c;
            }
        }

        let row = &d2[best_slot * n..(best_slot + 1) * n];
        for (s, &v) in col_sum.iter_mut().zip(row) {
            *s += v;
        }
        placed.push(best_slot);
        is_placed[best_slot] = true;
    }

    placed.sort_unstable();
    (placed, evaluations)
}

/// Greedy solver: sequentially place turbines where they add most power.
#[pyfunction]
fn solve_greedy<'py>(
    py: Python<'py>,
    d: PyReadonlyArray2<f32>,
    k: usize,
) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    let (d2, n) = squared_deficits(&d, k)?;
    let (placed, power, evaluations) = py.allow_threads(|| {
        let (placed, evaluations) = greedy(&d2, n, k);
        let power = layout_power(&placed, &d2, n);
        (placed, power, evaluations)
    });

    let mut layout = vec![false; n];
    for &i in &placed {
        layout[i] = true;
    }
    Ok((PyArray1::from_vec_bound(py, layout), power, evaluations))
}

#[pymodule]
fn greedy_rust_solver(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(solve_greedy, m)?)?;
    Ok(())
}
