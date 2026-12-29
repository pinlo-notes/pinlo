//! Command-line launch modes.
//!
//! Two of them, and both exist for a reason the product needs rather than for
//! developer convenience:
//!
//! - `--ambient` starts Pinlo with no main window. This is what autostart uses:
//!   an ambient notes layer that throws a window at you every time you log in is
//!   not ambient. It is also the exact state the plan's memory budget is about.
//! - `--measure <path> [--measure-seconds N]` samples the process against that
//!   budget and writes a JSON report, then exits. CI runs this; see
//!   `budget.rs` for why the app measures itself.
//! - `--seed-reminders N` creates N notes, each carrying a clock reminder due
//!   within the measurement window, before the scheduler starts. A `--measure`
//!   run with nothing in `reminders` would pass even if the scheduler cost
//!   something real once reminders existed — M4 exists to be measured with
//!   the thing it added actually running, the same reason M3 re-measured
//!   with the foreground watcher live rather than idle.
//! - `--seed-alarm` adds one alarm due two seconds in, so a
//!   `--measure` run spends almost all of its window *ringing* — the sound
//!   device open and a voice looping — and the report carries the cost of
//!   the audio path rather than of an idle scheduler.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, Runtime};

pub const AMBIENT_FLAG: &str = "--ambient";

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LaunchOptions {
    /// Start without the main window.
    pub ambient: bool,
    /// Write a budget report here, then exit.
    pub measure_to: Option<PathBuf>,
    pub measure_seconds: u64,
    /// Mirror the live surface report to this file.
    ///
    /// `desktop/spike/passthrough-harness.ps1` reads it to aim the cursor at a
    /// real note rectangle. Off unless asked for, and defaulted on in debug
    /// builds, because writing it twice a second is idle work and idle work is
    /// exactly what the budget check is watching for.
    pub diagnostics_to: Option<PathBuf>,
    /// How many notes-with-a-clock-reminder to create before measuring.
    pub seed_reminders: u32,
    /// Add one alarm that rings two seconds in.
    pub seed_alarm: bool,
}

/// Seconds sampled when `--measure-seconds` is not given.
pub const DEFAULT_MEASURE_SECONDS: u64 = 20;

impl LaunchOptions {
    pub fn from_args(args: impl IntoIterator<Item = String>) -> LaunchOptions {
        let mut options = LaunchOptions {
            measure_seconds: DEFAULT_MEASURE_SECONDS,
            ..Default::default()
        };
        let mut args = args.into_iter().peekable();

        while let Some(arg) = args.next() {
            match arg.as_str() {
                AMBIENT_FLAG => options.ambient = true,
                "--measure" => {
                    options.measure_to = args.next().map(PathBuf::from);
                    // Measuring means measuring the ambient state. Opening the
                    // main window would put WebView2 into a figure that claims
                    // not to include it.
                    options.ambient = true;
                }
                "--diagnostics" => options.diagnostics_to = args.next().map(PathBuf::from),
                "--measure-seconds" => {
                    if let Some(value) = args.next().and_then(|v| v.parse().ok()) {
                        options.measure_seconds = value;
                    }
                }
                "--seed-alarm" => options.seed_alarm = true,
                "--seed-reminders" => {
                    if let Some(value) = args.next().and_then(|v| v.parse().ok()) {
                        options.seed_reminders = value;
                    }
                }
                _ => {}
            }
        }

        options
    }
}

/// Creates `count` notes, each carrying a `Clock` reminder, before the
/// scheduler starts — so a `--measure` run exercises the scheduler with
/// something actually pending rather than measuring an empty `reminders`
/// table and calling that the cost of M4.
///
/// Due times are spread across the measurement window rather than piled at
/// the start, so more than one scheduler wake happens during a single run.
/// Must be called before [`crate::reminders::spawn`] — the scheduler reads
/// `next_reminder_due_at` once on its first loop and is otherwise only woken
/// by [`crate::reminders::Wake`], which nothing here signals.
pub fn seed_reminders<R: Runtime>(
    app: &AppHandle<R>,
    count: u32,
    measure_seconds: u64,
    alarm: bool,
) {
    use pinlo_core::model::now_ms;
    use pinlo_core::{NoteDraft, NoteStore, ReminderDraft, ReminderKind};

    let store = &app.state::<crate::AppState>().store;
    let now = now_ms();

    if alarm {
        let ringing = store
            .create_note(NoteDraft::simple("measurement alarm", ""))
            .and_then(|note| {
                store.create_reminder(
                    &note.id,
                    ReminderDraft {
                        kind: ReminderKind::Clock,
                        fire_at: now + 2_000,
                        rrule: None,
                        alert: Some(pinlo_core::AlertSettings::for_new_reminder()),
                    },
                )
            });
        if let Err(error) = ringing {
            eprintln!("could not seed the measurement alarm: {error}");
        }
    }

    if count == 0 {
        return;
    }

    let window_ms = i64::try_from(measure_seconds.max(1) * 1_000).unwrap_or(i64::MAX);

    for index in 0..i64::from(count) {
        let Ok(note) = store.create_note(NoteDraft::simple(
            format!("measurement reminder {index}"),
            "",
        )) else {
            continue;
        };
        let fire_at = now + (index + 1) * window_ms / (i64::from(count) + 1);
        // Notification-only, as every reminder was when this baseline was
        // first measured, so runs stay comparable. The ringing path
        // is measured on its own.
        let draft = ReminderDraft {
            kind: ReminderKind::Clock,
            fire_at,
            rrule: None,
            alert: Some(pinlo_core::AlertSettings {
                alert: pinlo_core::ReminderAlert::Notification,
                sound: pinlo_core::model::DEFAULT_SOUND.to_string(),
                snooze_minutes: pinlo_core::model::LEGACY_SNOOZE_MINUTES,
            }),
        };
        if let Err(error) = store.create_reminder(&note.id, draft) {
            eprintln!("could not seed a measurement reminder: {error}");
        }
    }
}

/// Shows the main window unless this is an ambient run, starts the diagnostics
/// mirror, and starts the budget measurement if one was asked for.
pub fn apply<R: Runtime>(
    app: &AppHandle<R>,
    options: &LaunchOptions,
    default_diagnostics: PathBuf,
) {
    if !options.ambient {
        crate::surfaces::show_main_window(app);
    }

    // Debug builds always write it: that is where `cargo tauri dev` runs, and
    // where the passthrough harness is pointed.
    let diagnostics = options.diagnostics_to.clone().or({
        if cfg!(debug_assertions) {
            Some(default_diagnostics)
        } else {
            None
        }
    });
    if let Some(path) = diagnostics {
        println!("surface report: {}", path.display());
        crate::surfaces::mirror_report(app, path);
    }

    let Some(path) = options.measure_to.clone() else {
        return;
    };
    let seconds = options.measure_seconds;
    let app = app.clone();

    std::thread::Builder::new()
        .name("pinlo-budget".into())
        .spawn(move || {
            let started = app.state::<crate::surfaces::SurfaceState>().is_running();
            let report = crate::budget::measure(seconds, started);
            match serde_json::to_string_pretty(&report) {
                Ok(json) => {
                    if let Err(error) = std::fs::write(&path, json) {
                        eprintln!("could not write the budget report: {error}");
                    }
                }
                Err(error) => eprintln!("could not serialise the budget report: {error}"),
            }

            println!(
                "budget: {:.1} MB private, {:.3}% CPU — {}",
                report.peak_private_mb,
                report.mean_cpu_percent_of_machine,
                if report.within_budget { "PASS" } else { "FAIL" }
            );
            for failure in &report.failures {
                println!("  {failure}");
            }

            // The exit code is the CI signal; the JSON is for the log.
            app.exit(if report.within_budget { 0 } else { 1 });
        })
        .ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> LaunchOptions {
        LaunchOptions::from_args(args.iter().map(|a| a.to_string()))
    }

    #[test]
    fn no_arguments_means_an_ordinary_launch_with_a_window() {
        let options = parse(&[]);
        assert!(!options.ambient);
        assert_eq!(options.measure_to, None);
    }

    #[test]
    fn ambient_suppresses_the_main_window() {
        assert!(parse(&["--ambient"]).ambient);
    }

    #[test]
    fn measuring_implies_ambient_so_the_figure_excludes_webview2() {
        // Otherwise the budget check would measure a state nobody sits in and
        // report a number that does not match what it claims to be measuring.
        let options = parse(&["--measure", "out.json"]);
        assert!(options.ambient);
        assert_eq!(options.measure_to, Some(PathBuf::from("out.json")));
    }

    #[test]
    fn the_sample_window_has_a_default_and_can_be_overridden() {
        assert_eq!(
            parse(&["--measure", "o.json"]).measure_seconds,
            DEFAULT_MEASURE_SECONDS
        );
        assert_eq!(
            parse(&["--measure", "o.json", "--measure-seconds", "45"]).measure_seconds,
            45
        );
    }

    #[test]
    fn a_nonsense_sample_window_falls_back_rather_than_measuring_for_zero_seconds() {
        assert_eq!(
            parse(&["--measure-seconds", "soon"]).measure_seconds,
            DEFAULT_MEASURE_SECONDS
        );
    }

    #[test]
    fn the_diagnostics_mirror_is_opt_in_and_takes_a_path() {
        assert_eq!(parse(&[]).diagnostics_to, None);
        assert_eq!(
            parse(&["--diagnostics", "report.json"]).diagnostics_to,
            Some(PathBuf::from("report.json"))
        );
    }

    #[test]
    fn seed_reminders_defaults_to_zero_and_can_be_set() {
        assert_eq!(parse(&[]).seed_reminders, 0);
        assert_eq!(parse(&["--seed-reminders", "5"]).seed_reminders, 5);
    }

    #[test]
    fn seed_alarm_is_off_unless_asked_for() {
        assert!(!parse(&[]).seed_alarm);
        assert!(parse(&["--measure", "out.json", "--seed-alarm"]).seed_alarm);
    }

    #[test]
    fn a_nonsense_seed_count_falls_back_to_zero() {
        assert_eq!(parse(&["--seed-reminders", "many"]).seed_reminders, 0);
    }

    #[test]
    fn unknown_arguments_are_ignored_rather_than_fatal() {
        // Windows hands a relaunched app arguments of its own, and the
        // single-instance plugin forwards whatever a second launch was given.
        let options = parse(&["--ambient", "/somewhere/else", "-ServerName:App.AppX"]);
        assert!(options.ambient);
    }
}
