//! Crash files. When Pinlo panics it writes a short report into its
//! data folder, and the next start offers to show it or copy it into an email.
//! Nothing is sent by Pinlo.
//!
//! A report must never hold note text. A panic's message can (slicing a string
//! in the wrong place quotes the whole string), so it is cut at the first
//! quoted part ([`redact`]). There is no backtrace: the shipped program has no
//! symbols, so it would name nothing. Crashes that are not panics (inside
//! Windows or the web view) leave no file.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

/// Unseen reports end in this; a seen one in [`SEEN`].
const EXTENSION: &str = ".txt";
const SEEN: &str = ".seen.txt";
/// How many reports are kept, newest first.
const KEPT: usize = 10;
/// The longest message a report carries, in characters.
const LONGEST: usize = 300;

/// Where the reports are, inside the data folder.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("crashes")
}

/// From now on a panic writes a report into `folder`, then goes on as before.
pub fn install(folder: PathBuf) {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let message = payload
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
            .unwrap_or("(no message)");
        let location = info
            .location()
            .map(|at| format!("{}:{}:{}", short_path(at.file()), at.line(), at.column()));
        let thread = std::thread::current();
        let now = chrono::Local::now();
        let text = report(
            &now.format("%Y-%m-%d %H:%M:%S %:z").to_string(),
            thread.name().unwrap_or("unnamed"),
            location.as_deref().unwrap_or("unknown"),
            message,
        );
        // Nothing here may panic or report an error: the program is going.
        let _ = std::fs::create_dir_all(&folder);
        let name = format!("crash-{}{EXTENSION}", now.timestamp_millis());
        let _ = std::fs::write(folder.join(name), text);
        before(info);
    }));
}

fn report(when: &str, thread: &str, location: &str, message: &str) -> String {
    let system = match pinlo_platform::osinfo::windows_build() {
        Some(build) => format!("Windows build {build} ({})", std::env::consts::ARCH),
        None => format!("{} ({})", std::env::consts::OS, std::env::consts::ARCH),
    };
    format!(
        "Pinlo crash report\r\n\r\n\
         Pinlo: {}\r\n\
         System: {system}\r\n\
         When: {when}\r\n\
         Thread: {thread}\r\n\
         Where: {location}\r\n\
         What: {}\r\n\r\n\
         This report holds no note text. Pinlo sends nothing; it goes only where you send it.\r\n",
        env!("CARGO_PKG_VERSION"),
        redact(message)
    )
}

/// The source file a panic came from, without the build machine's folders.
fn short_path(path: &str) -> &str {
    for mark in [
        ".cargo\\registry\\src\\",
        ".cargo/registry/src/",
        "rustc\\",
        "rustc/",
    ] {
        if let Some((_, rest)) = path.split_once(mark) {
            // Past the index's (or the compiler's commit) own folder.
            return rest.split_once(['\\', '/']).map_or(rest, |(_, file)| file);
        }
    }
    path
}

/// `message` up to its first quoted part, which may be the user's own words.
/// Only the names Rust's own messages put in backticks stay.
pub fn redact(message: &str) -> String {
    const NAMES: [&str; 8] = [
        "`Option::unwrap()`",
        "`Result::unwrap()`",
        "`Option::expect()`",
        "`Result::expect()`",
        "`None`",
        "`Err`",
        "`Ok`",
        "`Some`",
    ];
    let mut at = 0;
    let mut before = None;
    while let Some(next) = message[at..].chars().next() {
        if let Some(name) = NAMES.iter().find(|name| message[at..].starts_with(**name)) {
            at += name.len();
            before = Some('`');
            continue;
        }
        let after = message[at + next.len_utf8()..].chars().next();
        let apostrophe = next == '\''
            && before.is_some_and(char::is_alphabetic)
            && after.is_some_and(char::is_alphabetic);
        if matches!(next, '"' | '`' | '\'') && !apostrophe {
            break;
        }
        at += next.len_utf8();
        before = Some(next);
    }
    let kept: String = message[..at].chars().take(LONGEST).collect();
    if kept.len() == message.len() {
        kept
    } else {
        format!("{} [rest left out: it may hold note text]", kept.trim_end())
    }
}

/// A report not yet seen.
#[derive(Debug, PartialEq, Serialize)]
pub struct CrashReport {
    pub path: String,
    pub text: String,
}

/// Every report in `folder`, newest first (the name is the time, in digits of
/// one length for some 250 years).
fn reports(folder: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("crash-") && name.ends_with(EXTENSION))
        })
        .collect();
    found.sort();
    found.reverse();
    found
}

fn is_seen(path: &Path) -> bool {
    path.to_string_lossy().ends_with(SEEN)
}

/// The newest report nobody has been told about.
pub fn pending(folder: &Path) -> Option<CrashReport> {
    let path = reports(folder).into_iter().find(|path| !is_seen(path))?;
    Some(CrashReport {
        text: std::fs::read_to_string(&path).ok()?,
        path: path.display().to_string(),
    })
}

/// Marks every report seen and drops all but the newest few.
pub fn mark_seen(folder: &Path) -> std::io::Result<()> {
    for (index, path) in reports(folder).into_iter().enumerate() {
        if index >= KEPT {
            std::fs::remove_file(&path)?;
        } else if !is_seen(&path) {
            let text = path.to_string_lossy();
            let stem = text.strip_suffix(EXTENSION).unwrap_or(&text);
            std::fs::rename(&path, format!("{stem}{SEEN}"))?;
        }
    }
    Ok(())
}

fn folder_of<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| folder(&dir))
}

/// The newest unseen crash report, for the notice on the next start.
#[tauri::command]
pub fn crash_report<R: Runtime>(app: AppHandle<R>) -> Option<CrashReport> {
    pending(&folder_of(&app)?)
}

#[tauri::command]
pub fn dismiss_crash_report<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let Some(folder) = folder_of(&app) else {
        return Ok(());
    };
    mark_seen(&folder).map_err(|_| "Pinlo couldn't put the report away.".to_string())
}

#[cfg(test)]
mod tests {
    use super::{install, mark_seen, pending, redact, report, short_path, KEPT};

    /// The panic hook is the whole process's: while one test has it set, no
    /// other test here may panic on purpose, or its report is found instead.
    static PANICS: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("pinlo-crash-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_message_never_carries_what_was_quoted() {
        // The one that would: slicing a note's text in the middle of a letter.
        let note = "my secret \"plan\" café";
        let _alone = PANICS.lock().unwrap_or_else(|e| e.into_inner());
        let sliced = std::panic::catch_unwind(|| note[..note.len() - 1].to_string());
        let payload = sliced.expect_err("a panic");
        let message = payload.downcast_ref::<String>().expect("a message");
        assert!(message.contains("secret"), "{message}");
        assert!(!redact(message).contains("secret"), "{}", redact(message));

        for message in [
            r#"called `Result::unwrap()` on an `Err` value: Custom { error: "secret" }"#,
            "bad tag 'secret' here",
            "it is inside 'é' of `secret`",
            "unknown paper: `secret`",
        ] {
            let kept = redact(message);
            assert!(!kept.contains("secret") && !kept.contains('é'), "{kept}");
            assert!(
                kept.ends_with("[rest left out: it may hold note text]"),
                "{kept}"
            );
        }
    }

    #[test]
    fn a_message_without_quotes_stays_whole() {
        for message in [
            "index out of bounds: the len is 3 but the index is 7",
            "called `Option::unwrap()` on a `None` value",
            "the window wasn't there",
        ] {
            assert_eq!(redact(message), message);
        }
        assert!(redact(&"a".repeat(2000)).len() < 400);
    }

    #[test]
    fn a_report_says_what_where_and_which_pinlo() {
        let text = report(
            "2026-12-13 01:00:00 +05:00",
            "main",
            "src\\x.rs:1:2",
            "boom",
        );
        for line in [
            "Pinlo crash report",
            concat!("Pinlo: ", env!("CARGO_PKG_VERSION")),
            "Where: src\\x.rs:1:2",
            "What: boom",
        ] {
            assert!(text.contains(line), "{line} in {text}");
        }
    }

    #[test]
    fn a_path_loses_the_build_machine() {
        assert_eq!(
            short_path(r"C:\Users\a\.cargo\registry\src\index.crates.io-1\tao-0.3\src\x.rs"),
            r"tao-0.3\src\x.rs"
        );
        assert_eq!(
            short_path("/rustc/abc123/library/core/src/x.rs"),
            "library/core/src/x.rs"
        );
        assert_eq!(
            short_path(r"desktop\src-tauri\src\lib.rs"),
            r"desktop\src-tauri\src\lib.rs"
        );
    }

    #[test]
    fn a_panic_leaves_a_report_that_is_offered_once() {
        let _alone = PANICS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = scratch("hook");
        install(dir.clone());
        let caught = std::thread::spawn(|| panic!("the worker gave up")).join();
        // Back to the default for the other tests.
        let _ = std::panic::take_hook();
        assert!(caught.is_err());

        let found = pending(&dir).expect("a report");
        assert!(
            found.text.contains("What: the worker gave up"),
            "{}",
            found.text
        );
        assert!(found.text.contains("crash.rs:"), "{}", found.text);
        mark_seen(&dir).unwrap();
        assert_eq!(pending(&dir), None);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "kept, seen");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_the_newest_reports_are_kept_and_the_newest_is_offered() {
        let dir = scratch("kept");
        for n in 100..115 {
            std::fs::write(dir.join(format!("crash-{n}.txt")), n.to_string()).unwrap();
        }
        std::fs::write(dir.join("notes.txt"), "not a report").unwrap();
        assert_eq!(pending(&dir).unwrap().text, "114");
        mark_seen(&dir).unwrap();
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), KEPT + 1);
        assert!(dir.join("crash-105.seen.txt").exists());
        assert!(!dir.join("crash-104.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
