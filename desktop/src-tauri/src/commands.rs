//! The IPC surface. Every command is a thin adapter: translate arguments,
//! call `pinlo-core`, stringify the error. No domain logic lives here — if a
//! rule ends up in this file it is in the wrong crate and the web and mobile
//! shells will not get it.
//!
//! The one thing that is *not* an adapter is the `refresh` call after each
//! mutation. That is a shell concern by definition: it tells this machine's
//! ambient surfaces that the store changed. Pushing rather than polling keeps
//! the idle-CPU budget honest — a timer checking for changes would be work
//! done for nothing on a desktop nobody is touching.

use std::path::Path;
use std::sync::Arc;

use pinlo_core::export::{ExportFormat, Grouping, Typeface};
use pinlo_core::store::settings;
use pinlo_core::sync::SyncReport;
use pinlo_core::{
    AlertSettings, BulkAction, LeftDesktop, Note, NoteDraft, NoteFilter, NotePatch, NoteStore,
    NoteTag, Reminder, ReminderDraft, ReminderOccurrence, SearchHit, SnoozePreset, Tag, WritingDay,
};
use tauri::{AppHandle, Manager, Runtime, State};

use crate::{reminders, surfaces, sync, AppState};

/// Tauri requires command errors to be serialisable; `pinlo_core::Error` is
/// not, so it is flattened to its display form at the boundary.
type CommandResult<T> = Result<T, String>;

fn flatten<T>(result: pinlo_core::Result<T>) -> CommandResult<T> {
    result.map_err(in_words)
}

/// What a page shows for a store error. Something deleted meanwhile (a tag
/// removed in Settings while a note's picker was open) is said in
/// words; the rest keep the core's own text.
fn in_words(error: pinlo_core::Error) -> String {
    match error {
        pinlo_core::Error::NoteNotFound(_) => "That note no longer exists.".to_string(),
        pinlo_core::Error::TagNotFound(_) => "That tag no longer exists.".to_string(),
        pinlo_core::Error::ReminderNotFound(_) => "That reminder no longer exists.".to_string(),
        other => other.to_string(),
    }
}

/// Runs a store write and then tells the overlay and drawer about it.
fn mutating<T, R: Runtime>(app: &AppHandle<R>, result: pinlo_core::Result<T>) -> CommandResult<T> {
    let value = flatten(result)?;
    surfaces::refresh(app);
    surfaces::board_may_have_changed(app);
    Ok(value)
}

/// Runs a reminder-store write, wakes the scheduler so a reminder just
/// created, edited, snoozed or completed reschedules the sleep-until-next-due
/// wait immediately rather than whenever the stale sleep happened to end, and
/// refreshes the ambient surfaces.
///
/// M4's decision 5 ("the ambient surfaces do not react to reminders at all")
/// no longer holds as of D1: the drawer's Due today section is fed from
/// `surfaces::refresh`, so a reminder write now has to reach it the same way
/// a note write already does — not to flash the overlay, just to keep that
/// list from going stale until an unrelated note edit happens to refresh it.
fn reminder_mutating<T, R: Runtime>(
    app: &AppHandle<R>,
    result: pinlo_core::Result<T>,
) -> CommandResult<T> {
    let value = flatten(result)?;
    app.state::<Arc<reminders::Wake>>().notify();
    surfaces::refresh(app);
    surfaces::board_may_have_changed(app);
    Ok(value)
}

#[tauri::command]
pub fn core_version() -> &'static str {
    pinlo_core::VERSION
}

#[tauri::command]
pub fn list_notes(state: State<'_, AppState>, filter: NoteFilter) -> CommandResult<Vec<Note>> {
    flatten(state.store.list_notes(&filter))
}

#[tauri::command]
pub fn create_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    draft: NoteDraft,
) -> CommandResult<Note> {
    mutating(&app, state.store.create_note(draft))
}

#[tauri::command]
pub fn update_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    patch: NotePatch,
) -> CommandResult<Note> {
    mutating(&app, state.store.update_note(patch))
}

#[tauri::command]
pub fn trash_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Note> {
    mutating(&app, state.store.trash_note(&id))
}

#[tauri::command]
pub fn restore_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Note> {
    mutating(&app, state.store.restore_note(&id))
}

#[tauri::command]
pub fn delete_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<()> {
    mutating(&app, state.store.delete_note(&id))
}

#[tauri::command]
pub fn search_notes(
    state: State<'_, AppState>,
    query: String,
    limit: Option<u32>,
) -> CommandResult<Vec<SearchHit>> {
    flatten(state.store.search(&query, limit.unwrap_or(50)))
}

#[tauri::command]
pub fn list_tags(state: State<'_, AppState>) -> CommandResult<Vec<Tag>> {
    flatten(state.store.list_tags())
}

/// Refreshes the ambient surfaces: a note given or relieved of an
/// attachment tag changes what floats for the app in front.
#[tauri::command]
pub fn set_note_tags<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    note_id: String,
    tag_ids: Vec<String>,
) -> CommandResult<()> {
    mutating(&app, state.store.set_note_tags(&note_id, &tag_ids))
}

#[tauri::command]
pub fn get_note(state: State<'_, AppState>, id: String) -> CommandResult<Option<Note>> {
    flatten(state.store.get_note(&id))
}

#[tauri::command]
pub fn count_notes(state: State<'_, AppState>, filter: NoteFilter) -> CommandResult<u32> {
    flatten(state.store.count_notes(&filter))
}

#[tauri::command]
pub fn archive_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Note> {
    mutating(&app, state.store.archive_note(&id))
}

#[tauri::command]
pub fn unarchive_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Note> {
    mutating(&app, state.store.unarchive_note(&id))
}

/// One transaction for the whole selection. Looping `trash_note` from the UI
/// instead would be N transactions racing each other and N version-vector
/// bumps, which is a sync problem dressed up as a UI convenience.
#[tauri::command]
pub fn bulk_apply<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    ids: Vec<String>,
    action: BulkAction,
) -> CommandResult<u32> {
    mutating(&app, state.store.bulk_apply(&ids, action))
}

/// Exposed as well as scheduled, so the Trash view can offer "empty expired
/// items now" without the UI having to know what the retention window is.
#[tauri::command]
pub fn purge_expired_trash<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> CommandResult<u32> {
    mutating(&app, state.store.purge_expired_trash())
}

/// Your Notes' "Empty trash": every trashed note, deleted for good.
#[tauri::command]
pub fn empty_trash<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> CommandResult<u32> {
    mutating(&app, state.store.empty_trash())
}

/// Every note-to-tag link in one read (Your Notes' tag chips, counts
/// and Group by Tag).
#[tauri::command]
pub fn list_note_tags(state: State<'_, AppState>) -> CommandResult<Vec<NoteTag>> {
    flatten(state.store.list_note_tags())
}

/// Writes a tag with its attachment and refreshes the
/// ambient surfaces: making a tag an attachment tag, changing its app or
/// turning it back into a normal tag changes what floats for the app in
/// front, and that must not wait for the next foreground switch. The four
/// `*_app_binding` commands this replaces are retired.
#[tauri::command]
pub fn upsert_tag<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    tag: Tag,
) -> CommandResult<Tag> {
    mutating(&app, state.store.upsert_tag(&tag))
}

#[tauri::command]
pub fn delete_tag<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<()> {
    mutating(&app, state.store.delete_tag(&id))
}

#[tauri::command]
pub fn tags_for_note(state: State<'_, AppState>, note_id: String) -> CommandResult<Vec<Tag>> {
    flatten(state.store.tags_for_note(&note_id))
}

// -- reminders ---------------------------------------------------------

#[tauri::command]
pub fn create_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    note_id: String,
    draft: ReminderDraft,
) -> CommandResult<Reminder> {
    reminder_mutating(&app, state.store.create_reminder(&note_id, draft))
}

#[tauri::command]
pub fn list_reminders_for_note(
    state: State<'_, AppState>,
    note_id: String,
) -> CommandResult<Vec<Reminder>> {
    flatten(state.store.list_reminders_for_note(&note_id))
}

#[tauri::command]
pub fn list_upcoming_reminders(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> CommandResult<Vec<Reminder>> {
    flatten(state.store.list_upcoming_reminders(limit.unwrap_or(50)))
}

#[tauri::command]
pub fn update_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    draft: ReminderDraft,
) -> CommandResult<Reminder> {
    reminder_mutating(&app, state.store.update_reminder(&id, draft))
}

/// Takes a preset rather than a timestamp: "now" is computed here, on the
/// side that owns the clock, not trusted from the caller. See
/// `pinlo_core::snooze`.
#[tauri::command]
pub fn snooze_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    preset: String,
) -> CommandResult<Reminder> {
    let preset =
        SnoozePreset::parse(&preset).ok_or_else(|| format!("unknown snooze preset: {preset}"))?;
    let until = pinlo_core::snooze::until(preset, pinlo_core::model::now_ms());
    reminder_mutating(&app, state.store.snooze_reminder(&id, until))
}

#[tauri::command]
pub fn complete_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Reminder> {
    reminder_mutating(&app, state.store.complete_reminder(&id))
}

#[tauri::command]
pub fn delete_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<()> {
    reminder_mutating(&app, state.store.delete_reminder(&id))
}

// -- reminders: the six card states -----------------------------------
//
// Each is one `reminder_flow` transition in the core; "now" is stamped here,
// on the side that owns the clock, as `snooze_reminder` already does. Every
// one wakes the scheduler, which is what makes Snooze and Dismiss stop a
// ringing alarm and Ring now ring at once.

/// Dismiss, from any card.
#[tauri::command]
pub fn dismiss_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Reminder> {
    let now = pinlo_core::model::now_ms();
    reminder_mutating(&app, state.store.dismiss_reminder(&id, now))
}

/// Snooze N min. `minutes` absent means the reminder's own snooze length.
#[tauri::command]
pub fn snooze_reminder_for<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    minutes: Option<u32>,
) -> CommandResult<Reminder> {
    let now = pinlo_core::model::now_ms();
    reminder_mutating(&app, state.store.snooze_reminder_for(&id, minutes, now))
}

/// Ring now (the snoozed card): rings immediately.
#[tauri::command]
pub fn ring_reminder_now<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> CommandResult<Reminder> {
    let now = pinlo_core::model::now_ms();
    reminder_mutating(&app, state.store.ring_reminder_now(&id, now))
}

/// Reschedule… (the missed card): `at` is the time the user picked.
#[tauri::command]
pub fn reschedule_reminder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    at: i64,
) -> CommandResult<Reminder> {
    reminder_mutating(&app, state.store.reschedule_reminder(&id, at))
}

/// The Alert popover's Done.
#[tauri::command]
pub fn set_reminder_alert<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    alert: AlertSettings,
) -> CommandResult<Reminder> {
    reminder_mutating(&app, state.store.set_reminder_alert(&id, alert))
}

/// The Alert popover's ▶: plays a voice (or the user's file) once.
#[tauri::command]
pub fn preview_sound(sound: String) -> CommandResult<()> {
    reminders::preview_sound(&sound)
}

/// Stops a preview; never silences a ringing alarm (Snooze/Dismiss do that).
#[tauri::command]
pub fn stop_sound() {
    reminders::stop_sound_preview();
}

/// Every time a reminder comes due in `[from, to)` (epoch ms) — Expanded
/// Home's week strip, recurring rules expanded by the core.
#[tauri::command]
pub fn reminder_occurrences(
    state: State<'_, AppState>,
    from: i64,
    to: i64,
) -> CommandResult<Vec<ReminderOccurrence>> {
    flatten(state.store.reminder_occurrences(from, to))
}

// -- Rediscover and the writing streak --------------------------------

/// Notes recently taken off the desktop, newest first — Expanded Home's "On
/// the desktop". Recorded by the core whenever `on_desktop` goes off.
#[tauri::command]
pub fn recently_left_desktop(state: State<'_, AppState>) -> CommandResult<Vec<LeftDesktop>> {
    flatten(state.store.recently_left_desktop())
}

/// A note was opened in View or Edit. Not an edit — nothing is refreshed.
#[tauri::command]
pub fn mark_note_opened(state: State<'_, AppState>, id: String) -> CommandResult<()> {
    flatten(
        state
            .store
            .mark_note_opened(&id, pinlo_core::model::now_ms()),
    )
}

/// The writing log from `since` (`YYYY-MM-DD`) on.
#[tauri::command]
pub fn list_writing_days(
    state: State<'_, AppState>,
    since: String,
) -> CommandResult<Vec<WritingDay>> {
    flatten(state.store.list_writing_days(&since))
}

// -- export / import ----------------------------------------------------

/// Writes one note to `path` in `format`. The path is chosen by the UI (a
/// native save dialog) and handed back here rather than the bytes being
/// round-tripped through IPC to the webview and back for a plain file write.
///
/// Export, import and Sync now run off the main thread (`async`).
/// As plain commands they ran on it, and a long PDF export held every other
/// command (a 1 ms `has_pin` waited 23.6 s).
#[tauri::command(async)]
pub fn export_note<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    format: ExportFormat,
    path: String,
    typeface: Option<Typeface>,
) -> CommandResult<()> {
    let typeface = typeface.unwrap_or_default();
    let note = flatten(state.store.get_note(&id))?
        .ok_or_else(|| "That note no longer exists.".to_string())?;
    let tags = flatten(state.store.tags_for_note(&id))?;
    let reminders = flatten(state.store.list_reminders_for_note(&id))?;
    let images = crate::images::images_dir(&app);
    if format == ExportFormat::Notion {
        // One note for Notion is still a .zip: the note and its pictures.
        let staging = notion_staging()?;
        let result = write_one(&note, &tags, &reminders, format, &images, &staging, "md")
            .and_then(|_| zip_folder(&staging, Path::new(&path)));
        let _ = std::fs::remove_dir_all(&staging);
        return result;
    }
    let bytes = flatten(pinlo_core::export::destination_bytes_or_own(
        &note,
        &tags,
        &reminders,
        format,
        Some(&images),
        typeface,
    ))?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    if let Some(folder) = Path::new(&path).parent() {
        copy_pictures(&note, format, &images, folder)?;
    }
    Ok(())
}

/// The temporary folder a Notion export is gathered in before it is zipped.
fn notion_staging() -> CommandResult<std::path::PathBuf> {
    let dir = std::env::temp_dir().join(format!(
        "pinlo-notion-{}-{}",
        std::process::id(),
        pinlo_core::model::now_ms()
    ));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// One note into `folder` under its file name, with its pictures.
fn write_one(
    note: &Note,
    tags: &[Tag],
    reminders: &[pinlo_core::Reminder],
    format: ExportFormat,
    images: &Path,
    folder: &Path,
    extension: &str,
) -> CommandResult<()> {
    let bytes = flatten(pinlo_core::export::destination_bytes_or_own(
        note,
        tags,
        reminders,
        format,
        Some(images),
        Typeface::default(),
    ))?;
    let name = format!(
        "{}.{extension}",
        pinlo_core::destinations::human_file_name(&note.title)
    );
    std::fs::write(folder.join(name), bytes).map_err(|e| e.to_string())?;
    copy_pictures(note, format, images, folder)
}

/// Zips everything in `folder` into `zip_path` (a Notion export).
fn zip_folder(folder: &Path, zip_path: &Path) -> CommandResult<()> {
    use std::io::Write;
    let file = std::fs::File::create(zip_path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(file));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut stack = vec![folder.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let mut entries: Vec<_> = std::fs::read_dir(&dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let name = path
                .strip_prefix(folder)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            zip.start_file(name, options).map_err(|e| e.to_string())?;
            zip.write_all(&std::fs::read(&path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        }
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// What Export everything wrote: how many files, and
/// how many locked notes it left out for want of the PIN.
#[derive(Debug, serde::Serialize)]
pub struct ExportReport {
    pub written: u32,
    pub locked_left_out: u32,
    /// Where it went: the `.zip` of a Notion export, else the folder.
    pub path: String,
}

/// Every active-or-archived note, one file per note, into `folder`. Reuses
/// the same slug a sync folder would use for the same note, with a numeric
/// suffix if two notes happen to share a title. Locked notes go in only with
/// the PIN.
#[tauri::command(async)]
pub fn export_all<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    format: ExportFormat,
    folder: String,
    pin: Option<String>,
    grouping: Option<Grouping>,
    typeface: Option<Typeface>,
) -> CommandResult<ExportReport> {
    let images = crate::images::images_dir(&app);
    let style = ExportStyle {
        grouping: grouping.unwrap_or_default(),
        typeface: typeface.unwrap_or_default(),
    };
    export_all_to(
        &state.store,
        format,
        &folder,
        pin.as_deref(),
        Some(&images),
        style,
    )
}

/// How an export is split into files (only for the formats that
/// [`ExportFormat::takes_grouping`]: Word, Google Docs, Obsidian, Notion), and the typeface a Word file is set in.
#[derive(Debug, Clone, Copy, Default)]
struct ExportStyle {
    grouping: Grouping,
    typeface: Typeface,
}

fn export_all_to(
    store: &dyn NoteStore,
    format: ExportFormat,
    folder: &str,
    pin: Option<&str>,
    images: Option<&Path>,
    style: ExportStyle,
) -> CommandResult<ExportReport> {
    let folder = usable_folder(folder)?;
    let with_locked = match pin {
        Some(pin) if !flatten(store.check_pin(pin))? => return Err("Wrong PIN.".to_string()),
        Some(_) => true,
        None => false,
    };
    let (notes, left_out): (Vec<Note>, Vec<Note>) = flatten(store.list_syncable_notes())?
        .into_iter()
        .partition(|note| with_locked || !note.locked);
    let (written, path) = write_export(store, &notes, format, &folder, images, style)?;
    Ok(ExportReport {
        written,
        locked_left_out: left_out.len() as u32,
        path,
    })
}

/// A folder Pinlo may write into, or why not.
/// A full path (an empty or relative one used to land in Pinlo's working
/// folder), made if it is missing, that takes a file. Returns the path as it
/// will be used.
pub(crate) fn usable_folder(folder: &str) -> CommandResult<String> {
    let folder = folder.trim();
    let path = Path::new(folder);
    if folder.is_empty() || !path.is_absolute() {
        return Err("Choose a folder.".to_string());
    }
    // Windows Security's Controlled folder access named when it
    // is the reason, rather than a "can't write" that reads like permissions.
    let unusable = |error: std::io::Error| {
        crate::folder_access::blocked_words(path, &error)
            .unwrap_or_else(|| format!("Pinlo can't write to {folder}."))
    };
    std::fs::create_dir_all(path).map_err(unusable)?;
    let check = path.join(".pinlo-write-check");
    std::fs::write(&check, b"").map_err(unusable)?;
    let _ = std::fs::remove_file(&check);
    Ok(folder.to_string())
}

/// The notes chosen in Your Notes' Select mode (F1.5's bulk Export), one
/// file each into `folder`, named as `export_all` names them. An id that no
/// longer exists is skipped, as `bulk_apply` skips it. Returns how many were
/// written. A locked note is left out: its text never leaves in a
/// bulk export, whatever the UI sends.
#[tauri::command(async)]
pub fn export_notes<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    ids: Vec<String>,
    format: ExportFormat,
    folder: String,
    typeface: Option<Typeface>,
) -> CommandResult<u32> {
    let images = crate::images::images_dir(&app);
    export_notes_to(
        &state.store,
        &ids,
        format,
        &folder,
        Some(&images),
        typeface.unwrap_or_default(),
    )
}

fn export_notes_to(
    store: &dyn NoteStore,
    ids: &[String],
    format: ExportFormat,
    folder: &str,
    images: Option<&Path>,
    typeface: Typeface,
) -> CommandResult<u32> {
    let folder = usable_folder(folder)?;
    let mut notes = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(note) = flatten(store.get_note(id))? {
            if !note.locked {
                notes.push(note);
            }
        }
    }
    let style = ExportStyle {
        grouping: Grouping::PerNote,
        typeface,
    };
    write_export(store, &notes, format, &folder, images, style).map(|(written, _)| written)
}

/// Notes into `folder`, a file per note or, for a format that takes it, per
/// tag or all in one; for Notion all of that goes into
/// one `Pinlo export.zip` there (the next free name, as for any file).
/// Returns how many notes and where.
fn write_export(
    store: &dyn NoteStore,
    notes: &[Note],
    format: ExportFormat,
    folder: &str,
    images: Option<&Path>,
    style: ExportStyle,
) -> CommandResult<(u32, String)> {
    let write_into = |dir: &str| -> CommandResult<(u32, String)> {
        if format.takes_grouping() && style.grouping != Grouping::PerNote {
            write_grouped(store, notes, format, dir, images, style)
        } else {
            let written = write_notes(store, notes, format, dir, images, style.typeface)?;
            Ok((written, dir.to_string()))
        }
    };
    if format != ExportFormat::Notion {
        return write_into(folder);
    }
    let staging = notion_staging()?;
    let result = (|| {
        let (written, _) = write_into(staging.to_str().unwrap_or_default())?;
        let mut zip_path = Path::new(folder).join("Pinlo export.zip");
        let mut n = 2;
        while zip_path.exists() {
            zip_path = Path::new(folder).join(format!("Pinlo export {n}.zip"));
            n += 1;
        }
        zip_folder(&staging, &zip_path)?;
        Ok((written, zip_path.display().to_string()))
    })();
    let _ = std::fs::remove_dir_all(&staging);
    result
}

/// One file per note into `folder`, with each note's reminders,
/// and its pictures copied into `folder/pictures` when `images` is the app's
/// images folder. A name already taken, in this export or by a file already in
/// the folder, takes the next free `-2`, `-3`…: an export never
/// overwrites a file, which could be the user's own edit or, in a notes app's
/// folder, the user's own note.
fn write_notes(
    store: &dyn NoteStore,
    notes: &[Note],
    format: ExportFormat,
    folder: &str,
    images: Option<&Path>,
    typeface: Typeface,
) -> CommandResult<u32> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;

    let mut used_names = std::collections::HashSet::new();
    let mut count = 0u32;
    for note in notes {
        let tags = flatten(store.tags_for_note(&note.id))?;
        let reminders = flatten(store.list_reminders_for_note(&note.id))?;
        let bytes = flatten(pinlo_core::export::destination_bytes_or_own(
            note, &tags, &reminders, format, images, typeface,
        ))?;

        // A destination's file reads like the title ("Trip plan 2.md"); Pinlo's
        // own formats keep sync's short names ("trip-plan-2.md").
        let (stem, joiner) = if format.is_destination() {
            (pinlo_core::destinations::human_file_name(&note.title), " ")
        } else {
            (pinlo_core::export::file_stem(&note.title), "-")
        };
        let file_name = free_name(
            &mut used_names,
            Path::new(folder),
            &stem,
            joiner,
            format.extension(),
        );

        std::fs::write(Path::new(folder).join(&file_name), bytes).map_err(|e| e.to_string())?;
        if let Some(images) = images {
            copy_pictures(note, format, images, Path::new(folder))?;
        }
        count += 1;
    }
    Ok(count)
}

/// `stem.ext`, or the next free `stem{joiner}2.ext`, `…3`: a name neither
/// in `folder` already nor used earlier in this export (case aside, as
/// Windows and macOS compare names). An export never overwrites a file.
fn free_name(
    used: &mut std::collections::HashSet<String>,
    folder: &Path,
    stem: &str,
    joiner: &str,
    extension: &str,
) -> String {
    let mut file_name = format!("{stem}.{extension}");
    let mut suffix = 2;
    while !used.insert(file_name.to_lowercase()) || folder.join(&file_name).exists() {
        file_name = format!("{stem}{joiner}{suffix}.{extension}");
        suffix += 1;
    }
    file_name
}

/// An export split per tag or into one file (Word and Google Docs,
/// Obsidian and Notion): each file holds its notes in reading order
/// (pinned first, then newest), is named by its tag, "Untagged" or "Pinlo
/// notes", and never goes over a file already there. A Markdown file's
/// pictures go once into `folder/pictures`. Returns how many notes went out,
/// and where: the file when there is one, else the folder.
fn write_grouped(
    store: &dyn NoteStore,
    notes: &[Note],
    format: ExportFormat,
    folder: &str,
    images: Option<&Path>,
    style: ExportStyle,
) -> CommandResult<(u32, String)> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let mut library = Vec::with_capacity(notes.len());
    for note in notes {
        let tags = flatten(store.tags_for_note(&note.id))?;
        library.push((note.clone(), tags));
    }
    let groups = pinlo_core::export::group_notes(&library, style.grouping);
    let mut used_names = std::collections::HashSet::new();
    let mut written = Vec::new();
    for group in &groups {
        let bytes = flatten(pinlo_core::export::group_bytes(
            group,
            format,
            style.typeface,
            images,
        ))?;
        let name = free_name(
            &mut used_names,
            Path::new(folder),
            &group.name,
            " ",
            format.extension(),
        );
        let path = Path::new(folder).join(name);
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        written.push(path);
    }
    if let Some(images) = images {
        for note in notes {
            copy_pictures(note, format, images, Path::new(folder))?;
        }
    }
    let where_to = match written.as_slice() {
        [one] => one.display().to_string(),
        _ => folder.to_string(),
    };
    Ok((notes.len() as u32, where_to))
}

/// A note's pictures into `folder/pictures`, for the formats that
/// name them (Markdown, JSON). A picture already there is the same picture:
/// files are named by their own id.
fn copy_pictures(
    note: &Note,
    format: ExportFormat,
    images: &Path,
    folder: &Path,
) -> CommandResult<()> {
    // A PDF and a Word file carry their pictures inside them.
    if matches!(
        format,
        ExportFormat::Pdf | ExportFormat::Word | ExportFormat::GoogleDocs
    ) || note.images.is_empty()
    {
        return Ok(());
    }
    let pictures = folder.join(pinlo_core::sync::PICTURES_DIR);
    for image in &note.images {
        let from = images.join(&image.file);
        let to = pictures.join(&image.file);
        if from.is_file() && !to.exists() {
            std::fs::create_dir_all(&pictures).map_err(|e| e.to_string())?;
            std::fs::copy(&from, &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Imports a `.md` or `.json` export as a **new** note — a fresh id, not the
/// one in the file. That is what distinguishes "import" from folder sync:
/// bringing in someone else's export (or your own from before a reinstall)
/// is a new note in this database, not an attempt to converge with a device
/// that may not exist.
#[tauri::command(async)]
pub fn import_file<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    path: String,
) -> CommandResult<Note> {
    // What the card shows is in words, not the parser's.
    let text = std::fs::read_to_string(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "Pinlo couldn't find that file.".to_string(),
        std::io::ErrorKind::InvalidData => {
            "Pinlo can only import text files (.md or .json).".to_string()
        }
        _ => "Pinlo couldn't open that file.".to_string(),
    })?;
    let file = Path::new(&path);
    let extension = file.extension().and_then(|e| e.to_str()).unwrap_or("");
    let stem = file.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let imported = pinlo_core::export::import_file_text(&text, extension, stem)
        .map_err(|_| "This file isn't a note Pinlo can read.".to_string())?;
    let fm = imported.front_matter;

    let draft = NoteDraft {
        kind: fm.kind,
        title: fm.title.clone(),
        body_md: imported.body_md,
        checklist: fm.checklist.clone(),
        color: Some(fm.color.clone()),
        opacity: Some(fm.opacity),
        pinned: fm.pinned,
        on_desktop: fm.on_desktop,
        emoji: fm.emoji.clone(),
    };
    let created = flatten(state.store.create_note(draft))?;
    if fm.attachment.is_some() {
        flatten(state.store.update_note(NotePatch {
            attach: Some(fm.attachment.clone()),
            ..NotePatch::for_note(created.id.clone())
        }))?;
    }
    // A one-off import never rewrites this device's own tags (`adopt` off):
    // only a tag new here takes the file's attachment.
    flatten(pinlo_core::sync::resolve_tags(
        &state.store,
        &created.id,
        &fm,
        false,
    ))?;
    surfaces::refresh(&app);
    surfaces::board_may_have_changed(&app);

    flatten(state.store.get_note(&created.id))?
        .ok_or_else(|| "note vanished after import".to_string())
}

// -- PIN note lock -------------------------------------------------------

#[tauri::command]
pub fn has_pin(state: State<'_, AppState>) -> CommandResult<bool> {
    flatten(state.store.has_pin())
}

#[tauri::command]
pub fn set_pin(state: State<'_, AppState>, pin: String) -> CommandResult<()> {
    flatten(state.store.set_pin(&pin))
}

#[tauri::command]
pub fn check_pin(state: State<'_, AppState>, pin: String) -> CommandResult<bool> {
    flatten(state.store.check_pin(&pin))
}

#[tauri::command]
pub fn clear_pin(state: State<'_, AppState>, current_pin: String) -> CommandResult<()> {
    flatten(state.store.clear_pin(&current_pin))
}

/// Shows an export in the system's file manager: the folder itself, or the
/// folder a file (a Notion `.zip`) is in.
#[tauri::command]
pub fn show_in_folder(path: String) -> CommandResult<()> {
    let path = Path::new(&path);
    let folder = if path.is_dir() {
        path
    } else {
        path.parent().unwrap_or(path)
    };
    pinlo_platform::apps::open_folder(folder)
}

// -- start with the computer -----------------------------------------

fn autostart<R: Runtime>(
    app: &AppHandle<R>,
) -> CommandResult<tauri::State<'_, tauri_plugin_autostart::AutoLaunchManager>> {
    app.try_state::<tauri_plugin_autostart::AutoLaunchManager>()
        .ok_or_else(|| "Starting with the computer isn't available here.".to_string())
}

/// The released Pinlo's identifier (`tauri.conf.json`).
pub const IDENTIFIER: &str = "com.pinlonotes.desktop";

/// The name of this copy's start-up entry: `Pinlo` is the released
/// app's alone, and every other build (development, test) is `Pinlo (dev)`.
pub fn startup_entry_name(identifier: &str) -> &'static str {
    if identifier == IDENTIFIER {
        "Pinlo"
    } else {
        "Pinlo (dev)"
    }
}

/// At start-up, for a build that is not the released Pinlo: the `Pinlo` entry
/// it wrote before the names split is renamed to its own. Another copy's entry
/// is left as it is.
pub fn move_dev_startup_entry<R: Runtime>(app: &AppHandle<R>) {
    let name = startup_entry_name(&app.config().identifier);
    let released = startup_entry_name(IDENTIFIER);
    if name == released {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    use pinlo_platform::startup;
    if let Err(error) = startup::rename_own_entry(
        startup::RUN_KEY,
        startup::APPROVED_KEY,
        released,
        name,
        &exe,
    ) {
        eprintln!("could not rename this build's start-up entry: {error}");
    }
}

/// Whether Pinlo starts, quietly in the tray, when the user signs in.
#[tauri::command]
pub fn autostart_enabled<R: Runtime>(app: AppHandle<R>) -> CommandResult<bool> {
    autostart(&app)?.is_enabled().map_err(|e| e.to_string())
}

/// Turns starting with the computer on or off; the choice is remembered, so
/// the first-run default never overrides it.
#[tauri::command]
pub fn set_autostart<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    enabled: bool,
) -> CommandResult<bool> {
    let manager = autostart(&app)?;
    let result = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };
    result.map_err(|_| "Pinlo couldn't change how it starts.".to_string())?;
    flatten(state.store.set_setting(settings::AUTOSTART_CHOSEN, "true"))?;
    manager.is_enabled().map_err(|e| e.to_string())
}

/// At start-up: turns starting with the computer on once
/// (on by default, a switch in Settings turns it off). Reminders
/// ring and desktop notes show only while Pinlo runs. Never for a debug
/// build or a `--measure` run, which would point the sign-in entry at a
/// throwaway exe.
///
/// Nor over an entry that is already there: copies of
/// Pinlo with the same entry name ([`startup_entry_name`]) share it, and a
/// test build's first launch once moved an installed Pinlo's start-up over to
/// the test exe. An existing entry may be another copy's, so it is left as it is, and
/// this copy only says so in its own settings.
///
/// Nor for a copy run from a Cargo build folder: a test
/// build's first launch on a computer with no entry yet still set itself to
/// start at sign-in (on Mint one ran hidden for 8 hours). Only an installed
/// Pinlo turns it on by itself; Settings' switch still works for any copy.
pub fn autostart_by_default<R: Runtime>(app: &AppHandle<R>) {
    if cfg!(debug_assertions)
        || std::env::current_exe().is_ok_and(|exe| runs_from_build_folder(&exe))
    {
        return;
    }
    let store = &app.state::<AppState>().store;
    if store
        .get_setting(settings::AUTOSTART_CHOSEN)
        .ok()
        .flatten()
        .is_some()
    {
        return;
    }
    let Ok(manager) = autostart(app) else {
        return;
    };
    if manager.is_enabled().unwrap_or(false) {
        let _ = store.set_setting(settings::AUTOSTART_CHOSEN, "true");
        return;
    }
    if manager.enable().is_ok() {
        let _ = store.set_setting(settings::AUTOSTART_CHOSEN, "true");
    }
}

/// Whether `exe` is Cargo's build output rather than an installed Pinlo:
/// Cargo keeps `.fingerprint` and `deps` beside what it builds, in every
/// profile folder (`target/release`, a custom `CARGO_TARGET_DIR` too), and no
/// installer puts them next to the app.
fn runs_from_build_folder(exe: &std::path::Path) -> bool {
    exe.parent()
        .is_some_and(|dir| dir.join(".fingerprint").is_dir() && dir.join("deps").is_dir())
}

// -- folder sync ---------------------------------------------------------

#[tauri::command]
pub fn get_sync_folder(state: State<'_, AppState>) -> CommandResult<Option<String>> {
    let raw = flatten(state.store.get_setting(settings::SYNC_FOLDER))?;
    Ok(raw.filter(|s| !s.is_empty()))
}

/// `None` turns folder sync off. Wakes the sync thread immediately so a
/// newly chosen folder is watched (and a first pass run) without waiting on
/// the periodic fallback.
#[tauri::command]
pub fn set_sync_folder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    path: Option<String>,
) -> CommandResult<()> {
    // Not Syncthing's own bookkeeping, checked before anything is
    // made there.
    if path
        .as_deref()
        .is_some_and(|p| syncthing_own_folder(Path::new(p.trim())))
    {
        return Err(
            "That's one of Syncthing's own folders (.stfolder or .stversions). \
                    Choose the shared folder itself, or a folder inside it."
                .to_string(),
        );
    }
    // Only a folder Pinlo can write to; turning sync off
    // is `None`.
    let path = path.as_deref().map(usable_folder).transpose()?;
    flatten(
        state
            .store
            .set_setting(settings::SYNC_FOLDER, path.as_deref().unwrap_or("")),
    )?;
    app.state::<Arc<sync::Wake>>().notify();
    Ok(())
}

/// A folder that is, or sits inside, Syncthing's `.stfolder` marker or its
/// `.stversions` archive: Syncthing keeps them for itself, and notes synced
/// there would be versioned away or never shared.
fn syncthing_own_folder(path: &Path) -> bool {
    path.components().any(|part| {
        let name = part.as_os_str().to_string_lossy();
        name.eq_ignore_ascii_case(".stfolder") || name.eq_ignore_ascii_case(".stversions")
    })
}

/// Runs a pass immediately rather than waiting for the background thread, so
/// a Settings-page "Sync now" button can show the user what happened.
#[tauri::command(async)]
pub fn sync_now<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> CommandResult<SyncReport> {
    let folder = flatten(state.store.get_setting(settings::SYNC_FOLDER))?
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "no sync folder is configured".to_string())?;
    let result = pinlo_core::sync::sync_folder_with_pictures(
        &state.store,
        Path::new(&folder),
        Some(&crate::images::images_dir(&app)),
    );
    sync::record(&app, Path::new(&folder), &result);
    flatten(result)
}

// -- device-local UI settings -----------------------------------------
//
// Home's composer remembers the paper colour the gear pinned (or "random").
// That is a device-local preference, and `pinlo-core`'s store already has a
// `settings` table for exactly that class of value — it simply had no way
// through the IPC boundary, because until now only Rust wrote to it.
//
// The pair below is that way through, deliberately **not** a general
// key-value escape hatch: `UI_SETTING_PREFIX` is the whole of what the UI may
// touch, so a later feature cannot quietly start writing the drawer's anchors
// or the PIN hash from JavaScript. Adding a key is one line here; reaching
// past the prefix is a rejected command, not a silent write.
//
// Escalated to the maintainer on 2026-09-28 (widening the IPC surface outlives this
// milestone) and approved.

/// The namespaces the UI may read and write in the settings table: the
/// composer's, the reminder alert defaults
/// (`pinlo_core::store::settings::REMINDER_*`) and Expanded Home's own
/// (F1.3 session 2: which coming-soon banners were dismissed — widened with
/// The maintainer's approval) and Your Notes' sort, group and view
/// (`notes.*` — approved 2026-10-05), and the theme and
/// typeface the native surfaces follow (`appearance.*` — approved
/// 2026-10-06), and focus mode's own (`focus.*`: whether it
/// covers every screen).
const UI_SETTING_PREFIXES: &[&str] = &[
    "compose.",
    "reminders.",
    "home.",
    "notes.",
    "appearance.",
    "focus.",
];

fn check_ui_key(key: &str) -> CommandResult<()> {
    if UI_SETTING_PREFIXES.iter().any(|p| key.starts_with(p)) {
        Ok(())
    } else {
        Err(format!(
            "settings key {key:?} is not one the UI may touch (expected one of {UI_SETTING_PREFIXES:?})"
        ))
    }
}

#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> CommandResult<Option<String>> {
    check_ui_key(&key)?;
    flatten(state.store.get_setting(&key))
}

#[tauri::command]
pub fn set_setting<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, AppState>,
    key: String,
    value: String,
) -> CommandResult<()> {
    check_ui_key(&key)?;
    flatten(state.store.set_setting(&key, &value))?;
    // The native surfaces follow the main window's look the moment it
    // changes, told here rather than polling the table.
    if key.starts_with("appearance.") {
        crate::surfaces::apply_appearance(&app);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{check_ui_key, export_all_to, export_notes_to, in_words, usable_folder};

    #[test]
    fn something_deleted_meanwhile_is_said_in_words() {
        // Not "storage error: FOREIGN KEY constraint failed", not
        // an id.
        use pinlo_core::Error;
        assert_eq!(
            in_words(Error::TagNotFound("t1".into())),
            "That tag no longer exists."
        );
        assert_eq!(
            in_words(Error::NoteNotFound("n1".into())),
            "That note no longer exists."
        );
        assert_eq!(
            in_words(Error::ReminderNotFound("r1".into())),
            "That reminder no longer exists."
        );
        assert_eq!(in_words(Error::NoPinSet), "no PIN is set");
    }
    use pinlo_core::export::{ExportFormat, Typeface};
    use pinlo_core::{NoteDraft, NotePatch, NoteStore, SqliteStore};

    fn lock(store: &SqliteStore, id: &str) {
        store
            .update_note(NotePatch {
                locked: Some(true),
                ..NotePatch::for_note(id)
            })
            .expect("lock");
    }

    /// A fresh folder under the system's temp folder, gone when dropped.
    struct Scratch(std::path::PathBuf);
    impl Scratch {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("pinlo-commands-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).expect("scratch folder");
            Self(path)
        }
        fn path(&self) -> &std::path::Path {
            &self.0
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn files_in(folder: &std::path::Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .expect("folder")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// A copy run from Cargo's build output never turns
    /// start-up on by itself; an installed one does.
    #[test]
    fn a_build_folder_is_told_from_an_installed_app() {
        let scratch = Scratch::new("build-folder");
        let release = scratch.path().join("target-test").join("release");
        std::fs::create_dir_all(release.join(".fingerprint")).expect("fingerprint");
        std::fs::create_dir_all(release.join("deps")).expect("deps");
        assert!(super::runs_from_build_folder(
            &release.join("pinlo-desktop.exe")
        ));

        let installed = scratch.path().join("Programs").join("Pinlo");
        std::fs::create_dir_all(&installed).expect("installed");
        assert!(!super::runs_from_build_folder(&installed.join("Pinlo.exe")));
        assert!(!super::runs_from_build_folder(std::path::Path::new(
            "/usr/bin/pinlo"
        )));

        // This test's own binary runs from Cargo's build output.
        let me = std::env::current_exe().expect("exe");
        assert!(super::runs_from_build_folder(
            me.parent()
                .and_then(|deps| deps.parent())
                .map(|profile| profile.join("x"))
                .as_deref()
                .expect("profile")
        ));
    }

    /// Bulk export leaves a locked note out in the core,
    /// not only in the UI.
    #[test]
    fn export_notes_leaves_locked_notes_out() {
        let store = SqliteStore::open_in_memory().expect("store");
        store.set_pin("2468").expect("pin");
        let open = store
            .create_note(NoteDraft::simple("Open", "a"))
            .expect("a");
        let bank = store
            .create_note(NoteDraft::simple("Bank", "12-34"))
            .expect("b");
        lock(&store, &bank.id);

        let dir = Scratch::new("locked-bulk");
        let ids = vec![open.id.clone(), bank.id.clone()];
        let written = export_notes_to(
            &store,
            &ids,
            ExportFormat::Markdown,
            dir.path().to_str().unwrap(),
            None,
            Typeface::default(),
        )
        .expect("export");
        assert_eq!(written, 1);
        assert_eq!(files_in(dir.path()), vec!["open.md"]);
    }

    /// Export everything takes locked notes only with the
    /// PIN; without it they are left out and counted, and a wrong PIN writes
    /// nothing.
    #[test]
    fn export_everything_needs_the_pin_for_locked_notes() {
        let store = SqliteStore::open_in_memory().expect("store");
        store.set_pin("2468").expect("pin");
        store
            .create_note(NoteDraft::simple("Open", "a"))
            .expect("a");
        let bank = store
            .create_note(NoteDraft::simple("Bank", "12-34"))
            .expect("b");
        lock(&store, &bank.id);

        let without = Scratch::new("without-pin");
        let report = export_all_to(
            &store,
            ExportFormat::Markdown,
            without.path().to_str().unwrap(),
            None,
            None,
            Default::default(),
        )
        .expect("export");
        assert_eq!((report.written, report.locked_left_out), (1, 1));
        assert_eq!(files_in(without.path()), vec!["open.md"]);

        let wrong = Scratch::new("wrong-pin");
        assert!(export_all_to(
            &store,
            ExportFormat::Markdown,
            wrong.path().to_str().unwrap(),
            Some("0000"),
            None,
            Default::default(),
        )
        .is_err());
        assert!(files_in(wrong.path()).is_empty());

        let with = Scratch::new("with-pin");
        let report = export_all_to(
            &store,
            ExportFormat::Markdown,
            with.path().to_str().unwrap(),
            Some("2468"),
            None,
            Default::default(),
        )
        .expect("export");
        assert_eq!((report.written, report.locked_left_out), (2, 0));
    }

    /// Export and sync take only a full path to
    /// a folder that exists or can be made, and that takes a file.
    #[test]
    fn a_folder_must_be_a_full_path_that_takes_a_file() {
        assert!(usable_folder("").is_err());
        assert!(usable_folder("   ").is_err());
        assert!(usable_folder("notes").is_err(), "relative");
        let dir = Scratch::new("folder-check");
        let inside = dir.path().join("new");
        assert!(usable_folder(inside.to_str().unwrap()).is_ok());
        assert!(inside.is_dir(), "made when missing");
        assert!(
            files_in(&inside).is_empty(),
            "the write check leaves nothing"
        );
        let file = dir.path().join("a-file");
        std::fs::write(&file, b"x").expect("file");
        assert!(
            usable_folder(file.to_str().unwrap()).is_err(),
            "a file is not a folder"
        );
    }

    /// Syncthing's own bookkeeping folders, or anything inside
    /// them, are never the sync folder; the shared folder around them is.
    #[test]
    fn syncthings_own_folders_are_refused_as_the_sync_folder() {
        use super::syncthing_own_folder;
        use std::path::Path;
        assert!(syncthing_own_folder(Path::new(r"C:\Sync\Notes\.stfolder")));
        assert!(syncthing_own_folder(Path::new(
            r"C:\Sync\Notes\.STVersions\old"
        )));
        assert!(syncthing_own_folder(Path::new("/home/pat/Sync/.stfolder/")));
        assert!(!syncthing_own_folder(Path::new(r"C:\Sync\Notes")));
        assert!(!syncthing_own_folder(Path::new(
            r"C:\Sync\my.stfolder-notes"
        )));
    }

    #[test]
    fn export_notes_writes_only_the_chosen_notes() {
        let store = SqliteStore::open_in_memory().expect("store");
        let a = store
            .create_note(NoteDraft::simple("Alpha", "a"))
            .expect("a");
        let b = store
            .create_note(NoteDraft::simple("Beta", "b"))
            .expect("b");
        store
            .create_note(NoteDraft::simple("Gamma", "c"))
            .expect("c");

        let folder = std::env::temp_dir().join(format!("pinlo-export-notes-{}", a.id));
        let ids = vec![a.id.clone(), b.id.clone(), "gone".to_string()];
        let written = export_notes_to(
            &store,
            &ids,
            ExportFormat::Markdown,
            folder.to_str().unwrap(),
            None,
            Typeface::default(),
        )
        .expect("export");
        assert_eq!(written, 2, "the missing id is skipped");

        let mut names: Vec<String> = std::fs::read_dir(&folder)
            .expect("folder")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["alpha.md", "beta.md"]);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn the_ui_may_touch_only_its_own_settings() {
        for key in [
            "compose.color",
            "reminders.sound",
            "home.banner.sync",
            "notes.sort",
            "appearance.theme",
            "appearance.typeface",
        ] {
            assert!(check_ui_key(key).is_ok(), "{key} is the UI's");
        }
        // The store's own keys stay out of reach: the drawer's anchors, the
        // PIN hash, and the list of notes taken off the desktop.
        for key in [
            "drawer.anchors",
            "security.pin_hash",
            "desktop.recently_off",
            "homeward",
        ] {
            assert!(check_ui_key(key).is_err(), "{key} is not the UI's");
        }
    }

    /// A second export into the same folder never overwrites a
    /// file; pictures go into `pictures`, reminders into the file.
    #[test]
    fn an_export_never_overwrites_and_carries_pictures_and_reminders() {
        use pinlo_core::model::NoteImage;
        let store = SqliteStore::open_in_memory().expect("store");
        let note = store
            .create_note(NoteDraft::simple("Board", "refs"))
            .expect("note");
        store
            .update_note(NotePatch {
                images: Some(vec![NoteImage {
                    id: "p1".into(),
                    file: "p1.png".into(),
                    width: 1,
                    height: 1,
                }]),
                ..NotePatch::for_note(&note.id)
            })
            .expect("picture");
        store
            .create_reminder(
                &note.id,
                pinlo_core::ReminderDraft {
                    kind: pinlo_core::ReminderKind::Clock,
                    fire_at: 4_000_000_000_000,
                    rrule: None,
                    alert: None,
                },
            )
            .expect("reminder");
        let images = Scratch::new("images");
        std::fs::write(images.path().join("p1.png"), b"png").expect("picture file");
        let out = Scratch::new("no-overwrite");
        let folder = out.path().to_str().unwrap();
        std::fs::write(out.path().join("board.md"), b"MY OWN NOTE").expect("theirs");

        let ids = vec![note.id.clone()];
        export_notes_to(
            &store,
            &ids,
            ExportFormat::Markdown,
            folder,
            Some(images.path()),
            Typeface::default(),
        )
        .expect("export");
        export_notes_to(
            &store,
            &ids,
            ExportFormat::Markdown,
            folder,
            Some(images.path()),
            Typeface::default(),
        )
        .expect("again");

        assert_eq!(
            std::fs::read(out.path().join("board.md")).expect("kept"),
            b"MY OWN NOTE"
        );
        assert_eq!(
            files_in(out.path()),
            vec!["board-2.md", "board-3.md", "board.md", "pictures"]
        );
        assert_eq!(
            std::fs::read(out.path().join("pictures").join("p1.png")).expect("copied"),
            b"png"
        );
        let text = std::fs::read_to_string(out.path().join("board-2.md")).expect("read");
        assert!(text.contains("file: \"p1.png\""), "{text}");
        assert!(text.contains("reminders:\n  - at: 4000000000000"), "{text}");
    }

    /// Each destination as that app takes it. Obsidian: files named
    /// by the title, pictures beside them; Word: a .docx with the picture
    /// inside; Notion: one Pinlo export.zip holding the notes and pictures.
    #[test]
    fn each_destination_is_written_as_its_app_takes_it() {
        use pinlo_core::model::NoteImage;
        let store = SqliteStore::open_in_memory().expect("store");
        let note = store
            .create_note(NoteDraft::simple("Mood board: refs", "look"))
            .expect("note");
        store
            .update_note(NotePatch {
                images: Some(vec![NoteImage {
                    id: "p1".into(),
                    file: "p1.png".into(),
                    width: 2,
                    height: 2,
                }]),
                ..NotePatch::for_note(&note.id)
            })
            .expect("picture");
        let images = Scratch::new("dest-images");
        std::fs::write(images.path().join("p1.png"), b"png").expect("picture file");
        let ids = vec![note.id.clone()];

        let obsidian = Scratch::new("dest-obsidian");
        export_notes_to(
            &store,
            &ids,
            ExportFormat::Obsidian,
            obsidian.path().to_str().unwrap(),
            Some(images.path()),
            Typeface::default(),
        )
        .expect("obsidian");
        assert_eq!(
            files_in(obsidian.path()),
            vec!["Mood board refs.md", "pictures"]
        );

        let word = Scratch::new("dest-word");
        export_notes_to(
            &store,
            &ids,
            ExportFormat::Word,
            word.path().to_str().unwrap(),
            Some(images.path()),
            Typeface::default(),
        )
        .expect("word");
        assert_eq!(files_in(word.path()), vec!["Mood board refs.docx"]);
        let docx = std::fs::File::open(word.path().join("Mood board refs.docx")).expect("docx");
        let mut archive = zip::ZipArchive::new(docx).expect("a zip");
        assert!(
            archive.by_name("word/media/image1.png").is_ok(),
            "the picture is inside"
        );

        let notion = Scratch::new("dest-notion");
        let report = export_all_to(
            &store,
            ExportFormat::Notion,
            notion.path().to_str().unwrap(),
            None,
            Some(images.path()),
            Default::default(),
        )
        .expect("notion");
        assert_eq!(files_in(notion.path()), vec!["Pinlo export.zip"]);
        assert!(report.path.ends_with("Pinlo export.zip"));
        let zip = std::fs::File::open(notion.path().join("Pinlo export.zip")).expect("zip");
        let mut archive = zip::ZipArchive::new(zip).expect("a zip");
        let mut names: Vec<String> = (0..archive.len())
            .map(|i| {
                archive
                    .by_index(i)
                    .expect("entry")
                    .name()
                    .expect("name")
                    .into_owned()
            })
            .collect();
        names.sort();
        assert_eq!(names, vec!["Mood board refs.md", "pictures/p1.png"]);
    }
}

/// Export everything to Word or Google Docs, a file per tag or one
/// file for all, in the typeface picked in Settings.
#[cfg(test)]
mod grouped_export_tests {
    use super::{export_all_to, ExportStyle};
    use pinlo_core::export::{ExportFormat, Grouping, Typeface};
    use pinlo_core::model::Tag;
    use pinlo_core::{NoteDraft, NoteStore, SqliteStore};
    use std::io::Read;

    fn library() -> SqliteStore {
        let store = SqliteStore::open_in_memory().expect("store");
        let work = store
            .upsert_tag(&Tag {
                id: "work".into(),
                name: "Work".into(),
                color: "#000000".into(),
                ..Default::default()
            })
            .expect("tag");
        let home = store
            .upsert_tag(&Tag {
                id: "home".into(),
                name: "Home / Family".into(),
                color: "#000000".into(),
                ..Default::default()
            })
            .expect("tag");
        let both = store
            .create_note(NoteDraft::simple("Both", "in two files"))
            .expect("note");
        store
            .set_note_tags(&both.id, &[work.id.clone(), home.id.clone()])
            .expect("tags");
        let only = store
            .create_note(NoteDraft::simple("Work only", "w"))
            .expect("note");
        store
            .set_note_tags(&only.id, std::slice::from_ref(&work.id))
            .expect("tags");
        store
            .create_note(NoteDraft::simple("Loose", "no tag"))
            .expect("note");
        store
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let path =
            std::env::temp_dir().join(format!("pinlo-grouped-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("folder");
        path
    }

    fn names(folder: &std::path::Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .expect("folder")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn document(path: &std::path::Path) -> String {
        let file = std::fs::File::open(path).expect("docx");
        let mut archive = zip::ZipArchive::new(file).expect("a zip");
        let mut text = String::new();
        archive
            .by_name("word/document.xml")
            .expect("document")
            .read_to_string(&mut text)
            .expect("utf-8");
        text
    }

    fn style(grouping: Grouping, typeface: Typeface) -> ExportStyle {
        ExportStyle { grouping, typeface }
    }

    #[test]
    fn a_file_per_tag_puts_a_note_in_each_of_its_tags() {
        let store = library();
        let folder = scratch("per-tag");
        let report = export_all_to(
            &store,
            ExportFormat::Word,
            folder.to_str().unwrap(),
            None,
            None,
            style(Grouping::PerTag, Typeface::Comfortaa),
        )
        .expect("export");
        assert_eq!(report.written, 3, "notes, not files");
        assert_eq!(
            names(&folder),
            ["Home Family.docx", "Untagged.docx", "Work.docx"]
        );
        let work = document(&folder.join("Work.docx"));
        assert!(work.contains(">Both<") && work.contains(">Work only<"));
        assert!(!work.contains(">Loose<"));
        let home = document(&folder.join("Home Family.docx"));
        assert!(
            home.contains(">Home / Family<"),
            "the tag as written inside"
        );
        assert!(home.contains(">Both<") && !home.contains(">Work only<"));
        assert!(document(&folder.join("Untagged.docx")).contains(">Loose<"));
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn one_file_holds_every_note_and_never_overwrites() {
        let store = library();
        let folder = scratch("one-file");
        std::fs::write(folder.join("Pinlo notes.docx"), b"MINE").expect("theirs");
        let report = export_all_to(
            &store,
            ExportFormat::GoogleDocs,
            folder.to_str().unwrap(),
            None,
            None,
            style(Grouping::OneFile, Typeface::Outfit),
        )
        .expect("export");
        assert_eq!(report.written, 3);
        assert!(
            report.path.ends_with("Pinlo notes 2.docx"),
            "Show the file shows the file: {}",
            report.path
        );
        assert_eq!(
            std::fs::read(folder.join("Pinlo notes.docx")).expect("kept"),
            b"MINE"
        );
        let text = document(&folder.join("Pinlo notes 2.docx"));
        for title in [">Both<", ">Work only<", ">Loose<"] {
            assert!(text.contains(title), "{title}");
        }
        let file = std::fs::File::open(folder.join("Pinlo notes 2.docx")).expect("docx");
        let mut archive = zip::ZipArchive::new(file).expect("zip");
        let mut table = String::new();
        archive
            .by_name("word/fontTable.xml")
            .expect("fonts")
            .read_to_string(&mut table)
            .expect("utf-8");
        assert!(
            table.contains(r#"w:name="Outfit""#) && table.contains(r#"w:name="IBM Plex Sans""#)
        );
        let _ = std::fs::remove_dir_all(&folder);
    }

    /// The library with a picture on "Both" (in two tag files), and the
    /// app's images folder holding it.
    fn library_with_a_picture(name: &str) -> (SqliteStore, std::path::PathBuf) {
        use pinlo_core::model::NoteImage;
        use pinlo_core::NotePatch;
        let store = library();
        let both = store
            .list_syncable_notes()
            .expect("notes")
            .into_iter()
            .find(|n| n.title == "Both")
            .expect("Both");
        store
            .update_note(NotePatch {
                images: Some(vec![NoteImage {
                    id: "p1".into(),
                    file: "p1.png".into(),
                    width: 2,
                    height: 2,
                }]),
                ..NotePatch::for_note(&both.id)
            })
            .expect("picture");
        let images = scratch(name);
        std::fs::write(images.join("p1.png"), b"png").expect("picture file");
        (store, images)
    }

    fn read(path: &std::path::Path) -> String {
        std::fs::read_to_string(path).expect("text")
    }

    /// Obsidian per tag — a `.md` per tag with the tag as its
    /// property, a `## ` section per note, the picture copied once.
    #[test]
    fn obsidian_per_tag_is_a_file_per_tag_with_its_pictures_once() {
        let (store, images) = library_with_a_picture("obsidian-images");
        let folder = scratch("obsidian-per-tag");
        let report = export_all_to(
            &store,
            ExportFormat::Obsidian,
            folder.to_str().unwrap(),
            None,
            Some(&images),
            style(Grouping::PerTag, Typeface::default()),
        )
        .expect("export");
        assert_eq!(report.written, 3, "notes, not files");
        assert_eq!(
            report.path,
            folder.to_str().unwrap(),
            "three files: the folder"
        );
        assert_eq!(
            names(&folder),
            ["Home Family.md", "Untagged.md", "Work.md", "pictures"]
        );
        assert_eq!(names(&folder.join("pictures")), ["p1.png"]);

        let work = read(&folder.join("Work.md"));
        assert!(
            work.starts_with("---\ntags:\n  - Work\nnotes: 2\n"),
            "{work}"
        );
        let both = &work[work.find("\n## Both\n\n").expect("Both") + 10..];
        let details = both.lines().next().expect("details");
        assert!(
            details.contains("#Work")
                && details.contains("#Home-/-Family")
                && details.contains("*Created "),
            "its tags and dates: {details}"
        );
        assert!(work.contains("\n## Work only\n"));
        assert!(work.contains("![](pictures/p1.png)"));
        assert!(work.contains("\n\n---\n\n## "), "a rule between notes");
        assert!(!work.contains("Loose"));
        let home = read(&folder.join("Home Family.md"));
        assert!(
            home.starts_with("---\ntags:\n  - Home-/-Family\nnotes: 1\n"),
            "{home}"
        );
        assert!(home.contains("\n## Both\n") && home.contains("![](pictures/p1.png)"));
        let untagged = read(&folder.join("Untagged.md"));
        assert!(
            untagged.starts_with("---\nnotes: 1\n"),
            "no tag: {untagged}"
        );
        assert!(untagged.contains("\n## Loose\n"));
        let _ = std::fs::remove_dir_all(&folder);
        let _ = std::fs::remove_dir_all(&images);
    }

    /// Obsidian in one file, never over a file already there.
    #[test]
    fn obsidian_one_file_never_overwrites() {
        let store = library();
        let folder = scratch("obsidian-one-file");
        std::fs::write(folder.join("Pinlo notes.md"), b"MINE").expect("theirs");
        let report = export_all_to(
            &store,
            ExportFormat::Obsidian,
            folder.to_str().unwrap(),
            None,
            None,
            style(Grouping::OneFile, Typeface::default()),
        )
        .expect("export");
        assert_eq!(report.written, 3);
        assert!(report.path.ends_with("Pinlo notes 2.md"), "{}", report.path);
        assert_eq!(
            std::fs::read(folder.join("Pinlo notes.md")).expect("kept"),
            b"MINE"
        );
        let text = read(&folder.join("Pinlo notes 2.md"));
        assert!(text.starts_with("---\nnotes: 3\nexported: "), "{text}");
        for title in ["\n## Both\n", "\n## Work only\n", "\n## Loose\n"] {
            assert!(text.contains(title), "{title}");
        }
        assert_eq!(text.matches("\n\n---\n\n## ").count(), 2);
        let _ = std::fs::remove_dir_all(&folder);
    }

    fn zip_entries(path: &std::path::Path) -> (Vec<String>, zip::ZipArchive<std::fs::File>) {
        let file = std::fs::File::open(path).expect("zip");
        let mut archive = zip::ZipArchive::new(file).expect("a zip");
        let mut names: Vec<String> = (0..archive.len())
            .map(|i| {
                archive
                    .by_index(i)
                    .expect("entry")
                    .name()
                    .expect("name")
                    .into_owned()
            })
            .collect();
        names.sort();
        (names, archive)
    }

    fn entry_text(archive: &mut zip::ZipArchive<std::fs::File>, name: &str) -> String {
        let mut text = String::new();
        archive
            .by_name(name)
            .expect(name)
            .read_to_string(&mut text)
            .expect("utf-8");
        text
    }

    /// Notion per tag or in one file — still one `Pinlo
    /// export.zip`, holding a page per tag (or one page) and the pictures
    /// its links point at.
    #[test]
    fn notion_groups_go_into_the_one_zip_with_their_pictures() {
        let (store, images) = library_with_a_picture("notion-images");
        let folder = scratch("notion-grouped");
        let report = export_all_to(
            &store,
            ExportFormat::Notion,
            folder.to_str().unwrap(),
            None,
            Some(&images),
            style(Grouping::PerTag, Typeface::default()),
        )
        .expect("export");
        assert_eq!(report.written, 3);
        assert!(report.path.ends_with("Pinlo export.zip"), "{}", report.path);
        assert_eq!(
            names(&folder),
            ["Pinlo export.zip"],
            "nothing else beside it"
        );
        let (entries, mut archive) = zip_entries(&folder.join("Pinlo export.zip"));
        assert_eq!(
            entries,
            [
                "Home Family.md",
                "Untagged.md",
                "Work.md",
                "pictures/p1.png"
            ]
        );
        let work = entry_text(&mut archive, "Work.md");
        assert!(work.starts_with("# Both\n\n#"), "no page title: {work}");
        assert!(work.contains("![](pictures/p1.png)"));
        assert!(work.contains("\n\n---\n\n# Work only\n"));

        let report = export_all_to(
            &store,
            ExportFormat::Notion,
            folder.to_str().unwrap(),
            None,
            Some(&images),
            style(Grouping::OneFile, Typeface::default()),
        )
        .expect("export");
        assert!(
            report.path.ends_with("Pinlo export 2.zip"),
            "never overwrites"
        );
        let (entries, mut archive) = zip_entries(&folder.join("Pinlo export 2.zip"));
        assert_eq!(entries, ["Pinlo notes.md", "pictures/p1.png"]);
        let page = entry_text(&mut archive, "Pinlo notes.md");
        assert_eq!(page.matches("\n\n---\n\n# ").count(), 2, "{page}");
        let _ = std::fs::remove_dir_all(&folder);
        let _ = std::fs::remove_dir_all(&images);
    }

    #[test]
    fn pinlos_own_formats_ignore_grouping() {
        let store = library();
        let folder = scratch("md-ignores-grouping");
        export_all_to(
            &store,
            ExportFormat::Markdown,
            folder.to_str().unwrap(),
            None,
            None,
            style(Grouping::OneFile, Typeface::Outfit),
        )
        .expect("export");
        assert_eq!(names(&folder).len(), 3, "a file per note, as always");
        let _ = std::fs::remove_dir_all(&folder);
    }
}
