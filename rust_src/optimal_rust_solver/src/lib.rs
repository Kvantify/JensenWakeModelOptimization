use numpy::{PyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;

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
    // as_array() works for non-contiguous inputs as well (e.g. transposed views).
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

/// Farm power (in units of κ₂u³) for the turbine set `idx`, which must be sorted ascending.
/// Only the k placed turbines contribute, so this is O(k²) rather than O(N²).
#[inline]
fn layout_power(idx: &[usize], d2: &[f64], n: usize) -> f64 {
    let mut power = 0.0;
    for &j in idx {
        let mut deficit_sq_sum = 0.0;
        for &i in idx {
            deficit_sq_sum += d2[i * n + j];
        }
        let wake_effect = deficit_sq_sum.min(1.0).sqrt();
        power += (1.0 - wake_effect).powi(3);
    }
    power
}

/// C(n, k), or None if it does not fit in a u64.
fn binomial(n: usize, k: usize) -> Option<u64> {
    if k > n {
        return Some(0);
    }
    let k = k.min(n - k);
    let mut acc: u128 = 1;
    for i in 1..=k as u128 {
        acc = acc.checked_mul(n as u128 - i + 1)? / i;
        if acc > u64::MAX as u128 {
            return None;
        }
    }
    Some(acc as u64)
}

/// Write the `rank`-th k-combination of 0..n (lexicographic order) into `combo`.
fn unrank_combination(n: usize, k: usize, mut rank: u64, combo: &mut [usize]) {
    let mut start = 0;
    for pos in 0..k {
        let mut x = start;
        loop {
            // Number of combinations that begin with x at this position.
            let count = binomial(n - x - 1, k - pos - 1).unwrap_or(u64::MAX);
            if rank < count {
                break;
            }
            rank -= count;
            x += 1;
        }
        combo[pos] = x;
        start = x + 1;
    }
}

/// Advance `combo` to the next lexicographic k-combination of 0..n. Returns false when exhausted.
#[inline]
fn next_combination(combo: &mut [usize], n: usize) -> bool {
    let k = combo.len();
    let mut i = k;
    while i > 0 && combo[i - 1] == n - k + i - 1 {
        i -= 1;
    }
    if i == 0 {
        return false;
    }
    combo[i - 1] += 1;
    for j in i..k {
        combo[j] = combo[j - 1] + 1;
    }
    true
}

/// Return true if `candidate` should replace `incumbent`.
#[inline]
fn is_better(candidate: f64, incumbent: f64, maximize: bool) -> bool {
    if maximize {
        candidate > incumbent
    } else {
        candidate < incumbent
    }
}

/// Scan `count` consecutive combinations starting at lexicographic rank `start`.
fn scan_range(d2: &[f64], n: usize, k: usize, start: u64, count: u64, maximize: bool) -> (Vec<usize>, f64) {
    let mut combo = vec![0usize; k];
    unrank_combination(n, k, start, &mut combo);
    let mut best = combo.clone();
    let mut best_power = layout_power(&combo, d2, n);
    for _ in 1..count {
        if !next_combination(&mut combo, n) {
            break;
        }
        let power = layout_power(&combo, d2, n);
        if is_better(power, best_power, maximize) {
            best_power = power;
            best.copy_from_slice(&combo);
        }
    }
    (best, best_power)
}

/// Exhaustive search over all C(n, k) layouts. Ties resolve to the lexicographically first layout.
fn exhaustive_search(d2: &[f64], n: usize, k: usize, maximize: bool, parallel: bool) -> PyResult<(Vec<usize>, f64, u64)> {
    let total = binomial(n, k).ok_or_else(|| {
        PyValueError::new_err(format!("C({n}, {k}) is too large for exhaustive search"))
    })?;

    if !parallel || total < 10_000 {
        let (best, power) = scan_range(d2, n, k, 0, total, maximize);
        return Ok((best, power, total));
    }

    // Split the rank space into contiguous chunks; each chunk is enumerated in place,
    // so memory use is O(threads * k) instead of O(C(n, k) * k).
    let num_chunks = (rayon::current_num_threads() as u64 * 32).min(total);
    let chunk_size = total.div_ceil(num_chunks);
    let num_chunks = total.div_ceil(chunk_size);

    let (_, best, power) = (0..num_chunks)
        .into_par_iter()
        .map(|c| {
            let start = c * chunk_size;
            let count = chunk_size.min(total - start);
            let (best, power) = scan_range(d2, n, k, start, count, maximize);
            (c, best, power)
        })
        .reduce_with(|a, b| {
            if is_better(b.2, a.2, maximize) || (b.2 == a.2 && b.0 < a.0) {
                b
            } else {
                a
            }
        })
        .expect("at least one chunk");
    Ok((best, power, total))
}

fn run<'py>(
    py: Python<'py>,
    d: PyReadonlyArray2<f32>,
    k: usize,
    maximize: bool,
    parallel: bool,
) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    let (d2, n) = squared_deficits(&d, k)?;
    let (best, power, total) = py.allow_threads(|| exhaustive_search(&d2, n, k, maximize, parallel))?;
    let mut layout = vec![false; n];
    for &i in &best {
        layout[i] = true;
    }
    Ok((PyArray1::from_vec_bound(py, layout), power, total as usize))
}

/// Parallel exhaustive search for the layout with maximum power.
#[pyfunction]
fn solve_optimal<'py>(py: Python<'py>, d: PyReadonlyArray2<f32>, k: usize) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    run(py, d, k, true, true)
}

/// Sequential exhaustive search for the layout with maximum power.
#[pyfunction]
fn solve_optimal_sequential<'py>(py: Python<'py>, d: PyReadonlyArray2<f32>, k: usize) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    run(py, d, k, true, false)
}

/// Parallel exhaustive search for the layout with minimum power.
#[pyfunction]
fn solve_worst<'py>(py: Python<'py>, d: PyReadonlyArray2<f32>, k: usize) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    run(py, d, k, false, true)
}

/// Sequential exhaustive search for the layout with minimum power.
#[pyfunction]
fn solve_worst_sequential<'py>(py: Python<'py>, d: PyReadonlyArray2<f32>, k: usize) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    run(py, d, k, false, false)
}

#[pymodule]
fn optimal_rust_solver(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(solve_optimal, m)?)?;
    m.add_function(wrap_pyfunction!(solve_optimal_sequential, m)?)?;
    m.add_function(wrap_pyfunction!(solve_worst, m)?)?;
    m.add_function(wrap_pyfunction!(solve_worst_sequential, m)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unrank_matches_iteration_order() {
        let (n, k) = (7, 3);
        let total = binomial(n, k).unwrap();
        let mut combo: Vec<usize> = (0..k).collect();
        let mut unranked = vec![0; k];
        for rank in 0..total {
            unrank_combination(n, k, rank, &mut unranked);
            assert_eq!(combo, unranked);
            next_combination(&mut combo, n);
        }
    }

    #[test]
    fn parallel_matches_sequential() {
        let n = 16;
        let d2: Vec<f64> = (0..n * n).map(|x| (((x * 37) % 101) as f64 / 200.0).powi(2)).collect();
        for &maximize in &[true, false] {
            let seq = exhaustive_search(&d2, n, 6, maximize, false).unwrap();
            let par = exhaustive_search(&d2, n, 6, maximize, true).unwrap();
            assert_eq!(seq.0, par.0);
            assert_eq!(seq.1, par.1);
            assert_eq!(seq.2, 8008);
        }
    }
}
