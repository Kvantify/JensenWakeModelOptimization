use numpy::{PyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rand::prelude::*;
use rand::seq::index;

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

/// Farm power for the turbine set `idx` (sorted ascending). O(k²).
#[inline]
fn layout_power(idx: &[usize], d2: &[f64], n: usize) -> f64 {
    let mut power = 0.0;
    for &j in idx {
        let mut deficit_sq_sum = 0.0;
        for &i in idx {
            deficit_sq_sum += d2[i * n + j];
        }
        power += (1.0 - deficit_sq_sum.min(1.0).sqrt()).powi(3);
    }
    power
}

/// Random search: sample `n_samples` uniformly random k-subsets and keep the best.
#[pyfunction]
#[pyo3(signature = (d, k, n_samples, seed=None))]
fn solve_random<'py>(
    py: Python<'py>,
    d: PyReadonlyArray2<f32>,
    k: usize,
    n_samples: usize,
    seed: Option<u64>,
) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    if n_samples == 0 {
        return Err(PyValueError::new_err("n_samples must be at least 1"));
    }
    let (d2, n) = squared_deficits(&d, k)?;

    let (best, best_power) = py.allow_threads(|| {
        let mut rng: StdRng = match seed {
            Some(s) => StdRng::seed_from_u64(s),
            None => StdRng::from_entropy(),
        };
        let mut sample: Vec<usize> = Vec::with_capacity(k);
        let mut best: Vec<usize> = Vec::new();
        let mut best_power = f64::NEG_INFINITY;
        for _ in 0..n_samples {
            sample.clear();
            sample.extend(index::sample(&mut rng, n, k).iter());
            sample.sort_unstable();
            let power = layout_power(&sample, &d2, n);
            if power > best_power {
                best_power = power;
                best.clone_from(&sample);
            }
        }
        (best, best_power)
    });

    let mut layout = vec![false; n];
    for &i in &best {
        layout[i] = true;
    }
    Ok((PyArray1::from_vec_bound(py, layout), best_power, n_samples))
}

#[pymodule]
fn random_rust_solver(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(solve_random, m)?)?;
    Ok(())
}
