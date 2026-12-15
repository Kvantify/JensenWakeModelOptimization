//! Fast, high-quality heuristic for the cardinality-constrained Jensen layout problem.
//!
//! Maximise P(S) = Σ_{j∈S} f(Σ_{i∈S} d²ᵢⱼ) with |S| = k and f(x) = (1 - √min(x, 1))³.
//!
//! Each restart runs: sparse greedy construction → simulated annealing over swap moves
//! (remove one turbine, add one elsewhere) → exhaustive 1-swap local search. The state keeps
//! the column sums cs[j] = Σ_{i∈S} d²ᵢⱼ, so a swap is scored exactly by visiting only the
//! slots inside the wakes of the two swapped turbines. Restarts run in parallel and each has
//! its own seed, so results are deterministic regardless of the thread count.

use numpy::{PyArray1, PyReadonlyArray2, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Improvements smaller than this are treated as ties (guards against float noise loops).
const EPS: f64 = 1e-12;
/// Final temperature relative to the initial one (geometric cooling).
const FINAL_TEMPERATURE_RATIO: f64 = 1e-2;
/// Number of random swaps sampled to calibrate the initial temperature.
const CALIBRATION_SAMPLES: usize = 512;
/// Deep search: restarts and annealing length (in units of N) of the second phase.
const DEEP_BATCH_RESTARTS: usize = 16;
const DEEP_BATCH_SWEEPS: usize = 4000;
/// Deep search stops early after this many consecutive rounds without improvement.
const DEEP_STALE_ROUNDS: usize = 4;
/// Deep search: initial temperature of intensifying restarts, relative to the calibrated one.
const DEEP_REHEAT: f64 = 0.3;
/// Interval between progress callbacks.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

#[inline(always)]
fn turbine_power(deficit_sq_sum: f64) -> f64 {
    let t = 1.0 - deficit_sq_sum.clamp(0.0, 1.0).sqrt();
    t * t * t
}

/// Squared deficits, stored densely (O(1) pair lookups) and as a sparse wake adjacency.
struct Problem {
    n: usize,
    d2: Vec<f64>,
    /// Transpose of d2, so d²ₐᵣ for a fixed r is a contiguous row.
    d2t: Vec<f64>,
    /// CSR adjacency: slots j with d²ᵢⱼ > 0 for each source slot i, sorted by j.
    out_ptr: Vec<usize>,
    out_idx: Vec<u32>,
    out_w: Vec<f64>,
}

impl Problem {
    fn new(d2: Vec<f64>, n: usize) -> Self {
        let mut out_ptr = Vec::with_capacity(n + 1);
        let mut out_idx = Vec::new();
        let mut out_w = Vec::new();
        out_ptr.push(0);
        for i in 0..n {
            for j in 0..n {
                let w = d2[i * n + j];
                if w > 0.0 {
                    out_idx.push(j as u32);
                    out_w.push(w);
                }
            }
            out_ptr.push(out_idx.len());
        }
        let mut d2t = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                d2t[j * n + i] = d2[i * n + j];
            }
        }
        Self {
            n,
            d2,
            d2t,
            out_ptr,
            out_idx,
            out_w,
        }
    }

    #[inline(always)]
    fn wake(&self, i: usize) -> (&[u32], &[f64]) {
        let (a, b) = (self.out_ptr[i], self.out_ptr[i + 1]);
        (&self.out_idx[a..b], &self.out_w[a..b])
    }

    /// Exact farm power for the turbine set `idx`. O(k²), used for the reported result.
    fn layout_power(&self, idx: &[usize]) -> f64 {
        idx.iter()
            .map(|&j| turbine_power(idx.iter().map(|&i| self.d2[i * self.n + j]).sum()))
            .sum()
    }
}

/// xoshiro256** seeded through SplitMix64.
struct Rng([u64; 4]);

impl Rng {
    fn new(seed: u64) -> Self {
        let mut z = seed;
        let mut next = || {
            z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut x = z;
            x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            x ^ (x >> 31)
        };
        Self([next(), next(), next(), next()])
    }

    #[inline(always)]
    fn next_u64(&mut self) -> u64 {
        let s = &mut self.0;
        let result = s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
        let t = s[1] << 17;
        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = s[3].rotate_left(45);
        result
    }

    #[inline(always)]
    fn below(&mut self, n: usize) -> usize {
        ((self.next_u64() as u128 * n as u128) >> 64) as usize
    }

    #[inline(always)]
    fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }
}

/// Current layout with incrementally maintained column sums and per-turbine powers.
struct State<'a> {
    p: &'a Problem,
    in_s: Vec<bool>,
    /// members[..k] hold placed slots, members[k..] free slots; pos is the inverse permutation.
    slots: Vec<usize>,
    pos: Vec<usize>,
    k: usize,
    /// cs[j] = Σ_{i∈S} d²ᵢⱼ for every slot j (placed or not).
    cs: Vec<f64>,
    /// wakes[j] = #{i∈S : d²ᵢⱼ > 0}; lets cs[j] snap back to exactly 0, since rounding
    /// residue near 0 is amplified by f'(x) ~ 1/√x.
    wakes: Vec<u32>,
    /// pw[j] = turbine_power(cs[j]) for placed j.
    pw: Vec<f64>,
    power: f64,
}

impl<'a> State<'a> {
    fn new(p: &'a Problem, placed: &[usize]) -> Self {
        let n = p.n;
        let mut in_s = vec![false; n];
        for &i in placed {
            in_s[i] = true;
        }
        let mut slots: Vec<usize> = placed.to_vec();
        slots.extend((0..n).filter(|&i| !in_s[i]));
        let mut pos = vec![0; n];
        for (q, &s) in slots.iter().enumerate() {
            pos[s] = q;
        }
        let mut state = Self {
            p,
            in_s,
            slots,
            pos,
            k: placed.len(),
            cs: vec![0.0; n],
            wakes: vec![0; n],
            pw: vec![0.0; n],
            power: 0.0,
        };
        state.recompute();
        state
    }

    /// Rebuild cs, pw and power from scratch (removes accumulated rounding drift).
    fn recompute(&mut self) {
        self.cs.iter_mut().for_each(|c| *c = 0.0);
        self.wakes.iter_mut().for_each(|c| *c = 0);
        for &i in &self.slots[..self.k] {
            let (idx, w) = self.p.wake(i);
            for (&j, &w) in idx.iter().zip(w) {
                self.cs[j as usize] += w;
                self.wakes[j as usize] += 1;
            }
        }
        self.power = 0.0;
        for q in 0..self.k {
            let j = self.slots[q];
            self.pw[j] = turbine_power(self.cs[j]);
            self.power += self.pw[j];
        }
    }

    #[inline(always)]
    fn placed(&self) -> &[usize] {
        &self.slots[..self.k]
    }

    #[inline(always)]
    fn free(&self) -> &[usize] {
        &self.slots[self.k..]
    }

    /// Power of the turbine added at free `a` once placed `r` has been removed.
    #[inline(always)]
    fn own_power_after_swap(&self, r: usize, a: usize) -> f64 {
        let d2_ra = self.p.d2[r * self.p.n + a];
        turbine_power(if d2_ra > 0.0 && self.wakes[a] == 1 {
            0.0
        } else {
            self.cs[a] - d2_ra
        })
    }

    /// Exact power change of removing placed `r` and adding free `a`.
    ///
    /// Only turbines inside the wake of r or a change, so the two sorted wake lists are merged.
    #[inline]
    fn swap_delta(&self, r: usize, a: usize) -> f64 {
        let p = self.p;
        let mut delta = self.own_power_after_swap(r, a) - self.pw[r];
        let (ri, rw) = p.wake(r);
        let (ai, aw) = p.wake(a);
        let (mut x, mut y) = (0, 0);
        while x < ri.len() || y < ai.len() {
            let jr = ri.get(x).copied().unwrap_or(u32::MAX);
            let ja = ai.get(y).copied().unwrap_or(u32::MAX);
            let (j, new_cs) = if jr < ja {
                x += 1;
                let j = jr as usize;
                (
                    j,
                    if self.wakes[j] == 1 {
                        0.0
                    } else {
                        self.cs[j] - rw[x - 1]
                    },
                )
            } else if ja < jr {
                y += 1;
                let j = ja as usize;
                (j, self.cs[j] + aw[y - 1])
            } else {
                x += 1;
                y += 1;
                let j = jr as usize;
                (j, self.cs[j] + aw[y - 1] - rw[x - 1])
            };
            if self.in_s[j] && j != r {
                delta += turbine_power(new_cs) - self.pw[j];
            }
        }
        delta
    }

    fn apply_swap(&mut self, r: usize, a: usize, delta: f64) {
        let p = self.p;
        let (ri, rw) = p.wake(r);
        for (&j, &w) in ri.iter().zip(rw) {
            let j = j as usize;
            self.wakes[j] -= 1;
            self.cs[j] = if self.wakes[j] == 0 {
                0.0
            } else {
                self.cs[j] - w
            };
        }
        let (ai, aw) = p.wake(a);
        for (&j, &w) in ai.iter().zip(aw) {
            self.cs[j as usize] += w;
            self.wakes[j as usize] += 1;
        }
        self.in_s[r] = false;
        self.in_s[a] = true;
        let (qr, qa) = (self.pos[r], self.pos[a]);
        self.slots.swap(qr, qa);
        self.pos[r] = qa;
        self.pos[a] = qr;

        for &j in ri.iter().chain(ai) {
            let j = j as usize;
            if self.in_s[j] {
                self.pw[j] = turbine_power(self.cs[j]);
            }
        }
        self.pw[a] = turbine_power(self.cs[a]);
        self.power += delta;
    }

    /// Power change of removing placed `r` (without adding anything).
    fn removal_gain(&self, r: usize) -> f64 {
        let (idx, w) = self.p.wake(r);
        let mut gain = -self.pw[r];
        for (&j, &w) in idx.iter().zip(w) {
            let j = j as usize;
            if self.in_s[j] {
                let c = if self.wakes[j] == 1 {
                    0.0
                } else {
                    self.cs[j] - w
                };
                gain += turbine_power(c) - self.pw[j];
            }
        }
        gain
    }

    /// add_cost[a] = power change of the placed turbines caused by a's wake (≤ 0), for free a.
    fn add_costs(&self, add_cost: &mut [f64]) {
        for &a in self.free() {
            let (idx, w) = self.p.wake(a);
            add_cost[a] = idx
                .iter()
                .zip(w)
                .filter(|(&j, _)| self.in_s[j as usize])
                .map(|(&j, &w)| turbine_power(self.cs[j as usize] + w) - self.pw[j as usize])
                .sum();
        }
    }

    /// Exhaustive 1-swap hill climbing until no improving swap exists.
    ///
    /// f is convex and non-increasing, so removing r can only make a's wake cost on the other
    /// turbines more negative. Hence
    ///     Δ(r, a) ≤ removal_gain(r) + f(cs_a - d²ᵣₐ) + add_cost[a] - (f(cs_r + d²ₐᵣ) - pw_r),
    /// an O(1) upper bound that lets most swaps be discarded without an exact evaluation.
    fn local_search(&mut self, evaluations: &mut usize) {
        let p = self.p;
        let n = p.n;
        let mut add_cost = vec![0.0f64; n];
        self.add_costs(&mut add_cost);
        loop {
            let mut improved = false;
            for q in 0..self.k {
                let r = self.slots[q];
                let removal = self.removal_gain(r) + self.pw[r];
                let d2t_r = &p.d2t[r * n..(r + 1) * n];
                let cs_r = self.cs[r];
                let mut best = (EPS, usize::MAX);
                for &a in self.free() {
                    let bound = removal + self.own_power_after_swap(r, a) + add_cost[a]
                        - turbine_power(cs_r + d2t_r[a]);
                    // Small margin so rounding in the bound never discards an improving swap.
                    if bound + 1e-9 <= best.0 {
                        continue;
                    }
                    *evaluations += 1;
                    let d = self.swap_delta(r, a);
                    if d > best.0 {
                        best = (d, a);
                    }
                }
                if best.1 != usize::MAX {
                    self.apply_swap(r, best.1, best.0);
                    self.add_costs(&mut add_cost);
                    improved = true;
                }
            }
            if !improved {
                break;
            }
            self.recompute();
            self.add_costs(&mut add_cost);
        }
    }
}

/// Greedy construction: repeatedly add the slot with the largest exact power gain.
fn greedy(p: &Problem, k: usize, evaluations: &mut usize) -> Vec<usize> {
    let n = p.n;
    let mut cs = vec![0.0f64; n];
    let mut pw = vec![0.0f64; n];
    let mut in_s = vec![false; n];
    let mut placed = Vec::with_capacity(k);
    for _ in 0..k {
        let mut best = (f64::NEG_INFINITY, usize::MAX);
        for c in 0..n {
            if in_s[c] {
                continue;
            }
            let (idx, w) = p.wake(c);
            let mut gain = turbine_power(cs[c]);
            for (&j, &w) in idx.iter().zip(w) {
                let j = j as usize;
                if in_s[j] {
                    gain += turbine_power(cs[j] + w) - pw[j];
                }
            }
            if gain > best.0 + EPS {
                best = (gain, c);
            }
        }
        *evaluations += n - placed.len();
        let c = best.1;
        in_s[c] = true;
        placed.push(c);
        let (idx, w) = p.wake(c);
        for (&j, &w) in idx.iter().zip(w) {
            cs[j as usize] += w;
        }
        for &j in idx {
            let j = j as usize;
            if in_s[j] {
                pw[j] = turbine_power(cs[j]);
            }
        }
        pw[c] = turbine_power(cs[c]);
    }
    placed
}

/// Initial temperature: typical size of a small worsening move around the start layout.
fn calibrate_temperature(state: &State, rng: &mut Rng) -> f64 {
    let mut worse: Vec<f64> = (0..CALIBRATION_SAMPLES)
        .filter_map(|_| {
            let r = state.placed()[rng.below(state.k)];
            let a = state.free()[rng.below(state.p.n - state.k)];
            let d = state.swap_delta(r, a);
            (d < -EPS).then_some(-d)
        })
        .collect();
    if worse.is_empty() {
        return 0.0;
    }
    worse.sort_unstable_by(f64::total_cmp);
    // Accept a move at the 10th percentile of worsening moves with probability 1/2.
    worse[worse.len() / 10] / std::f64::consts::LN_2
}

/// Deadline and cancellation flag for time-limited searches.
struct Stop<'a> {
    deadline: Instant,
    cancel: &'a AtomicBool,
}

impl Stop<'_> {
    fn hit(&self) -> bool {
        self.cancel.load(Ordering::Relaxed) || Instant::now() >= self.deadline
    }
}

/// One restart: anneal from `start`, then polish the best layout seen with local search.
///
/// `t_scale` scales the calibrated initial temperature; `stop` ends the annealing early.
fn run_restart(
    p: &Problem,
    start: &[usize],
    moves: usize,
    seed: u64,
    t_scale: f64,
    stop: Option<&Stop>,
) -> (Vec<usize>, usize) {
    let mut evaluations = 0usize;
    let k = start.len();
    let mut state = State::new(p, start);
    let mut best_power = state.power;
    let mut best_layout = start.to_vec();

    let mut rng = Rng::new(seed);
    let t0 = calibrate_temperature(&state, &mut rng) * t_scale;
    evaluations += CALIBRATION_SAMPLES;
    if t0 > 0.0 && moves > 0 {
        let cooling = FINAL_TEMPERATURE_RATIO.powf(1.0 / moves as f64);
        let mut temperature = t0;
        let n_free = p.n - k;
        let mut performed = moves;
        for m in 0..moves {
            if m % 4096 == 0 && stop.is_some_and(Stop::hit) {
                performed = m;
                break;
            }
            let r = state.slots[rng.below(k)];
            let a = state.slots[k + rng.below(n_free)];
            // Metropolis: accept iff Δ > T·ln(u). Removing r can only make a's wake cost on
            // the others ≤ 0, so removal_gain(r) + f(cs_a - d²ᵣₐ) bounds Δ from above and
            // rejects most bad moves without merging both wakes.
            let threshold = temperature * rng.unit().ln();
            if state.removal_gain(r) + state.own_power_after_swap(r, a) <= threshold {
                temperature *= cooling;
                continue;
            }
            let d = state.swap_delta(r, a);
            if d > threshold {
                state.apply_swap(r, a, d);
                if state.power > best_power + EPS {
                    best_power = state.power;
                    best_layout.copy_from_slice(state.placed());
                }
            }
            temperature *= cooling;
        }
        evaluations += performed;
    }

    let mut state = State::new(p, &best_layout);
    state.local_search(&mut evaluations);
    let mut placed = state.placed().to_vec();
    placed.sort_unstable();
    (placed, evaluations)
}

fn solve(
    p: &Problem,
    k: usize,
    restarts: usize,
    sweeps: usize,
    seed: u64,
    stop: Option<&Stop>,
) -> (Vec<usize>, usize) {
    let n = p.n;
    let mut evaluations = 0usize;
    let start = greedy(p, k, &mut evaluations);
    if k == n {
        let mut placed = start;
        placed.sort_unstable();
        return (placed, evaluations);
    }
    let moves = sweeps * n;
    let runs: Vec<(Vec<usize>, usize)> = (0..restarts.max(1))
        .into_par_iter()
        .map(|r| run_restart(p, &start, moves, seed.wrapping_add(r as u64), 1.0, stop))
        .collect();

    let mut best: Option<(f64, Vec<usize>)> = None;
    for (placed, evals) in runs {
        evaluations += evals;
        let power = p.layout_power(&placed);
        if best.as_ref().is_none_or(|(b, _)| power > b + EPS) {
            best = Some((power, placed));
        }
    }
    (
        best.map(|(_, placed)| placed).unwrap_or_default(),
        evaluations,
    )
}

/// Best layout found so far by a running deep search, shared with the progress reporter.
struct Shared {
    best: Mutex<(f64, Vec<usize>)>,
    evaluations: AtomicUsize,
    cancel: AtomicBool,
    done: AtomicBool,
}

impl Shared {
    fn offer(&self, p: &Problem, placed: Vec<usize>) -> bool {
        let power = p.layout_power(&placed);
        let mut best = self.best.lock().unwrap();
        if power > best.0 + EPS {
            *best = (power, placed);
            return true;
        }
        false
    }
}

/// Time-limited search for the best layout, in three phases:
///
/// 1. the default local search (so a good layout is available within milliseconds);
/// 2. a large batch of long annealing restarts from the greedy layout;
/// 3. rounds of parallel annealing restarts from the best layout so far. Half of the restarts
///    anneal from the full calibrated temperature (diversification), half from a lower one
///    (intensification). The schedule doubles every round, but is shortened so that the last
///    round still cools down completely before the deadline. Stops early after
///    `DEEP_STALE_ROUNDS` rounds without improvement.
fn deep_search(p: &Problem, k: usize, time_limit: Duration, seed: u64, shared: &Shared) {
    let started = Instant::now();
    let stop = Stop {
        deadline: started + time_limit,
        cancel: &shared.cancel,
    };
    let (initial, evaluations) = solve(p, k, 8, 200, seed, None);
    shared.evaluations.fetch_add(evaluations, Ordering::Relaxed);
    shared.offer(p, initial);
    if k == p.n {
        return;
    }
    let (batch, evaluations) = solve(
        p,
        k,
        DEEP_BATCH_RESTARTS,
        DEEP_BATCH_SWEEPS,
        seed.wrapping_add(1 << 20),
        Some(&stop),
    );
    shared.evaluations.fetch_add(evaluations, Ordering::Relaxed);
    shared.offer(p, batch);

    let threads = rayon::current_num_threads().max(4);
    let mut sweeps = 2 * DEEP_BATCH_SWEEPS;
    let mut stale = 0;
    let mut round = 0u64;
    // Annealing moves per second and thread, measured on the previous round.
    let mut move_rate: Option<f64> = None;
    while stale < DEEP_STALE_ROUNDS && !stop.hit() {
        let remaining = stop
            .deadline
            .saturating_duration_since(Instant::now())
            .as_secs_f64();
        let mut moves = sweeps * p.n;
        if let Some(rate) = move_rate {
            moves = moves.min((rate * remaining * 0.9) as usize);
        }
        let start = shared.best.lock().unwrap().1.clone();
        let round_started = Instant::now();
        let improved = AtomicBool::new(false);
        (0..threads).into_par_iter().for_each(|i| {
            let t_scale = if i % 2 == 0 { 1.0 } else { DEEP_REHEAT };
            let restart_seed = seed ^ ((round + 1) << 32) ^ i as u64;
            let (placed, evals) = run_restart(p, &start, moves, restart_seed, t_scale, Some(&stop));
            shared.evaluations.fetch_add(evals, Ordering::Relaxed);
            if shared.offer(p, placed) {
                improved.store(true, Ordering::Relaxed);
            }
        });
        let elapsed = round_started.elapsed().as_secs_f64();
        if !stop.hit() && elapsed > 0.0 {
            move_rate = Some(moves as f64 / elapsed);
        }
        stale = if improved.load(Ordering::Relaxed) {
            0
        } else {
            stale + 1
        };
        sweeps *= 2;
        round += 1;
    }
}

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
                return Err(PyValueError::new_err(
                    "Deficit matrix contains NaN or infinite values",
                ));
            }
            // A turbine never sits in its own wake, so the diagonal must not contribute.
            d2.push(if i == j { 0.0 } else { v * v });
        }
    }
    Ok((d2, n))
}

/// Greedy + simulated annealing + 1-swap local search, with parallel restarts.
#[pyfunction]
#[pyo3(signature = (d, k, restarts=8, sweeps=200, seed=None))]
fn solve_local_search<'py>(
    py: Python<'py>,
    d: PyReadonlyArray2<f32>,
    k: usize,
    restarts: usize,
    sweeps: usize,
    seed: Option<u64>,
) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    let (d2, n) = squared_deficits(&d, k)?;
    let (placed, power, evaluations) = py.allow_threads(|| {
        let problem = Problem::new(d2, n);
        let (placed, evaluations) = solve(&problem, k, restarts, sweeps, seed.unwrap_or(0), None);
        let power = problem.layout_power(&placed);
        (placed, power, evaluations)
    });

    let mut layout = vec![false; n];
    for &i in &placed {
        layout[i] = true;
    }
    Ok((PyArray1::from_vec_bound(py, layout), power, evaluations))
}

fn layout_array<'py>(py: Python<'py>, n: usize, placed: &[usize]) -> Bound<'py, PyArray1<bool>> {
    let mut layout = vec![false; n];
    for &i in placed {
        layout[i] = true;
    }
    PyArray1::from_vec_bound(py, layout)
}

/// Time-limited deep search (parallel annealing rounds seeded by the local search result).
///
/// `progress(fraction, best_power, best_layout)` is called about every 100 ms; best_power and
/// best_layout are None until the first layout is available. Returning False cancels the
/// search, which then returns the best layout found so far.
#[pyfunction]
#[pyo3(signature = (d, k, time_limit=30.0, seed=None, progress=None))]
fn solve_deep_search<'py>(
    py: Python<'py>,
    d: PyReadonlyArray2<f32>,
    k: usize,
    time_limit: f64,
    seed: Option<u64>,
    progress: Option<Bound<'py, PyAny>>,
) -> PyResult<(Bound<'py, PyArray1<bool>>, f64, usize)> {
    if !(time_limit.is_finite() && time_limit > 0.0) {
        return Err(PyValueError::new_err(format!(
            "time_limit must be a positive number of seconds, got {time_limit}"
        )));
    }
    let (d2, n) = squared_deficits(&d, k)?;
    let problem = Problem::new(d2, n);
    let shared = Shared {
        best: Mutex::new((f64::NEG_INFINITY, Vec::new())),
        evaluations: AtomicUsize::new(0),
        cancel: AtomicBool::new(false),
        done: AtomicBool::new(false),
    };
    let limit = Duration::from_secs_f64(time_limit);
    let started = Instant::now();

    let callback_result = std::thread::scope(|s| {
        let worker = s.spawn(|| {
            deep_search(&problem, k, limit, seed.unwrap_or(0), &shared);
            shared.done.store(true, Ordering::Release);
        });
        let mut result = Ok(());
        loop {
            let done = py.allow_threads(|| {
                let tick = Instant::now();
                while tick.elapsed() < PROGRESS_INTERVAL && !shared.done.load(Ordering::Acquire) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                shared.done.load(Ordering::Acquire)
            });
            if let (Some(callback), Ok(())) = (&progress, &result) {
                let fraction = if done {
                    1.0
                } else {
                    (started.elapsed().as_secs_f64() / time_limit).min(1.0)
                };
                let (power, layout) = {
                    let best = shared.best.lock().unwrap();
                    if best.1.is_empty() {
                        (None, None)
                    } else {
                        (Some(best.0), Some(layout_array(py, n, &best.1)))
                    }
                };
                match callback.call1((fraction, power, layout)) {
                    Ok(r) if matches!(r.extract::<bool>(), Ok(false)) => {
                        shared.cancel.store(true, Ordering::Relaxed);
                    }
                    Ok(_) => {}
                    Err(e) => {
                        shared.cancel.store(true, Ordering::Relaxed);
                        result = Err(e);
                    }
                }
            }
            if done {
                break;
            }
        }
        worker.join().expect("deep search worker panicked");
        result
    });
    callback_result?;

    let (_, mut placed) = shared.best.into_inner().unwrap();
    placed.sort_unstable();
    let power = problem.layout_power(&placed);
    let evaluations = shared.evaluations.into_inner();
    Ok((layout_array(py, n, &placed), power, evaluations))
}

#[pymodule]
fn local_search_rust_solver(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(solve_local_search, m)?)?;
    m.add_function(wrap_pyfunction!(solve_deep_search, m)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn random_problem(n: usize, seed: u64) -> Problem {
        let mut rng = Rng::new(seed);
        let mut d2 = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                if i != j && rng.unit() < 0.4 {
                    let d = 0.6 * rng.unit();
                    d2[i * n + j] = d * d;
                }
            }
        }
        Problem::new(d2, n)
    }

    #[test]
    fn swap_delta_matches_full_recomputation() {
        let p = random_problem(25, 3);
        let start: Vec<usize> = (0..9).map(|i| i * 2).collect();
        let mut state = State::new(&p, &start);
        let mut rng = Rng::new(11);
        for _ in 0..500 {
            let r = state.placed()[rng.below(state.k)];
            let a = state.free()[rng.below(p.n - state.k)];
            let d = state.swap_delta(r, a);
            let before = p.layout_power(state.placed());
            state.apply_swap(r, a, d);
            let after = p.layout_power(state.placed());
            assert!(
                (after - before - d).abs() < 1e-9,
                "r={r} a={a} d={d} true={} placed={:?}",
                after - before,
                state.placed()
            );
            assert!((state.power - after).abs() < 1e-8);
        }
    }

    #[test]
    fn local_search_reaches_a_true_one_swap_optimum() {
        for seed in 0..10 {
            let p = random_problem(24, seed);
            let start: Vec<usize> = (0..7).collect();
            let mut state = State::new(&p, &start);
            let mut evals = 0;
            state.local_search(&mut evals);
            let placed = state.placed().to_vec();
            let power = p.layout_power(&placed);
            for (q, _) in placed.iter().enumerate() {
                for a in (0..p.n).filter(|a| !placed.contains(a)) {
                    let mut other = placed.clone();
                    other[q] = a;
                    assert!(p.layout_power(&other) <= power + 1e-9);
                }
            }
        }
    }

    #[test]
    fn deep_search_is_never_worse_than_its_batch_phase_and_stops_early_when_converged() {
        let p = random_problem(30, 4);
        let (ls, _) = solve(&p, 9, DEEP_BATCH_RESTARTS, DEEP_BATCH_SWEEPS, 1 << 20, None);
        let shared = Shared {
            best: Mutex::new((f64::NEG_INFINITY, Vec::new())),
            evaluations: AtomicUsize::new(0),
            cancel: AtomicBool::new(false),
            done: AtomicBool::new(false),
        };
        let started = Instant::now();
        deep_search(&p, 9, Duration::from_secs(30), 0, &shared);
        assert!(started.elapsed() < Duration::from_secs(5));
        let (power, placed) = shared.best.into_inner().unwrap();
        assert_eq!(placed.len(), 9);
        assert!(power >= p.layout_power(&ls) - 1e-9);
    }

    #[test]
    fn result_is_never_worse_than_greedy() {
        for seed in 0..10 {
            let p = random_problem(30, seed);
            let mut evals = 0;
            let mut g = greedy(&p, 8, &mut evals);
            g.sort_unstable();
            let (placed, _) = solve(&p, 8, 2, 50, seed, None);
            assert_eq!(placed.len(), 8);
            assert!(p.layout_power(&placed) >= p.layout_power(&g) - 1e-9);
        }
    }
}
