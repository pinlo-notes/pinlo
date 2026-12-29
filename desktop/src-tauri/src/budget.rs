//! The performance budget, measured by the app about itself.
//!
//! The plan makes `<150 MB RAM, <1% idle CPU` release-blocking and says it is
//! measured in CI from M2 onward. ADR 0001 exists specifically so that number
//! stays real, so a failing measurement is a blocker rather than a warning —
//! which means the measurement has to be something CI can actually run.
//!
//! The app measures itself in an **ambient** run: the native overlay and drawer
//! up, no main window, no WebView2 anywhere. That is the state a user leaves
//! running for hours, and it is the state the budget is about. A run with the
//! editor open is a different, larger number and is not what is being claimed.

use std::time::{Duration, Instant};

use pinlo_platform::metrics::{sample_tree, CpuSampler, CpuUsage, Scope};
use serde::{Deserialize, Serialize};

/// The plan's budget, as numbers rather than prose.
pub const MEMORY_BUDGET_MB: f64 = 150.0;
pub const CPU_BUDGET_PERCENT: f64 = 1.0;

/// Settling time before the first sample.
///
/// Startup allocates the overlay's bitmap, opens SQLite and reads the note
/// list; measuring during that measures the startup transient, not the idle
/// state being budgeted for.
pub const SETTLE: Duration = Duration::from_secs(3);

/// Gap between samples.
///
/// One second rather than the obvious 100 ms: each sample snapshots every
/// process on the machine to find our children, which is the single most
/// expensive thing the measurement does. Sampling faster would put the
/// measurement into its own result.
pub const SAMPLE_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BudgetReport {
    pub sampled_seconds: u64,
    pub samples: usize,
    pub peak_private_mb: f64,
    pub peak_working_set_mb: f64,
    /// Whether the overlay and the drawer were actually running. A budget met
    /// with no surfaces up is not the budget this report claims to check.
    pub surfaces_started: bool,
    /// Processes in the tree at its widest. **1 means no WebView2 was
    /// running**, which is the claim ADR 0001 rests on and the one thing a
    /// memory figure alone cannot show.
    pub peak_process_count: usize,
    pub mean_cpu_percent_of_machine: f64,
    pub peak_cpu_percent_of_machine: f64,
    pub mean_cpu_percent_of_one_core: f64,
    pub memory_budget_mb: f64,
    pub cpu_budget_percent: f64,
    pub within_budget: bool,
    /// Why it failed, if it did. Present so CI's failure message says what went
    /// wrong rather than only that something did.
    pub failures: Vec<String>,
}

/// Samples this process for `seconds` and judges it against the budget.
pub fn measure(seconds: u64, surfaces_started: bool) -> BudgetReport {
    std::thread::sleep(SETTLE);

    // The tree, not this process: WebView2 keeps its cost in children, and a
    // figure that missed them would have passed the 354 MB build ADR 0001 was
    // written to reject.
    let mut sampler = CpuSampler::new(Scope::Tree).ok();
    let mut peak_private = 0.0f64;
    let mut peak_working_set = 0.0f64;
    let mut peak_processes = 0usize;
    let mut cpu_samples: Vec<CpuUsage> = Vec::new();

    let deadline = Instant::now() + Duration::from_secs(seconds.max(1));
    while Instant::now() < deadline {
        std::thread::sleep(SAMPLE_INTERVAL);

        let Ok(sample) = sample_tree() else { continue };
        peak_private = peak_private.max(sample.memory.private_mb());
        peak_working_set = peak_working_set.max(sample.memory.working_set_mb());
        peak_processes = peak_processes.max(sample.process_count);

        if let Some(sampler) = sampler.as_mut() {
            cpu_samples.push(sampler.advance(sample.cpu_nanos));
        }
    }

    judge(
        seconds,
        peak_private,
        peak_working_set,
        peak_processes,
        surfaces_started,
        &cpu_samples,
    )
}

/// Pure, so the pass/fail rule is testable without waiting 30 seconds for a
/// real measurement.
pub fn judge(
    seconds: u64,
    peak_private_mb: f64,
    peak_working_set_mb: f64,
    peak_process_count: usize,
    surfaces_started: bool,
    cpu: &[CpuUsage],
) -> BudgetReport {
    let mean_machine = mean(cpu.iter().map(|c| c.percent_of_machine));
    let peak_machine = cpu
        .iter()
        .map(|c| c.percent_of_machine)
        .fold(0.0f64, f64::max);
    let mean_core = mean(cpu.iter().map(|c| c.percent_of_one_core));

    let mut failures = Vec::new();
    if peak_private_mb > MEMORY_BUDGET_MB {
        failures.push(format!(
            "peak private memory {peak_private_mb:.1} MB exceeds the {MEMORY_BUDGET_MB:.0} MB budget"
        ));
    }
    // The mean rather than the peak: a single sample catching a repaint is not
    // an idle-CPU problem, and a budget that fails on one is a budget nobody
    // will keep.
    if mean_machine > CPU_BUDGET_PERCENT {
        failures.push(format!(
            "mean idle CPU {mean_machine:.3}% exceeds the {CPU_BUDGET_PERCENT:.0}% budget"
        ));
    }
    if cpu.is_empty() {
        failures.push("no CPU samples were taken".into());
    }
    if !surfaces_started {
        failures.push(
            "the native surfaces did not start, so this is not a measurement of the ambient state"
                .into(),
        );
    }

    BudgetReport {
        sampled_seconds: seconds,
        samples: cpu.len(),
        peak_private_mb,
        peak_working_set_mb,
        peak_process_count,
        surfaces_started,
        mean_cpu_percent_of_machine: mean_machine,
        peak_cpu_percent_of_machine: peak_machine,
        mean_cpu_percent_of_one_core: mean_core,
        memory_budget_mb: MEMORY_BUDGET_MB,
        cpu_budget_percent: CPU_BUDGET_PERCENT,
        within_budget: failures.is_empty(),
        failures,
    }
}

fn mean(values: impl Iterator<Item = f64>) -> f64 {
    let mut count = 0usize;
    let mut total = 0.0;
    for value in values {
        total += value;
        count += 1;
    }
    if count == 0 {
        0.0
    } else {
        total / count as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cpu(percent: f64) -> CpuUsage {
        CpuUsage {
            percent_of_machine: percent,
            percent_of_one_core: percent * 8.0,
        }
    }

    #[test]
    fn the_m0_shape_of_a_native_ambient_run_passes() {
        // What ADR 0001 predicted: the Rust half was 7 MB, plus the overlay's
        // own bitmap. Nowhere near WebView2's 354 MB.
        let report = judge(30, 48.0, 60.0, 1, true, &[cpu(0.02), cpu(0.01), cpu(0.03)]);
        assert!(report.within_budget, "{:?}", report.failures);
    }

    #[test]
    fn the_webview_overlay_m0_actually_measured_would_fail() {
        // 354 MB private is the figure in the M0 spike report. The budget check
        // has to reject it, or ADR 0001 was decided for nothing.
        let report = judge(30, 354.3, 700.6, 10, true, &[cpu(0.02)]);
        assert!(!report.within_budget);
        assert!(report.failures[0].contains("354"), "{:?}", report.failures);
    }

    #[test]
    fn a_busy_idle_loop_fails_on_cpu_even_with_memory_to_spare() {
        let report = judge(30, 20.0, 30.0, 1, true, &[cpu(2.5), cpu(3.0)]);
        assert!(!report.within_budget);
        assert!(report.failures.iter().any(|f| f.contains("idle CPU")));
    }

    #[test]
    fn one_spike_does_not_fail_a_run_that_is_idle_on_average() {
        // A repaint caught by a single sample is not an idle-CPU problem.
        let mut samples = vec![cpu(4.0)];
        samples.extend(std::iter::repeat_n(cpu(0.02), 19));

        let report = judge(30, 20.0, 30.0, 1, true, &samples);
        assert!(report.within_budget, "{:?}", report.failures);
        assert!(report.peak_cpu_percent_of_machine > CPU_BUDGET_PERCENT);
    }

    #[test]
    fn a_run_that_sampled_nothing_fails_rather_than_reporting_a_perfect_zero() {
        // Otherwise a measurement harness that silently did not run reads as
        // the best result the project has ever had.
        let report = judge(30, 20.0, 30.0, 1, true, &[]);
        assert!(!report.within_budget);
        assert!(report.failures.iter().any(|f| f.contains("no CPU samples")));
    }

    #[test]
    fn a_run_where_the_surfaces_never_started_fails_however_good_the_numbers() {
        // Otherwise a runner that cannot create windows reports the best
        // figures the project has ever seen, for an app with nothing on
        // screen, and the check quietly stops checking anything.
        let report = judge(30, 12.0, 20.0, 1, false, &[cpu(0.01)]);
        assert!(!report.within_budget);
        assert!(
            report.failures.iter().any(|f| f.contains("did not start")),
            "{:?}",
            report.failures
        );
    }

    #[test]
    fn the_budget_numbers_are_the_ones_plan_md_states() {
        assert_eq!(MEMORY_BUDGET_MB, 150.0);
        assert_eq!(CPU_BUDGET_PERCENT, 1.0);
    }
}
