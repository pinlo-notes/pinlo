//! Process memory and CPU, sampled by the app about itself.
//!
//! The plan makes `<150 MB RAM, <1% idle CPU` a release blocker and says it is
//! measured in CI from M2 onward. Measuring from *inside* the process rather
//! than with an external sampler is deliberate: the number then comes from the
//! same code on a developer's machine and on the runner, there is no race
//! between "the app started" and "the sampler attached", and the app can report
//! the exact ambient state being budgeted for rather than whatever happened to
//! be running.
//!
//! Memory is reported as **private bytes**, not working set. Working set counts
//! shared pages the process did not cause to exist; ADR 0001 argued the budget
//! on private bytes and this has to be the same number to be comparable.

use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::Result;

/// A single memory reading, in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MemoryUsage {
    /// Pages this process alone is responsible for. The budgeted figure.
    pub private_bytes: u64,
    /// Everything currently resident, shared pages included.
    pub working_set_bytes: u64,
}

impl MemoryUsage {
    pub fn private_mb(&self) -> f64 {
        self.private_bytes as f64 / (1024.0 * 1024.0)
    }

    pub fn working_set_mb(&self) -> f64 {
        self.working_set_bytes as f64 / (1024.0 * 1024.0)
    }
}

/// CPU used between two samples.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CpuUsage {
    /// Share of the whole machine, which is how the plan's `<1% idle` reads and
    /// how the M0 spike reported its headline 0.02%.
    pub percent_of_machine: f64,
    /// The same time as a share of one core. Reported alongside because the
    /// first figure shrinks as the core count grows, and a 20-core dev box
    /// would otherwise flatter the app against a 2-core runner.
    pub percent_of_one_core: f64,
}

/// What a measurement covers.
///
/// **Always measure the tree.** WebView2 is why: it puts its GPU, browser and
/// renderer processes in children, and the 354 MB that ADR 0001 was decided on
/// was almost entirely *outside* `pinlo-desktop.exe`. A budget check that
/// measured only this process would have reported 7 MB and passed, which is
/// precisely the mistake the check exists to prevent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// This process alone.
    Process,
    /// This process and every descendant of it.
    Tree,
}

/// Turns the OS's monotonic CPU-time counters into a rate.
pub struct CpuSampler {
    scope: Scope,
    cores: u32,
    last_cpu_nanos: u128,
    last_wall: Instant,
}

impl CpuSampler {
    pub fn new(scope: Scope) -> Result<Self> {
        Ok(Self {
            scope,
            cores: core_count(),
            last_cpu_nanos: cpu_nanos(scope)?,
            last_wall: Instant::now(),
        })
    }

    /// CPU used since the previous call. The first call after `new` covers the
    /// interval since construction, so a caller sleeps first and samples after.
    pub fn sample(&mut self) -> Result<CpuUsage> {
        let cpu = cpu_nanos(self.scope)?;
        Ok(self.advance(cpu))
    }

    /// The same, from a total the caller already has.
    ///
    /// [`sample_tree`] reads memory and CPU from one process snapshot; taking
    /// the snapshot twice per sample would make the measurement a measurable
    /// part of what it is measuring.
    pub fn advance(&mut self, cpu: u128) -> CpuUsage {
        let now = Instant::now();

        let elapsed = now.duration_since(self.last_wall).as_nanos();
        let used = cpu.saturating_sub(self.last_cpu_nanos);

        self.last_cpu_nanos = cpu;
        self.last_wall = now;

        usage_from(used, elapsed, self.cores)
    }
}

/// Memory and CPU for the whole process tree, from one snapshot.
#[derive(Debug, Clone, Copy)]
pub struct TreeSample {
    pub memory: MemoryUsage,
    pub cpu_nanos: u128,
    /// How many processes were in the tree. A budget report that says "1" is
    /// saying, checkably, that no WebView2 was running.
    pub process_count: usize,
}

/// One pass over the tree, reading both figures per process.
///
/// Enumerating processes on Windows means snapshotting *every* process on the
/// machine, which is not cheap. Reading memory and CPU from the same walk keeps
/// the sampler from showing up in its own numbers.
pub fn sample_tree() -> Result<TreeSample> {
    let pids = imp::tree_pids()?;
    let mut memory = MemoryUsage {
        private_bytes: 0,
        working_set_bytes: 0,
    };
    let mut cpu_nanos = 0u128;
    let mut counted = 0usize;

    for pid in pids {
        // A child that exits between the walk and the read is normal, not an
        // error: it contributes nothing either way.
        let Ok(usage) = imp::memory_usage_of(pid) else {
            continue;
        };
        memory.private_bytes += usage.private_bytes;
        memory.working_set_bytes += usage.working_set_bytes;
        cpu_nanos += imp::cpu_nanos_of(pid).unwrap_or(0);
        counted += 1;
    }

    Ok(TreeSample {
        memory,
        cpu_nanos,
        process_count: counted,
    })
}

/// Pure so the arithmetic — which is where a CPU figure usually goes wrong —
/// is testable without a process to measure.
fn usage_from(cpu_nanos: u128, elapsed_nanos: u128, cores: u32) -> CpuUsage {
    if elapsed_nanos == 0 {
        return CpuUsage {
            percent_of_machine: 0.0,
            percent_of_one_core: 0.0,
        };
    }
    let per_core = (cpu_nanos as f64 / elapsed_nanos as f64) * 100.0;
    CpuUsage {
        percent_of_machine: per_core / cores.max(1) as f64,
        percent_of_one_core: per_core,
    }
}

fn core_count() -> u32 {
    std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(1)
}

/// Memory right now, over `scope`.
pub fn memory_usage(scope: Scope) -> Result<MemoryUsage> {
    match scope {
        Scope::Process => imp::memory_usage(),
        Scope::Tree => {
            let mut total = MemoryUsage {
                private_bytes: 0,
                working_set_bytes: 0,
            };
            for pid in imp::tree_pids()? {
                // A child that exits between the enumeration and the read is
                // normal, not an error: it contributes nothing either way.
                if let Ok(usage) = imp::memory_usage_of(pid) {
                    total.private_bytes += usage.private_bytes;
                    total.working_set_bytes += usage.working_set_bytes;
                }
            }
            Ok(total)
        }
    }
}

/// Total CPU time burned so far, user + kernel, over `scope`.
pub fn cpu_nanos(scope: Scope) -> Result<u128> {
    match scope {
        Scope::Process => imp::process_cpu_nanos(),
        Scope::Tree => {
            let mut total = 0u128;
            for pid in imp::tree_pids()? {
                total += imp::cpu_nanos_of(pid).unwrap_or(0);
            }
            Ok(total)
        }
    }
}

/// Every process in this process's tree, itself included.
pub fn tree_pids() -> Result<Vec<u32>> {
    imp::tree_pids()
}

#[cfg(windows)]
mod imp {
    use super::MemoryUsage;
    use crate::{PlatformError, Result};

    use std::collections::{HashMap, HashSet};

    use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::{
        GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentProcessId, GetProcessTimes, OpenProcess,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
    };

    pub fn memory_usage() -> Result<MemoryUsage> {
        read_memory(unsafe { GetCurrentProcess() })
    }

    pub fn memory_usage_of(pid: u32) -> Result<MemoryUsage> {
        let handle = open(pid)?;
        let result = read_memory(handle);
        unsafe {
            let _ = CloseHandle(handle);
        }
        result
    }

    pub fn process_cpu_nanos() -> Result<u128> {
        read_cpu(unsafe { GetCurrentProcess() })
    }

    pub fn cpu_nanos_of(pid: u32) -> Result<u128> {
        let handle = open(pid)?;
        let result = read_cpu(handle);
        unsafe {
            let _ = CloseHandle(handle);
        }
        result
    }

    /// This process and every descendant.
    ///
    /// Walked from a single snapshot rather than queried per process, so a tree
    /// that is being rebuilt underneath us gives one consistent answer instead
    /// of a mixture of two.
    pub fn tree_pids() -> Result<Vec<u32>> {
        let me = unsafe { GetCurrentProcessId() };

        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }
            .map_err(|e| PlatformError::Failed(format!("CreateToolhelp32Snapshot: {e}")))?;

        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        unsafe {
            if Process32FirstW(snapshot, &mut entry).is_ok() {
                loop {
                    children
                        .entry(entry.th32ParentProcessID)
                        .or_default()
                        .push(entry.th32ProcessID);
                    if Process32NextW(snapshot, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snapshot);
        }

        // Breadth-first from us. `seen` guards against the cycle a recycled
        // parent pid can create, which would otherwise loop forever.
        let mut seen: HashSet<u32> = HashSet::from([me]);
        let mut pending = vec![me];
        let mut out = vec![me];

        while let Some(parent) = pending.pop() {
            for &child in children.get(&parent).into_iter().flatten() {
                if seen.insert(child) {
                    out.push(child);
                    pending.push(child);
                }
            }
        }

        Ok(out)
    }

    fn open(pid: u32) -> Result<HANDLE> {
        // VM_READ is what `GetProcessMemoryInfo` wants; LIMITED_INFORMATION is
        // enough for the rest and does not need elevation against our own
        // children.
        unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ,
                false,
                pid,
            )
        }
        .map_err(|e| PlatformError::Failed(format!("OpenProcess({pid}): {e}")))
    }

    fn read_memory(handle: HANDLE) -> Result<MemoryUsage> {
        let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
        let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;

        unsafe {
            GetProcessMemoryInfo(
                handle,
                &mut counters as *mut _ as *mut PROCESS_MEMORY_COUNTERS,
                size,
            )
        }
        .map_err(|e| PlatformError::Failed(format!("GetProcessMemoryInfo: {e}")))?;

        Ok(MemoryUsage {
            private_bytes: counters.PrivateUsage as u64,
            working_set_bytes: counters.WorkingSetSize as u64,
        })
    }

    fn read_cpu(handle: HANDLE) -> Result<u128> {
        let mut created = FILETIME::default();
        let mut exited = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();

        unsafe { GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user) }
            .map_err(|e| PlatformError::Failed(format!("GetProcessTimes: {e}")))?;

        // FILETIME counts 100-nanosecond intervals.
        Ok((filetime_ticks(kernel) + filetime_ticks(user)) * 100)
    }

    fn filetime_ticks(time: FILETIME) -> u128 {
        ((time.dwHighDateTime as u128) << 32) | time.dwLowDateTime as u128
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fully_busy_core_is_one_core_worth_however_many_the_machine_has() {
        let one_second = 1_000_000_000u128;
        let usage = usage_from(one_second, one_second, 8);

        assert!((usage.percent_of_one_core - 100.0).abs() < 0.001);
        assert!((usage.percent_of_machine - 12.5).abs() < 0.001);
    }

    #[test]
    fn an_idle_process_reads_as_zero_rather_than_as_noise() {
        assert_eq!(usage_from(0, 1_000_000_000, 4).percent_of_machine, 0.0);
    }

    #[test]
    fn a_zero_length_interval_is_zero_rather_than_a_division_by_zero() {
        let usage = usage_from(1_000, 0, 4);
        assert_eq!(usage.percent_of_machine, 0.0);
        assert_eq!(usage.percent_of_one_core, 0.0);
    }

    #[test]
    fn the_spike_figure_reproduces() {
        // M0 measured 0.02% of a 20-logical-core machine, which it reported as
        // roughly 0.39% of one core. The conversion is the thing being pinned.
        let usage = usage_from(4_000_000, 1_000_000_000, 20);
        assert!((usage.percent_of_machine - 0.02).abs() < 0.001);
        assert!((usage.percent_of_one_core - 0.4).abs() < 0.001);
    }

    #[test]
    fn this_process_can_report_its_own_memory() {
        let usage = memory_usage(Scope::Process).expect("memory should be readable");
        assert!(usage.private_bytes > 0);
        assert!(usage.private_mb() < 4096.0, "implausible: {usage:?}");
    }

    #[cfg(windows)]
    #[test]
    fn the_tree_starts_with_this_process_and_has_no_duplicates() {
        use std::collections::HashSet;

        let pids = tree_pids().expect("the process tree should be walkable");
        assert!(!pids.is_empty());
        assert_eq!(
            pids[0],
            std::process::id(),
            "we are the root of our own tree"
        );

        let unique: HashSet<u32> = pids.iter().copied().collect();
        assert_eq!(
            unique.len(),
            pids.len(),
            "a pid was counted twice: {pids:?}"
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_child_process_is_counted_in_the_tree_and_gone_once_it_exits() {
        // The whole reason `Scope::Tree` exists: WebView2's cost is in
        // children, so a budget check that missed them would have passed the
        // 354 MB build ADR 0001 was written to reject.
        let mut child = std::process::Command::new("cmd")
            .args(["/C", "ping -n 4 127.0.0.1 > NUL"])
            .spawn()
            .expect("a child process starts");

        let with_child = tree_pids().expect("tree");
        assert!(
            with_child.contains(&child.id()),
            "child {} missing from {with_child:?}",
            child.id()
        );

        let solo = memory_usage(Scope::Process).expect("own memory");
        let tree = memory_usage(Scope::Tree).expect("tree memory");
        assert!(
            tree.private_bytes > solo.private_bytes,
            "the tree must be larger than this process alone"
        );

        child.wait().expect("child exits");
        assert!(!tree_pids().expect("tree").contains(&child.id()));
    }

    #[test]
    fn cpu_time_only_ever_goes_up() {
        let first = cpu_nanos(Scope::Process).expect("cpu time should be readable");
        let mut spin = 0u64;
        for i in 0..2_000_000u64 {
            spin = spin.wrapping_add(i);
        }
        assert!(spin > 0);
        let second = cpu_nanos(Scope::Process).expect("cpu time should be readable");
        assert!(second >= first, "{second} < {first}");
    }

    #[test]
    fn a_sampler_turns_the_os_counters_into_a_finite_rate() {
        // Deliberately not asserting a ceiling: this measures the whole
        // process, and the test harness itself is running other tests on other
        // threads. The budget check runs against the ambient app, where that
        // is not true. What is asserted here is that the two figures stay in
        // step, which is the part that silently rots.
        let mut sampler = CpuSampler::new(Scope::Process).expect("sampler");
        std::thread::sleep(std::time::Duration::from_millis(60));
        let usage = sampler.sample().expect("sample");

        assert!(usage.percent_of_machine >= 0.0 && usage.percent_of_machine.is_finite());
        assert!(usage.percent_of_one_core >= usage.percent_of_machine);

        let cores = core_count() as f64;
        assert!(
            (usage.percent_of_one_core / cores - usage.percent_of_machine).abs() < 0.001,
            "the two figures disagree: {usage:?} over {cores} cores"
        );
    }
}
