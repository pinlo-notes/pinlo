//! Folder sync, scheduled.
//!
//! `pinlo_core::sync::sync_folder` is a pure function of a store and a
//! directory; everything here is *when* to call it — watch the configured
//! folder for external changes (another sync client writing into it) with
//! the `notify` crate, wake immediately when a command changes something
//! locally, and fall back to a periodic pass regardless, since not every
//! cloud-sync client's own writes are guaranteed to raise a filesystem event
//! a watcher sees (a network-mounted Drive folder is the motivating case).
//!
//! Same shape as `reminders.rs`'s sleep-until-woken thread, and the same
//! reason: idle CPU is a budget line, so this is a condvar wait, not a loop
//! with no sleep in it.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use notify::{recommended_watcher, RecursiveMode, Watcher};
use pinlo_core::NoteStore;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::AppState;

/// Emitted after a pass that actually changed something (wrote, imported, or
/// updated a note, or flagged a conflict), so an open window reloads its note
/// list rather than showing content a background sync just moved past.
pub const SYNCED_EVENT: &str = "pinlo://sync-changed";

/// Emitted after every pass, background or Sync now, so Settings → Folder
/// sync shows the last result.
pub const SYNC_STATUS_EVENT: &str = "pinlo://sync-status";

/// The last pass's result, for the card: a failed background pass used to
/// go only to `eprintln!`, and the card said "Syncing" over a folder that
/// could not be reached.
#[derive(Default)]
pub struct SyncStatus(Mutex<SyncStatusView>);

#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct SyncStatusView {
    pub last_ok_at: Option<i64>,
    pub last_error: Option<String>,
    /// Files the last pass couldn't read as a note.
    pub skipped: Vec<String>,
    /// Conflict copies in the folder, waiting for the user to look at them.
    pub conflict_copies: Vec<ConflictCopy>,
}

/// One conflict copy as the card names it: the note it holds and
/// when it was made, not only a file name with an id and a timestamp in it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ConflictCopy {
    /// The file's name in the sync folder, for Show in folder.
    pub file: String,
    /// The note's title from the copy's front matter, or else the file name
    /// without its id and conflict suffix.
    pub title: String,
    /// When the copy was made, from its name (Pinlo's milliseconds,
    /// Syncthing's date and time) or else the file's modified time.
    pub made_at: Option<i64>,
}

/// Records a pass's result and tells an open Settings page.
pub fn record<R: Runtime>(
    app: &AppHandle<R>,
    folder: &Path,
    result: &pinlo_core::Result<pinlo_core::sync::SyncReport>,
) {
    let Some(status) = app.try_state::<SyncStatus>() else {
        return;
    };
    {
        let mut view = status.0.lock().unwrap_or_else(|e| e.into_inner());
        match result {
            Ok(report) => {
                view.last_ok_at = Some(pinlo_core::model::now_ms());
                view.last_error = None;
                view.skipped = report.skipped.clone();
            }
            Err(error) => view.last_error = Some(sync_failure_words(folder, error)),
        }
        view.conflict_copies = conflict_copies(folder);
    }
    let _ = app.emit(SYNC_STATUS_EVENT, ());
}

fn sync_failure_words(folder: &Path, error: &pinlo_core::Error) -> String {
    if let pinlo_core::Error::Io(e) = error {
        if let Some(words) = crate::folder_access::blocked_words(folder, e) {
            return words;
        }
    }
    match error {
        pinlo_core::Error::SyncFolderMissing(_) => format!(
            "The folder {} can't be reached. Plug the drive in, or choose another folder.",
            folder.display()
        ),
        pinlo_core::Error::Io(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            format!("Pinlo isn't allowed to write to {}.", folder.display())
        }
        other => format!("The last sync didn't finish ({other})."),
    }
}

/// The folder's conflict copies, each lost edit once: Pinlo's copy and
/// Syncthing's of the same clash can hold the same bytes, and the
/// second says nothing the first doesn't.
fn conflict_copies(folder: &Path) -> Vec<ConflictCopy> {
    let mut names: Vec<String> = std::fs::read_dir(folder)
        .map(|entries| {
            entries
                .flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|name| pinlo_core::sync::is_conflict_copy(name))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    let mut seen: Vec<Vec<u8>> = Vec::new();
    let mut copies = Vec::new();
    for name in names {
        let path = folder.join(&name);
        let bytes = std::fs::read(&path).unwrap_or_default();
        if !bytes.is_empty() && seen.contains(&bytes) {
            continue;
        }
        let title = std::str::from_utf8(&bytes)
            .ok()
            .and_then(|text| pinlo_core::export::markdown_to_import(text).ok())
            .map(|note| note.front_matter.title.trim().to_string())
            .filter(|title| !title.is_empty())
            .unwrap_or_else(|| title_from_name(&name));
        let made_at = made_at_from_name(&name).or_else(|| {
            std::fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
        });
        seen.push(bytes);
        copies.push(ConflictCopy {
            file: name,
            title,
            made_at,
        });
    }
    copies
}

/// The note file's name a conflict copy was made from: everything before
/// Pinlo's `.conflict-` or Syncthing's `.sync-conflict-`, `.md` dropped.
fn stem_of_copy(name: &str) -> &str {
    let name = name.strip_suffix(".md").unwrap_or(name);
    name.find(".sync-conflict-")
        .or_else(|| name.find(".conflict-"))
        .map_or(name, |at| &name[..at])
}

/// `welcome-to-pinlo-60b7c299.conflict-…md` → "welcome to pinlo": the stem
/// without the note id's eight hex characters, dashes as spaces.
fn title_from_name(name: &str) -> String {
    let stem = stem_of_copy(name);
    let stem = match stem.rsplit_once('-') {
        Some((rest, id))
            if !rest.is_empty() && id.len() == 8 && id.chars().all(|c| c.is_ascii_hexdigit()) =>
        {
            rest
        }
        _ => stem,
    };
    stem.replace('-', " ")
}

/// When a copy was made, from its name: Pinlo writes the milliseconds last
/// (`.conflict-<device>-<ms>.md`), Syncthing the local date and time
/// (`.sync-conflict-<yyyymmdd>-<hhmmss>-<device>.md`).
fn made_at_from_name(name: &str) -> Option<i64> {
    use chrono::{Local, NaiveDateTime, TimeZone};
    let name = name.strip_suffix(".md")?;
    if let Some(at) = name.find(".sync-conflict-") {
        let rest = &name[at + ".sync-conflict-".len()..];
        let when = NaiveDateTime::parse_from_str(rest.get(..15)?, "%Y%m%d-%H%M%S").ok()?;
        return Local
            .from_local_datetime(&when)
            .earliest()
            .map(|t| t.timestamp_millis());
    }
    let at = name.find(".conflict-")?;
    let ms = name[at..].rsplit_once('-')?.1;
    ms.parse::<i64>().ok().filter(|ms| *ms > 0)
}

/// Settings → Folder sync's Show in folder: Explorer on the sync
/// folder with that conflict copy selected. Only a conflict copy's bare file
/// name in the configured folder, so the page can't point it anywhere else.
#[tauri::command]
pub fn show_conflict_copy<R: Runtime>(app: AppHandle<R>, file: String) -> Result<(), String> {
    let folder = configured_folder(&app).ok_or_else(|| "Folder sync is off.".to_string())?;
    let bare = Path::new(&file).file_name().and_then(|n| n.to_str()) == Some(file.as_str());
    if !bare || !pinlo_core::sync::is_conflict_copy(&file) {
        return Err("That isn't a conflict copy in the sync folder.".to_string());
    }
    pinlo_platform::apps::reveal_file(&folder.join(&file))
}

/// What Settings → Folder sync shows under the folder.
#[tauri::command]
pub fn sync_status<R: Runtime>(app: AppHandle<R>) -> SyncStatusView {
    let mut view = app
        .try_state::<SyncStatus>()
        .map(|status| status.0.lock().unwrap_or_else(|e| e.into_inner()).clone())
        .unwrap_or_default();
    if let Some(folder) = configured_folder(&app) {
        view.conflict_copies = conflict_copies(&folder);
    }
    view
}

/// Re-checked even with no folder configured, and re-run even between
/// filesystem events, so a sync client whose writes this platform's watcher
/// misses is still caught within a bounded time. Cheap: a configured folder's
/// pass with nothing to do is a handful of file-existence checks; an
/// unconfigured one is a single settings read.
const FALLBACK_INTERVAL: Duration = Duration::from_secs(30);

/// A watcher tends to fire several events for one save (a temp file, then a
/// rename) — this collects them into one sync pass instead of racing a
/// half-written file.
const DEBOUNCE: Duration = Duration::from_millis(400);

/// Signalled by `set_sync_folder` and by the filesystem watcher, so the sync
/// thread wakes immediately instead of waiting out [`FALLBACK_INTERVAL`].
#[derive(Default)]
pub struct Wake {
    generation: Mutex<u64>,
    condvar: Condvar,
}

impl Wake {
    pub fn notify(&self) {
        let mut guard = self.generation.lock().unwrap_or_else(|e| e.into_inner());
        *guard = guard.wrapping_add(1);
        self.condvar.notify_one();
    }
}

pub fn spawn<R: Runtime>(app: AppHandle<R>, wake: Arc<Wake>) {
    thread::Builder::new()
        .name("pinlo-sync".into())
        .spawn(move || {
            let mut watching: Option<PathBuf> = None;
            // Kept alive for as long as it should be watching; dropping it
            // stops the watch, which is exactly what a folder change or a
            // sync being turned off should do.
            let mut _watcher: Option<notify::RecommendedWatcher> = None;

            loop {
                let folder = configured_folder(&app);

                if folder != watching {
                    _watcher = folder.as_ref().and_then(|f| build_watcher(f, wake.clone()));
                    watching = folder.clone();
                }

                if let Some(folder) = &folder {
                    run_pass(&app, folder);
                }

                let guard = wake.generation.lock().unwrap_or_else(|e| e.into_inner());
                let _ = wake
                    .condvar
                    .wait_timeout(guard, FALLBACK_INTERVAL)
                    .unwrap_or_else(|e| e.into_inner());
                // Let a burst of filesystem events (temp file, then rename)
                // settle before reading anything.
                thread::sleep(DEBOUNCE);
            }
        })
        .ok();
}

fn configured_folder<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let path = app
        .state::<AppState>()
        .store
        .get_setting(pinlo_core::store::settings::SYNC_FOLDER)
        .ok()
        .flatten()?;
    if path.is_empty() {
        None
    } else {
        Some(PathBuf::from(path))
    }
}

fn build_watcher(folder: &Path, wake: Arc<Wake>) -> Option<notify::RecommendedWatcher> {
    let mut watcher = recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_ok() {
            wake.notify();
        }
    })
    .ok()?;
    // Non-recursive: sync folders are flat, one file per note.
    watcher.watch(folder, RecursiveMode::NonRecursive).ok()?;
    Some(watcher)
}

fn run_pass<R: Runtime>(app: &AppHandle<R>, folder: &Path) {
    let images = crate::images::images_dir(app);
    let result = pinlo_core::sync::sync_folder_with_pictures(
        &app.state::<AppState>().store,
        folder,
        Some(&images),
    );
    record(app, folder, &result);
    let report = match result {
        Ok(report) => report,
        Err(error) => {
            eprintln!("sync pass failed: {error}");
            return;
        }
    };

    let changed = report.written > 0 || report.imported_new > 0 || report.updated_local > 0;
    if changed || !report.conflicts.is_empty() {
        let _ = app.emit(SYNCED_EVENT, &report);
        crate::surfaces::board_may_have_changed(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pinlo_core::model::NoteDraft;
    use pinlo_core::SqliteStore;

    fn temp_folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pinlo-sync-copies-{tag}-{}-{}",
            std::process::id(),
            pinlo_core::model::now_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A note file as a sync pass writes it.
    fn note_file(dir: &Path, title: &str) -> String {
        let store = SqliteStore::open(dir.join("store.db")).expect("store");
        let note = store
            .create_note(NoteDraft::simple(title, "a lost edit"))
            .expect("note");
        pinlo_core::export::note_to_markdown(&note, &[])
    }

    /// Pinlo's copy and Syncthing's of one clash, byte for byte the same, are
    /// one lost edit; a copy that differs is listed as well.
    #[test]
    fn one_lost_edit_is_listed_once() {
        let dir = temp_folder("dedupe");
        let text = note_file(&dir, "Welcome to Pinlo");
        let pinlo = "welcome-to-pinlo-60b7c299.conflict-f6e920ae-1795700080481.md";
        let syncthing = "welcome-to-pinlo-60b7c299.sync-conflict-20261127-101500-ABCDEFG.md";
        let other = "plan-1234abcd.conflict-dev-1795700000000.md";
        std::fs::write(dir.join(pinlo), &text).unwrap();
        std::fs::write(dir.join(syncthing), &text).unwrap();
        std::fs::write(dir.join(other), "no front matter").unwrap();
        std::fs::write(dir.join("welcome-to-pinlo-60b7c299.md"), &text).unwrap();

        let copies = conflict_copies(&dir);
        let files: Vec<&str> = copies.iter().map(|c| c.file.as_str()).collect();
        assert_eq!(
            files,
            vec![other, pinlo],
            "sorted, Syncthing's twin left out"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The title comes from the copy's front matter; a copy without one is
    /// named from its file, id and suffix dropped.
    #[test]
    fn a_copy_is_named_by_its_notes_title() {
        let dir = temp_folder("titles");
        std::fs::write(
            dir.join("welcome-to-pinlo-60b7c299.conflict-f6e920ae-1795700080481.md"),
            note_file(&dir, "Welcome to Pinlo"),
        )
        .unwrap();
        std::fs::write(
            dir.join("shopping-list-1234abcd.sync-conflict-20261127-101500-ABCDEFG.md"),
            "plain text",
        )
        .unwrap();
        let copies = conflict_copies(&dir);
        let titles: Vec<&str> = copies.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(titles, vec!["shopping list", "Welcome to Pinlo"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_name_without_an_id_keeps_its_whole_stem() {
        assert_eq!(title_from_name("notes.conflict-dev-1.md"), "notes");
        assert_eq!(
            title_from_name("road-trip-ideas.sync-conflict-20261127-101500-ABC.md"),
            "road trip ideas"
        );
    }

    /// When the copy was made, read from either naming.
    #[test]
    fn when_a_copy_was_made_is_read_from_its_name() {
        use chrono::{Local, TimeZone};
        assert_eq!(
            made_at_from_name("welcome-60b7c299.conflict-f6e920ae-1795700080481.md"),
            Some(1_795_700_080_481)
        );
        let expected = Local
            .with_ymd_and_hms(2026, 11, 27, 10, 15, 0)
            .earliest()
            .unwrap()
            .timestamp_millis();
        assert_eq!(
            made_at_from_name("a-1234abcd.sync-conflict-20261127-101500-ABCDEFG.md"),
            Some(expected)
        );
        assert_eq!(made_at_from_name("a.conflict-dev-soon.md"), None);
    }
}
