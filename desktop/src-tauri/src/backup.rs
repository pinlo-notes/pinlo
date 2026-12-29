//! Backups, scheduled.
//!
//! `pinlo_core::backup` writes and restores a `.pinlobackup`; everything here
//! is *when* and *where*: a thread that backs up once a day when something
//! changed, the folder (unless the user chose one, Documents\Pinlo Backups for
//! the shipped Pinlo and the data folder for any other build: [`default_folder`]),
//! the last result, and the commands Settings → Backup calls.
//!
//! The state lives in `backup.json` in the data folder, **not** in the
//! database: a backup must never change what the next one compares against,
//! and a restore must not bring back an old folder or an old result.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use pinlo_core::backup::{self, BackupKind, BackupOutcome, Manifest};
use pinlo_core::model::now_ms;
use pinlo_core::NoteStore;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::AppState;

/// Emitted after anything the card shows changed (a backup made or failed,
/// a setting), so an open Settings page reads the status again.
pub const BACKUP_EVENT: &str = "pinlo://backup-changed";

const STATE_FILE: &str = "backup.json";
/// Start-up has enough to do: the first check waits a little.
const FIRST_CHECK: Duration = Duration::from_secs(90);
const CHECK_EVERY: Duration = Duration::from_secs(60 * 60);
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// Failing this long, the user is told once, by a notification.
const WARN_AFTER_MS: i64 = 3 * DAY_MS;

/// The shipped Pinlo's default folder, in Documents: outside the
/// app's data folder, so it survives an uninstall, and inside OneDrive when
/// Documents is.
pub const DOCUMENTS_FOLDER: &str = "Pinlo Backups";

/// `tauri.conf.json` as the release is built from it. A build that changes
/// the identifier with `TAURI_CONFIG` still holds this text: only the merged
/// config reaches `app.config()`.
const SHIPPED_CONFIG: &str = include_str!("../tauri.conf.json");

/// The shipped Pinlo's identifier: the one `tauri.conf.json` gives.
pub fn shipped_identifier() -> String {
    serde_json::from_str::<serde_json::Value>(SHIPPED_CONFIG)
        .ok()
        .and_then(|config| config["identifier"].as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// Where backups go when the user hasn't chosen a folder.
///
/// Only the shipped Pinlo (a release build with [`shipped_identifier`])
/// backs up into `Documents\Pinlo Backups`. A build with another identifier
/// (a throwaway test build, `TAURI_CONFIG='{"identifier":"dev.pinlo.<test>"}'`)
/// and any debug build back up into their own data folder: Documents is the
/// same for every build on the computer, and a test build's daily backup
/// landed among the user's own and took one of their 7 automatic slots,
/// pushing their oldest out. With no Documents folder, the data folder too.
pub fn default_folder(
    identifier: &str,
    release_build: bool,
    documents: Option<&Path>,
    data_dir: &Path,
) -> PathBuf {
    match documents {
        Some(documents) if release_build && identifier == shipped_identifier() => {
            documents.join(DOCUMENTS_FOLDER)
        }
        _ => data_dir.join("backups"),
    }
}

/// What `backup.json` holds.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Saved {
    /// `None` is the default: on.
    #[serde(default)]
    enabled: Option<bool>,
    /// `None` is the default folder.
    #[serde(default)]
    folder: Option<String>,
    #[serde(default)]
    last_ok_at: Option<i64>,
    /// When a daily check last found nothing changed.
    #[serde(default)]
    last_checked_at: Option<i64>,
    #[serde(default)]
    last_fingerprint: Option<String>,
    #[serde(default)]
    last_error: Option<String>,
    #[serde(default)]
    failing_since: Option<i64>,
    #[serde(default)]
    warned: bool,
}

/// What a start-up restore did, for the card to say once.
#[derive(Debug, Clone, Serialize)]
pub struct RestoreNotice {
    pub ok: bool,
    pub message: String,
}

/// One backup in the folder, newest first in [`BackupStatus::backups`].
#[derive(Debug, Clone, Serialize)]
pub struct BackupEntry {
    pub path: String,
    pub name: String,
    /// `auto`, `manual` or `before-restore`.
    pub kind: &'static str,
    pub created_at: i64,
    pub bytes: u64,
    /// `None` when its manifest can't be read (a damaged file).
    pub notes: Option<u32>,
}

/// Everything Settings → Backup shows.
#[derive(Debug, Clone, Serialize)]
pub struct BackupStatus {
    pub enabled: bool,
    pub folder: String,
    pub last_ok_at: Option<i64>,
    pub last_checked_at: Option<i64>,
    pub last_error: Option<String>,
    pub failing_since: Option<i64>,
    pub running: bool,
    pub backups: Vec<BackupEntry>,
    pub total_bytes: u64,
    pub restored: Option<RestoreNotice>,
}

/// What a backup file holds, asked before a restore.
#[derive(Debug, Clone, Serialize)]
pub struct BackupInspection {
    pub created_at: i64,
    pub notes: u32,
    pub has_pin: bool,
    /// How many notes there are now, which the restore replaces.
    pub current_notes: u32,
}

pub struct BackupState {
    data_dir: PathBuf,
    default_folder: PathBuf,
    saved: Mutex<Saved>,
    running: AtomicBool,
    restored: Mutex<Option<RestoreNotice>>,
    wake: (Mutex<u64>, Condvar),
}

impl BackupState {
    pub fn new(data_dir: &Path, default_folder: PathBuf) -> Self {
        let saved = fs::read(data_dir.join(STATE_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            data_dir: data_dir.to_path_buf(),
            default_folder,
            saved: Mutex::new(saved),
            running: AtomicBool::new(false),
            restored: Mutex::new(None),
            wake: (Mutex::new(0), Condvar::new()),
        }
    }

    fn saved(&self) -> std::sync::MutexGuard<'_, Saved> {
        self.saved.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Writes `backup.json` whole, through a temporary file.
    fn store(&self, saved: &Saved) {
        let path = self.data_dir.join(STATE_FILE);
        let temp = self.data_dir.join(format!("{STATE_FILE}.tmp"));
        if let Ok(bytes) = serde_json::to_vec_pretty(saved) {
            if fs::write(&temp, bytes).is_ok() {
                let _ = fs::rename(&temp, &path);
            }
        }
    }

    pub fn enabled(&self) -> bool {
        self.saved().enabled.unwrap_or(true)
    }

    pub fn folder(&self) -> PathBuf {
        self.saved()
            .folder
            .as_ref()
            .map(PathBuf::from)
            .unwrap_or_else(|| self.default_folder.clone())
    }

    pub fn set_restored(&self, notice: RestoreNotice) {
        *self.restored.lock().unwrap_or_else(|e| e.into_inner()) = Some(notice);
    }

    fn notify(&self) {
        let mut generation = self.wake.0.lock().unwrap_or_else(|e| e.into_inner());
        *generation = generation.wrapping_add(1);
        self.wake.1.notify_one();
    }

    /// Whether the daily backup is due: on, and a day since the last backup
    /// or the last check that found nothing changed.
    fn due(&self, now: i64) -> bool {
        let saved = self.saved();
        let last = saved.last_ok_at.max(saved.last_checked_at);
        saved.enabled.unwrap_or(true) && last.is_none_or(|at| now - at >= DAY_MS)
    }

    /// Makes one backup and records the result. An automatic one is skipped
    /// when nothing changed. Errors come back in words for the card.
    pub fn run(&self, kind: BackupKind) -> Result<(), String> {
        if self.running.swap(true, Ordering::SeqCst) {
            return Err("A backup is already running.".to_string());
        }
        let now = now_ms();
        let folder = self.folder();
        let last = self.saved().last_fingerprint.clone();
        let result = backup::write_backup(
            &self.data_dir.join(backup::DATABASE_FILE),
            &self.data_dir.join(backup::IMAGES_DIR),
            &folder,
            &self.data_dir,
            kind,
            last.as_deref(),
            now,
        );
        let mut saved = self.saved().clone();
        let outcome = match result {
            Ok(BackupOutcome::Written {
                fingerprint,
                manifest,
                ..
            }) => {
                saved.last_ok_at = Some(now);
                saved.last_fingerprint = Some(fingerprint);
                saved.last_error = None;
                saved.failing_since = None;
                saved.warned = false;
                // Only this copy's own backups (a test build shares the folder).
                if let Some(device) = manifest.device_id.as_deref() {
                    let _ = backup::prune(&folder, device);
                }
                Ok(())
            }
            Ok(BackupOutcome::Unchanged) => {
                saved.last_checked_at = Some(now);
                saved.last_error = None;
                saved.failing_since = None;
                saved.warned = false;
                Ok(())
            }
            Err(error) => {
                let words = failure_words(&folder, &error);
                saved.last_error = Some(words.clone());
                saved.failing_since.get_or_insert(now);
                Err(words)
            }
        };
        *self.saved() = saved.clone();
        self.store(&saved);
        self.running.store(false, Ordering::SeqCst);
        outcome
    }

    pub fn status(&self) -> BackupStatus {
        let saved = self.saved().clone();
        let folder = self.folder();
        let backups = list_backups(&folder);
        BackupStatus {
            enabled: saved.enabled.unwrap_or(true),
            folder: folder.display().to_string(),
            last_ok_at: saved.last_ok_at,
            last_checked_at: saved.last_checked_at,
            last_error: saved.last_error,
            failing_since: saved.failing_since,
            running: self.running.load(Ordering::SeqCst),
            total_bytes: backups.iter().map(|b| b.bytes).sum(),
            backups,
            restored: self
                .restored
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone(),
        }
    }
}

/// Why a backup failed, in words for the card.
fn failure_words(folder: &Path, error: &pinlo_core::Error) -> String {
    // Before "can't be reached", since Controlled folder access
    // refuses making the folder too, and a folder that isn't there is then
    // the symptom, not the cause.
    if let pinlo_core::Error::Io(e) = error {
        if let Some(words) = crate::folder_access::blocked_words(folder, e) {
            return words;
        }
    }
    if !folder.exists() {
        return format!(
            "The folder {} can't be reached. Plug the drive in, or choose another folder.",
            folder.display()
        );
    }
    match error {
        pinlo_core::Error::Io(e) if e.kind() == std::io::ErrorKind::StorageFull => {
            "The backup folder's drive is full.".to_string()
        }
        pinlo_core::Error::Io(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            format!("Pinlo isn't allowed to write to {}.", folder.display())
        }
        other => format!("The backup could not be made ({other})."),
    }
}

/// Pinlo's own backups in `folder`, newest first.
fn list_backups(folder: &Path) -> Vec<BackupEntry> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut list: Vec<BackupEntry> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.ends_with(&format!(".{}", backup::EXTENSION)) {
                return None;
            }
            let kind = [
                (BackupKind::Auto, "auto"),
                (BackupKind::Manual, "manual"),
                (BackupKind::BeforeRestore, "before-restore"),
            ]
            .into_iter()
            .find(|(kind, _)| name.starts_with(kind.prefix()))?
            .1;
            let path = entry.path();
            let manifest: Option<Manifest> = backup::read_manifest(&path).ok();
            let modified = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            Some(BackupEntry {
                path: path.display().to_string(),
                name,
                kind,
                created_at: manifest.as_ref().map(|m| m.created_at).unwrap_or(modified),
                bytes: entry.metadata().map(|m| m.len()).unwrap_or(0),
                notes: manifest.map(|m| m.notes),
            })
        })
        .collect();
    list.sort_by_key(|b| std::cmp::Reverse(b.created_at));
    list
}

/// The newest backup of any kind in `folder`, for the start-up error's offer.
pub fn newest_backup(folder: &Path) -> Option<PathBuf> {
    list_backups(folder)
        .into_iter()
        .find(|b| b.notes.is_some())
        .map(|b| PathBuf::from(b.path))
}

/// The daily backup's thread: a check shortly after start-up, then hourly,
/// woken early when a setting changes.
pub fn spawn<R: Runtime>(app: AppHandle<R>) {
    thread::Builder::new()
        .name("pinlo-backup".into())
        .spawn(move || {
            let state = app.state::<Arc<BackupState>>().inner().clone();
            let mut wait = FIRST_CHECK;
            loop {
                {
                    let generation = state.wake.0.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = state
                        .wake
                        .1
                        .wait_timeout(generation, wait)
                        .unwrap_or_else(|e| e.into_inner());
                }
                wait = CHECK_EVERY;
                let now = now_ms();
                if !state.due(now) {
                    continue;
                }
                let _ = state.run(BackupKind::Auto);
                let _ = app.emit(BACKUP_EVENT, ());
                warn_once(&app, &state, now);
            }
        })
        .ok();
}

/// After [`WARN_AFTER_MS`] of failures, one notification, so a backup that
/// silently stopped working doesn't go unnoticed for weeks.
fn warn_once<R: Runtime>(app: &AppHandle<R>, state: &BackupState, now: i64) {
    let mut saved = state.saved().clone();
    let Some(since) = saved.failing_since else {
        return;
    };
    if saved.warned || now - since < WARN_AFTER_MS {
        return;
    }
    use tauri_plugin_notification::NotificationExt;
    let shown = app
        .notification()
        .builder()
        .title("Pinlo hasn't backed up your notes for 3 days")
        .body(saved.last_error.clone().unwrap_or_default())
        .show();
    if shown.is_ok() {
        saved.warned = true;
        *state.saved() = saved.clone();
        state.store(&saved);
    }
}

// -- commands -----------------------------------------------------------------

#[tauri::command]
pub fn backup_status(state: State<'_, Arc<BackupState>>) -> BackupStatus {
    state.status()
}

#[tauri::command]
pub fn set_backup_enabled<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Arc<BackupState>>,
    enabled: bool,
) -> BackupStatus {
    let mut saved = state.saved().clone();
    saved.enabled = Some(enabled);
    *state.saved() = saved.clone();
    state.store(&saved);
    state.notify();
    let _ = app.emit(BACKUP_EVENT, ());
    state.status()
}

/// A folder Pinlo can write to, checked as export's and sync's are.
#[tauri::command]
pub fn set_backup_folder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Arc<BackupState>>,
    path: String,
) -> Result<BackupStatus, String> {
    let folder = crate::commands::usable_folder(&path)?;
    let mut saved = state.saved().clone();
    saved.folder = Some(folder);
    // A new folder starts afresh, with a backup at once: the last backup's
    // time and fingerprint were the old folder's (seen in the P3 dense check:
    // "Last backup today · 0 backups", and the new folder waited a day).
    saved.last_ok_at = None;
    saved.last_checked_at = None;
    saved.last_fingerprint = None;
    saved.last_error = None;
    saved.failing_since = None;
    *state.saved() = saved.clone();
    state.store(&saved);
    state.notify();
    let _ = app.emit(BACKUP_EVENT, ());
    Ok(state.status())
}

/// Back up now: a manual backup, never skipped, never pruned.
#[tauri::command(async)]
pub fn backup_now<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Arc<BackupState>>,
) -> Result<BackupStatus, String> {
    let result = state.run(BackupKind::Manual);
    let _ = app.emit(BACKUP_EVENT, ());
    result.map(|()| state.status())
}

#[tauri::command(async)]
pub fn inspect_backup(
    store: State<'_, AppState>,
    path: String,
) -> Result<BackupInspection, String> {
    let manifest = backup::inspect(Path::new(&path)).map_err(|e| e.to_string())?;
    let current = store
        .store
        .count_notes(&pinlo_core::NoteFilter {
            state: pinlo_core::model::NoteState::All,
            ..Default::default()
        })
        .map_err(|e| e.to_string())?;
    Ok(BackupInspection {
        created_at: manifest.created_at,
        notes: manifest.notes,
        has_pin: manifest.has_pin,
        current_notes: current,
    })
}

/// Restores a backup: the current notes are backed up first (a safety copy,
/// so a restore can be undone), the backup is checked and staged, and Pinlo
/// restarts to swap it in before anything opens the database.
#[tauri::command(async)]
pub fn restore_backup<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Arc<BackupState>>,
    path: String,
) -> Result<(), String> {
    let path = PathBuf::from(path);
    backup::inspect(&path).map_err(|e| e.to_string())?;
    state.run(BackupKind::BeforeRestore).map_err(|error| {
        format!("Pinlo couldn't save your current notes first, so nothing was restored. {error}")
    })?;
    backup::stage(&path, &state.data_dir).map_err(|e| e.to_string())?;
    app.request_restart();
    Ok(())
}

/// Opens the backup folder in the system's file manager. A folder that isn't
/// there yet (no backup made) is not created just to be shown.
#[tauri::command]
pub fn open_backup_folder(state: State<'_, Arc<BackupState>>) -> Result<(), String> {
    let folder = state.folder();
    if !folder.is_dir() {
        return Err("There are no backups to show yet.".to_string());
    }
    pinlo_platform::apps::open_folder(&folder)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pinlo_core::model::NoteDraft;
    use pinlo_core::SqliteStore;

    /// A day after the last backup, or after the last check that found
    /// nothing changed, the backup is due; off, never.
    #[test]
    fn the_daily_backup_is_due_a_day_after_the_last_one() {
        let dir = tempfile_dir("due");
        let state = BackupState::new(&dir, dir.join("backups"));
        assert!(state.due(1_000), "never backed up");
        state.saved().last_ok_at = Some(1_000);
        assert!(!state.due(1_000 + DAY_MS - 1));
        assert!(state.due(1_000 + DAY_MS));
        state.saved().last_checked_at = Some(1_000 + DAY_MS);
        assert!(!state.due(1_000 + DAY_MS + 1), "checked since");
        state.saved().enabled = Some(false);
        assert!(!state.due(1_000 + 10 * DAY_MS));
        let _ = fs::remove_dir_all(&dir);
    }

    /// A new folder makes a backup due at once.
    #[test]
    fn a_new_folder_is_backed_up_at_once() {
        let dir = tempfile_dir("new-folder");
        let state = BackupState::new(&dir, dir.join("backups"));
        state.saved().last_ok_at = Some(1_000);
        assert!(!state.due(1_000 + 60_000));
        let mut saved = state.saved().clone();
        saved.folder = Some(dir.join("elsewhere").display().to_string());
        saved.last_ok_at = None;
        saved.last_checked_at = None;
        *state.saved() = saved;
        assert!(state.due(1_000 + 60_000));
        let _ = fs::remove_dir_all(&dir);
    }

    /// The state survives a restart: it is read back from `backup.json`.
    #[test]
    fn the_state_is_kept_in_its_own_file() {
        let dir = tempfile_dir("kept");
        let state = BackupState::new(&dir, dir.join("backups"));
        let mut saved = state.saved().clone();
        saved.enabled = Some(false);
        saved.folder = Some("E:\\Backups".into());
        state.store(&saved);
        let again = BackupState::new(&dir, dir.join("backups"));
        assert!(!again.enabled());
        assert_eq!(again.folder(), PathBuf::from("E:\\Backups"));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Only the shipped Pinlo, in a release build, backs up into
    /// Documents\Pinlo Backups by default. A test build's own identifier, a
    /// debug build, and a computer with no Documents folder get the data
    /// folder's `backups`.
    #[test]
    fn only_the_shipped_pinlo_backs_up_into_documents() {
        let documents = Path::new("C:\\Users\\Sam\\Documents");
        let data = Path::new("C:\\Users\\Sam\\AppData\\Roaming\\profile");
        let shipped = shipped_identifier();
        assert!(!shipped.is_empty(), "tauri.conf.json names it");
        assert_eq!(
            default_folder(&shipped, true, Some(documents), data),
            documents.join("Pinlo Backups")
        );
        for test_build in ["dev.pinlo.switcher", "dev.pinlo.synctest", "dev.pinlo.m7p1"] {
            assert_eq!(
                default_folder(test_build, true, Some(documents), data),
                data.join("backups"),
                "{test_build}"
            );
        }
        assert_eq!(
            default_folder(&shipped, false, Some(documents), data),
            data.join("backups"),
            "a debug build"
        );
        assert_eq!(
            default_folder(&shipped, true, None, data),
            data.join("backups"),
            "no Documents folder"
        );
    }

    /// As it happened: a fresh test build's first
    /// daily backup went into the user's Documents\Pinlo Backups beside their
    /// own, and its pruning counted theirs as its own. Now a test build's
    /// backups, automatic or Back up now, stay in its data folder and the
    /// user's folder is left exactly as it was. The shipped Pinlo still backs
    /// up there.
    #[test]
    fn a_test_build_neither_writes_into_nor_prunes_the_users_backups() {
        let root = tempfile_dir("test-build");
        let documents = root.join("Documents");
        let theirs = documents.join(DOCUMENTS_FOLDER);
        fs::create_dir_all(&theirs).expect("their folder");
        for day in 1..=7 {
            let name = format!("Pinlo-auto-2026-11-0{day}-0900.{}", backup::EXTENSION);
            fs::write(theirs.join(name), format!("their notes, day {day}")).expect("theirs");
        }
        let before = contents(&theirs);

        let data = profile(&root, "dev.pinlo.switcher");
        let test_build = BackupState::new(
            &data,
            default_folder("dev.pinlo.switcher", true, Some(&documents), &data),
        );
        test_build.run(BackupKind::Auto).expect("automatic");
        test_build.run(BackupKind::Manual).expect("back up now");
        assert_eq!(contents(&theirs), before, "nothing written, nothing pruned");
        let own = names(&data.join("backups"));
        assert_eq!(own.len(), 2, "{own:?}");
        assert!(own[0].starts_with("Pinlo-auto-"), "{own:?}");
        assert!(own[1].starts_with("Pinlo-manual-"), "{own:?}");

        let shipped = shipped_identifier();
        let data = profile(&root, &shipped);
        BackupState::new(
            &data,
            default_folder(&shipped, true, Some(&documents), &data),
        )
        .run(BackupKind::Auto)
        .expect("the shipped Pinlo's");
        assert!(
            names(&theirs)
                .iter()
                .any(|name| before.iter().all(|(old, _)| old != name)),
            "the shipped Pinlo's backup is in Documents: {:?}",
            names(&theirs)
        );
        let _ = fs::remove_dir_all(&root);
    }

    /// A profile's data folder, its database holding one note.
    fn profile(root: &Path, identifier: &str) -> PathBuf {
        let data = root.join(identifier);
        fs::create_dir_all(&data).expect("data folder");
        let store = SqliteStore::open(data.join(backup::DATABASE_FILE)).expect("store");
        store
            .create_note(NoteDraft::simple("Plan", "x"))
            .expect("note");
        data
    }

    /// Every file in `folder` with its bytes, by name.
    fn contents(folder: &Path) -> Vec<(String, Vec<u8>)> {
        let mut files: Vec<(String, Vec<u8>)> = fs::read_dir(folder)
            .expect("folder")
            .map(|entry| {
                let entry = entry.expect("entry");
                let bytes = fs::read(entry.path()).expect("read");
                (entry.file_name().to_string_lossy().into_owned(), bytes)
            })
            .collect();
        files.sort();
        files
    }

    fn names(folder: &Path) -> Vec<String> {
        contents(folder).into_iter().map(|(name, _)| name).collect()
    }

    fn tempfile_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("pinlo-backup-state-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("dir");
        dir
    }
}
