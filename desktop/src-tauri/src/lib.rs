//! The Pinlo desktop shell.
//!
//! Everything lives behind a library rather than directly in `main.rs` so the
//! IPC surface can be exercised by an integration test. That is not a cosmetic
//! split: M1 shipped a UI whose every `invoke` argument name was checked only
//! by the TypeScript compiler, which cannot see the Rust side.
//! `tests/ipc_contract.rs` closes that gap by calling each command through a
//! real Tauri app on the mock runtime.

pub mod backup;
pub mod budget;
pub mod commands;
pub mod crash;
pub mod folder_access;
pub mod guide;
pub mod images;
pub mod launch;
pub mod purge;
pub mod reminders;
pub mod sounds;
pub mod surfaces;
pub mod sync;
pub mod toast;

use std::fs;
use std::sync::Arc;

use pinlo_core::SqliteStore;
use tauri::{Manager, Runtime};

use launch::LaunchOptions;

pub struct AppState {
    pub store: SqliteStore,
}

/// Registers every `#[tauri::command]` on a builder.
///
/// A free function rather than an inline `generate_handler!` so the test app
/// and the real app cannot drift apart — a command added to one is added to
/// both, and a command only the real app has is a command no test covers.
pub fn register_commands<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.invoke_handler(tauri::generate_handler![
        commands::core_version,
        commands::list_notes,
        commands::count_notes,
        commands::get_note,
        commands::create_note,
        commands::update_note,
        commands::trash_note,
        commands::restore_note,
        commands::archive_note,
        commands::unarchive_note,
        commands::delete_note,
        commands::bulk_apply,
        commands::purge_expired_trash,
        commands::empty_trash,
        commands::list_note_tags,
        commands::search_notes,
        commands::list_tags,
        commands::upsert_tag,
        commands::delete_tag,
        commands::set_note_tags,
        commands::tags_for_note,
        commands::create_reminder,
        commands::list_reminders_for_note,
        commands::list_upcoming_reminders,
        commands::update_reminder,
        commands::snooze_reminder,
        commands::complete_reminder,
        commands::delete_reminder,
        commands::dismiss_reminder,
        commands::snooze_reminder_for,
        commands::ring_reminder_now,
        commands::reschedule_reminder,
        commands::set_reminder_alert,
        commands::reminder_occurrences,
        commands::recently_left_desktop,
        commands::mark_note_opened,
        commands::list_writing_days,
        commands::preview_sound,
        commands::stop_sound,
        commands::export_note,
        commands::export_all,
        commands::export_notes,
        commands::import_file,
        commands::has_pin,
        commands::set_pin,
        commands::check_pin,
        commands::clear_pin,
        commands::get_sync_folder,
        commands::set_sync_folder,
        commands::sync_now,
        commands::get_setting,
        commands::set_setting,
        surfaces::overlay_visible,
        surfaces::set_overlay_visible,
        surfaces::toggle_overlay,
        surfaces::overlay_report,
        surfaces::foreground_status,
        surfaces::list_installed_apps,
        surfaces::open_url,
        surfaces::open_emoji_panel,
        surfaces::drawer_state,
        surfaces::set_drawer_visible,
        surfaces::enter_focus,
        surfaces::exit_focus,
        surfaces::focus_notes,
        surfaces::set_focus_place,
        surfaces::pick_focus_place,
        surfaces::move_board_card,
        surfaces::board_drag_hover,
        surfaces::board_drag_drop,
        surfaces::set_board_layout,
        surfaces::leave_focus,
        surfaces::focus_ready,
        surfaces::close_new_note,
        surfaces::fit_new_note,
        guide::open_guide,
        guide::close_guide,
        guide::guide_tell,
        guide::guide_now,
        guide::guide_place,
        guide::guide_open_notepad,
        guide::fit_guide,
        guide::guide_keep_clear,
        images::images_folder,
        images::import_image,
        images::import_image_bytes,
        images::pick_images,
        sounds::import_sound,
        sounds::sound_bytes,
        sounds::save_sound,
        sounds::discard_sound,
        backup::backup_status,
        backup::set_backup_enabled,
        backup::set_backup_folder,
        backup::backup_now,
        backup::inspect_backup,
        backup::restore_backup,
        backup::open_backup_folder,
        commands::autostart_enabled,
        commands::set_autostart,
        crash::crash_report,
        crash::dismiss_crash_report,
        surfaces::taken_shortcuts,
        sync::sync_status,
        sync::show_conflict_copy,
        commands::show_in_folder,
    ])
}

/// The data folder and the note database in it, or why they could not be
/// opened, in words for the user. Before the database opens: a restore
/// waiting from the last run is swapped in, and a database a new version is
/// about to upgrade is copied first. If it still won't open, the
/// newest backup is offered.
fn open_data(
    app: &tauri::App,
    options: &LaunchOptions,
) -> Result<
    (
        std::path::PathBuf,
        SqliteStore,
        Option<backup::RestoreNotice>,
    ),
    String,
> {
    let data_dir = match &options.measure_to {
        Some(_) => std::env::temp_dir().join(format!("pinlo-measure-{}", std::process::id())),
        None => app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Pinlo could not find its data folder.\n\n{e}"))?,
    };
    fs::create_dir_all(&data_dir).map_err(|e| {
        format!(
            "Pinlo could not create its data folder:\n{}\n\n{e}",
            data_dir.display()
        )
    })?;
    let path = data_dir.join("pinlo.db");
    let restored = match pinlo_core::backup::apply_pending(&data_dir) {
        Ok(None) => None,
        Ok(Some(manifest)) => Some(backup::RestoreNotice {
            ok: true,
            message: format!(
                "Restored the backup with {} note{}.",
                manifest.notes,
                if manifest.notes == 1 { "" } else { "s" }
            ),
        }),
        Err(error) => Some(backup::RestoreNotice {
            ok: false,
            message: error.to_string(),
        }),
    };
    if let Err(error) = pinlo_core::backup::copy_before_upgrade(
        &path,
        &data_dir.join("before-update"),
        pinlo_core::model::now_ms(),
    ) {
        eprintln!("could not copy the database before upgrading it: {error}");
    }
    let store = match SqliteStore::open(&path) {
        Ok(store) => store,
        Err(error) => {
            let failure = database_failure(&path, &error.to_string());
            let folder =
                backup::BackupState::new(&data_dir, default_backup_folder(app, &data_dir)).folder();
            let Some(newest) = backup::newest_backup(&folder) else {
                return Err(failure);
            };
            let kept = data_dir.join(format!("damaged-{}", pinlo_core::model::now_ms()));
            let ask = format!(
                "Pinlo could not open its notes database.\n\n{error}\n\n\
                 Restore your newest backup ({})? A copy of the database as it is now is kept in {}.",
                newest.display(),
                kept.display()
            );
            if !pinlo_platform::ask_yes_no("Pinlo could not start", &ask) {
                return Err(failure);
            }
            keep_damaged(&data_dir, &kept);
            pinlo_core::backup::stage(&newest, &data_dir)
                .and_then(|_| pinlo_core::backup::apply_pending(&data_dir))
                .map_err(|e| database_failure(&path, &e.to_string()))?;
            SqliteStore::open(&path).map_err(|e| database_failure(&path, &e.to_string()))?
        }
    };
    Ok((data_dir, store, restored))
}

/// The start-up error's restore removes the database it replaces: a copy is
/// kept first, in `kept`, for support.
fn keep_damaged(data_dir: &std::path::Path, kept: &std::path::Path) {
    let _ = fs::create_dir_all(kept);
    for name in ["pinlo.db", "pinlo.db-wal", "pinlo.db-shm"] {
        let from = data_dir.join(name);
        if from.exists() {
            let _ = fs::copy(&from, kept.join(name));
        }
    }
}

/// Where backups go unless the user chose a folder: Documents\Pinlo Backups
/// for the shipped Pinlo only, the data folder for a test build or a debug
/// build (`backup::default_folder`).
fn default_backup_folder(app: &tauri::App, data_dir: &std::path::Path) -> std::path::PathBuf {
    backup::default_folder(
        &app.config().identifier,
        !cfg!(debug_assertions),
        app.path().document_dir().ok().as_deref(),
        data_dir,
    )
}

/// What the user is told when the note database will not open or upgrade.
fn database_failure(path: &std::path::Path, error: &str) -> String {
    format!(
        "Pinlo could not open its notes database:\n{}\n\n{error}\n\n\
         The file has not been changed. Pinlo will close now.",
        path.display()
    )
}

pub fn run() {
    let options = LaunchOptions::from_args(std::env::args().skip(1));
    let context: tauri::Context = tauri::generate_context!();
    let startup_name = commands::startup_entry_name(&context.config().identifier);

    let mut builder = tauri::Builder::default()
        .manage(surfaces::SurfaceState::default())
        .manage(surfaces::FocusState::default())
        .manage(surfaces::TakenShortcuts::default())
        .manage(surfaces::DrawerChoice::default())
        .manage(guide::GuideState::default())
        .manage(sync::SyncStatus::default())
        // Pinlo owns global hotkeys, a tray icon and one database file. A
        // second copy would fight the first for all three, so the second
        // launch hands its arguments to the first and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            surfaces::show_main_window(app);
        }))
        // Starting with the machine must not throw a window at the user; the
        // point of autostart is that the ambient layer is simply there.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(startup_name)
                .args([launch::AMBIENT_FLAG])
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Arc::new(reminders::Wake::default()))
        .manage(Arc::new(sync::Wake::default()));

    builder = register_commands(builder);

    builder
        .setup(move |app| {
            // A `--measure` run must never touch the real note database —
            // true even before M4, but M4's `--seed-reminders` is the first
            // flag that actually *writes* to it, and this was found by doing
            // exactly that against a real profile during this milestone's own
            // verification. A fresh temp directory per run, cleaned up after,
            // is what "measuring" is supposed to mean.

            // First, so a panic while the notes open is reported too.
            if options.measure_to.is_none() {
                if let Ok(dir) = app.path().app_data_dir() {
                    crash::install(crash::folder(&dir));
                }
            }
            let (data_dir, store, restored) = match open_data(app, &options) {
                Ok(opened) => opened,
                // Without its database Pinlo cannot run. It used to
                // abort here with no word (the builder's `expect`); it now
                // says why and closes, leaving the file as it is.
                Err(error) => {
                    pinlo_platform::show_fatal_error("Pinlo could not start", &error);
                    std::process::exit(1);
                }
            };

            println!(
                "pinlo-core {} · device {} · {}",
                pinlo_core::VERSION,
                store.device_id(),
                data_dir.join("pinlo.db").display()
            );

            app.manage(AppState { store });
            // Backups: never for a `--measure` run's throwaway folder.
            let backups = Arc::new(backup::BackupState::new(
                &data_dir,
                default_backup_folder(app, &data_dir),
            ));
            if let Some(notice) = restored {
                backups.set_restored(notice);
            }
            app.manage(backups);
            if options.measure_to.is_none() {
                backup::spawn(app.handle().clone());
                // Before the default: it looks for this build's own entry.
                commands::move_dev_startup_entry(app.handle());
                commands::autostart_by_default(app.handle());
                surfaces::warm_installed_apps();
            }
            // Images in notes: the folder, the asset scope, the sweep.
            images::init(app.handle(), &data_dir);
            // The copies of the user's own alarm sounds.
            sounds::init(app.handle(), &data_dir);

            // Before `reminders::spawn` reads the table for the first time —
            // see `launch::seed_reminders`'s own doc comment for why the
            // order matters.
            launch::seed_reminders(
                app.handle(),
                options.seed_reminders,
                options.measure_seconds,
                options.seed_alarm,
            );

            // Before any window exists: a machine that was off for two months
            // should not show two months of expired notes in its trash for the
            // first few frames.
            purge::spawn(app.handle().clone());

            // What came due while Pinlo was closed is missed, not rung
            // late — swept before the scheduler's first pass can ring it.
            reminders::miss_overdue(app.handle());
            // Pinlo's name and icon on its notifications.
            toast::register(app.handle());

            let wake = app.state::<Arc<reminders::Wake>>().inner().clone();
            reminders::spawn(app.handle().clone(), wake);

            let sync_wake = app.state::<Arc<sync::Wake>>().inner().clone();
            sync::spawn(app.handle().clone(), sync_wake);

            let handle = app.handle().clone();
            if let Err(error) = surfaces::start(&handle) {
                // A failed surface must not take the main window with it — the
                // app is still usable without it, which is the same posture M0
                // took towards a failed overlay.
                eprintln!("desktop surfaces failed to start: {error}");
            }
            if let Err(error) = surfaces::install_tray(&handle) {
                eprintln!("tray icon failed to start: {error}");
            }
            if let Err(error) = surfaces::install_hotkeys(&handle) {
                eprintln!("global hotkeys failed to register: {error}");
            }

            launch::apply(&handle, &options, data_dir.join("surface-report.json"));

            Ok(())
        })
        .build(context)
        .expect("error while building Pinlo")
        .run(|_app, event| {
            if let tauri::RunEvent::ExitRequested { code, api, .. } = event {
                if keeps_running(code) {
                    api.prevent_exit();
                }
            }
        });
}

/// Whether an exit request should be refused, leaving Pinlo in the tray.
///
/// Tauri asks to exit, with no exit code, when its last webview window
/// closes — the main window's ✕, or the last focus window going away. Pinlo
/// is not its window: the overlay, the drawer, the tray and the reminder
/// scheduler (an alarm rings with no window open) all
/// live on in the core. ✕ closes the window (freeing its
/// webview) and Pinlo stays in the tray. An explicit exit — the tray's
/// Quit, or a `--measure` run finishing — carries a code and goes through.
pub fn keeps_running(code: Option<i32>) -> bool {
    code.is_none()
}

#[cfg(test)]
mod tests {
    use super::{database_failure, keeps_running};
    use pinlo_core::SqliteStore;

    /// A database that will not open is refused without being
    /// touched, and the user is told which file and why.
    #[test]
    fn a_database_that_will_not_open_is_named_and_left_alone() {
        let dir = std::env::temp_dir().join(format!("pinlo-r1-009-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("pinlo.db");
        let garbage = b"this is not a database, it is a shopping list".repeat(200);
        std::fs::write(&path, &garbage).unwrap();

        let error = SqliteStore::open(&path).err().expect("refused");
        assert_eq!(std::fs::read(&path).unwrap(), garbage, "file untouched");

        let message = database_failure(&path, &error.to_string());
        assert!(message.contains(&path.display().to_string()), "{message}");
        assert!(message.contains(&error.to_string()), "{message}");
        assert!(message.contains("has not been changed"), "{message}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn closing_the_last_window_leaves_pinlo_in_the_tray() {
        assert!(keeps_running(None));
    }

    #[test]
    fn quit_and_a_finished_measurement_still_exit() {
        assert!(!keeps_running(Some(0)));
        assert!(!keeps_running(Some(1)));
    }
}
