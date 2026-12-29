//! Folder sync: one Markdown file per note in a folder the user points at
//! their own Dropbox/Drive/OneDrive/Syncthing folder ("Sync
//! design" — free tier). The desktop shell owns *when* this runs (a
//! `notify` watcher plus a manual "sync now"); everything here is a pure
//! function of a [`NoteStore`] and a directory, which is what makes the
//! convergence tests below possible without a filesystem watcher or two
//! real machines.
//!
//! The file format is [`crate::export::note_to_markdown`] — the same
//! function the "Export as Markdown" button calls. That is deliberate
//! (the plan's M5 trap: don't build two serializers that could drift), and
//! it is also what makes a synced file something a user can open and read
//! in any text editor, per the doc's own "human-readable, git-friendly"
//! requirement.
//!
//! **What a sync pass decides, per note:**
//! - No file yet → write one.
//! - File exists, vectors agree with what we last synced → nothing moved,
//!   skip (do not rewrite an untouched file every pass).
//! - Local is ahead of the file → overwrite the file.
//! - The file is ahead of local → import it.
//! - Neither dominates (both sides edited since the last sync) → a real
//!   conflict. The peer's content stays canonical in the main file; this
//!   device's own edit is preserved in a
//!   `<title>-<id>.conflict-<device>-<timestamp>.md` copy for the user to
//!   reconcile by hand, and the two version vectors are merged so the same
//!   pair of edits does not re-trigger a conflict on every later pass.
//!
//! **Not handled in v1 — deletions.** Trashing a note does not remove its
//! file, and removing a file does not delete the note. Tombstone
//! propagation (a delete racing a concurrent edit on a peer, how long a
//! tombstone survives before being forgotten) is a real design problem this
//! milestone did not scope.
//! What does hold: a note **deleted for good** on
//! this device has its file removed at the next pass and is remembered
//! (`SyncTombstone`, local only), so it never comes back here — even when a
//! peer, which keeps its copy, writes the file again.
//!
//! **Not handled in v1 — a rename racing a peer's edit.** Retitling a note
//! changes its file name (titles are part of the name, for a folder a human
//! actually wants to browse). If a peer edits the *old*-named file between
//! this device's rename and its next sync pass, that edit is superseded
//! rather than diffed, because the old file is simply removed once the new
//! one is written. Worth hardening if this proves not to be an edge case in
//! practice.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use crate::error::{Error, Result};
use crate::export::{self, ImportedNote};
use crate::model::{new_id, now_ms, Note, Tag, TagKind, VersionOrder};
use crate::store::NoteStore;

/// What one call to [`sync_folder`] did — enough for a UI toast or a log
/// line, and enough for a test to assert on without inspecting the folder.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct SyncReport {
    /// Files (over)written because the local note was ahead.
    pub written: u32,
    /// New notes created locally from a file this device had never seen.
    pub imported_new: u32,
    /// Existing local notes updated from a file that was ahead of them.
    pub updated_local: u32,
    /// Conflict-copy file names written this pass.
    pub conflicts: Vec<String>,
    /// `.md` files this pass could not read as a note (not UTF-8, or
    /// not front matter Pinlo can parse), left as they are. A note whose
    /// own file is one of them does not sync until the file is fixed.
    #[serde(default)]
    pub skipped: Vec<String>,
}

/// Runs one bidirectional sync pass between `store` and `folder`.
///
/// Safe to call repeatedly (a watcher firing on every filesystem event, a
/// user pressing "Sync now"): an unchanged note costs one file read and
/// nothing else.
pub fn sync_folder(store: &dyn NoteStore, folder: &Path) -> Result<SyncReport> {
    sync_folder_with_pictures(store, folder, None)
}

/// The sync folder's pictures, one file per picture, named as the app's own
/// images folder names them.
pub const PICTURES_DIR: &str = "pictures";

/// [`sync_folder`], with the app's images folder: a note's pictures travel
/// through `<folder>/pictures`, copied out when this device has them and the
/// folder doesn't, and in when the folder has them and this device doesn't.
/// A note whose picture hasn't arrived yet (a sync client can deliver the
/// note's file first) keeps the reference and picks the file up at a later
/// pass.
pub fn sync_folder_with_pictures(
    store: &dyn NoteStore,
    folder: &Path,
    images: Option<&Path>,
) -> Result<SyncReport> {
    if !folder.exists() && folder_in_use(store)? {
        return Err(Error::SyncFolderMissing(folder.display().to_string()));
    }
    fs::create_dir_all(folder)?;
    let mut report = SyncReport::default();
    let mut seen_files: HashSet<String> = HashSet::new();
    let deleted = remove_deleted_files(store, folder)?;
    let mut index = FolderIndex::default();

    for note in store.list_syncable_notes()? {
        let tags = store.tags_for_note(&note.id)?;
        sync_one_note(
            store,
            folder,
            &note,
            &tags,
            &mut report,
            &mut seen_files,
            &mut index,
        )?;
    }

    import_unseen_files(store, folder, &seen_files, &deleted, &mut report)?;
    if let Some(images) = images {
        sync_pictures(store, folder, images)?;
    }
    Ok(report)
}

/// Copies each unlocked note's pictures to whichever side lacks them. Picture
/// files never change once added (each is named by its own id), so a file
/// that exists on a side is that picture.
fn sync_pictures(store: &dyn NoteStore, folder: &Path, images: &Path) -> Result<()> {
    let shared = folder.join(PICTURES_DIR);
    for note in store.list_syncable_notes()? {
        if note.locked {
            continue;
        }
        for image in &note.images {
            if !crate::model::is_image_file_name(&image.file) {
                continue;
            }
            let here = images.join(&image.file);
            let there = shared.join(&image.file);
            if here.is_file() && !there.exists() {
                fs::create_dir_all(&shared)?;
                copy_whole(&here, &there)?;
            } else if !here.exists() && there.is_file() {
                fs::create_dir_all(images)?;
                copy_whole(&there, &here)?;
            }
        }
    }
    Ok(())
}

/// Copies through a temporary name, so a copy cut off half way is never
/// taken for the picture.
fn copy_whole(from: &Path, to: &Path) -> Result<()> {
    let partial = to.with_extension("partial");
    fs::copy(from, &partial)?;
    fs::rename(&partial, to)?;
    Ok(())
}

/// Whether this device has synced with a folder before, so a
/// missing folder is one that vanished rather than one not made yet.
fn folder_in_use(store: &dyn NoteStore) -> Result<bool> {
    for note in store.list_syncable_notes()? {
        if store.get_sync_state(&note.id)?.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The files of notes deleted for good on this device go, once —
/// a peer that still has the note may write its file back, and that copy is
/// then left alone (deletions are not synced). Returns every deleted note's
/// id, which the pass must never take in again.
fn remove_deleted_files(store: &dyn NoteStore, folder: &Path) -> Result<HashSet<String>> {
    let mut tombstones = store.sync_tombstones()?;
    let mut changed = false;
    for tombstone in &mut tombstones {
        let Some(file_name) = tombstone.file_name.take() else {
            continue;
        };
        changed = true;
        // Never a file of a note this device still has, and only the file
        // that is still that note's (a name the user reused stays).
        if store.get_note(&tombstone.note_id)?.is_some() {
            continue;
        }
        let path = folder.join(&file_name);
        let is_its_file =
            read_note_file(&path).is_some_and(|file| file.front_matter.id == tombstone.note_id);
        if is_its_file {
            fs::remove_file(&path)?;
        }
    }
    if changed {
        store.set_sync_tombstones(&tombstones)?;
    }
    Ok(tombstones.into_iter().map(|t| t.note_id).collect())
}

/// A conflict copy waiting for the user, never read in as a note: Pinlo's own
/// (`<name>.conflict-<device>-<ms>.md`) or Syncthing's
/// (`<name>.sync-conflict-<date>-<time>-<device>.md`).
pub fn is_conflict_copy(file_name: &str) -> bool {
    file_name.ends_with(".md")
        && (file_name.contains(".conflict-") || file_name.contains(".sync-conflict-"))
}

/// Which note file holds which note, read only when a pass needs it: when a
/// note's file is not under the name its title gives, because a peer renamed
/// the note and wrote it under the new title.
#[derive(Default)]
struct FolderIndex(Option<std::collections::HashMap<String, String>>);

impl FolderIndex {
    fn file_of(&mut self, folder: &Path, note_id: &str) -> Result<Option<String>> {
        if self.0.is_none() {
            let mut by_id = std::collections::HashMap::new();
            for entry in fs::read_dir(folder)? {
                let name = entry?.file_name().to_string_lossy().into_owned();
                if !name.ends_with(".md") || is_conflict_copy(&name) {
                    continue;
                }
                if let Some(file) = read_note_file(&folder.join(&name)) {
                    by_id.entry(file.front_matter.id).or_insert(name);
                }
            }
            self.0 = Some(by_id);
        }
        Ok(self
            .0
            .as_ref()
            .and_then(|by_id| by_id.get(note_id).cloned()))
    }
}

fn sync_one_note(
    store: &dyn NoteStore,
    folder: &Path,
    note: &Note,
    tags: &[Tag],
    report: &mut SyncReport,
    seen_files: &mut HashSet<String>,
    index: &mut FolderIndex,
) -> Result<()> {
    let desired_name = file_name_for(note);
    let state = store.get_sync_state(&note.id)?;

    // A locked note's text never goes into the folder.
    // The first pass after it is locked removes its file and forgets it, so a
    // peer that still has it unlocked (the lock is per device) may write the
    // file back, and this pass leaves that copy alone rather than the two
    // devices removing and rewriting it every pass. Unlocked, it starts over.
    if note.locked {
        seen_files.insert(desired_name);
        if let Some(prev) = state {
            let path = folder.join(&prev.file_name);
            if read_note_file(&path).is_some_and(|file| file.front_matter.id == note.id) {
                fs::remove_file(&path)?;
            }
            store.delete_sync_state(&note.id)?;
        }
        return Ok(());
    }

    if let Some(prev) = &state {
        if prev.file_name != desired_name {
            let old_path = folder.join(&prev.file_name);
            if old_path.exists() {
                fs::remove_file(&old_path)?;
            }
        }
    }

    // The note's file is normally under the name its title gives. When it
    // isn't, a peer may have renamed the note: its file is under the peer's
    // title, and it is compared like any other, never written over by this
    // device's older copy under the old name.
    let mut file_name = desired_name.clone();
    if !folder.join(&file_name).exists() {
        if let Some(other) = index.file_of(folder, &note.id)? {
            file_name = other;
        }
    }
    let path = folder.join(&file_name);
    seen_files.insert(desired_name.clone());
    seen_files.insert(file_name.clone());

    if !path.exists() {
        write_note_file(&path, note, tags)?;
        store.set_sync_state(&crate::model::SyncState {
            note_id: note.id.clone(),
            file_name: desired_name,
            synced_vector: note.version_vector.clone(),
        })?;
        report.written += 1;
        return Ok(());
    }

    // A file that no longer reads as a note is skipped and named,
    // never overwritten: it may hold a peer's edit a tool mangled, which
    // the user can still recover by hand. The rest of the pass goes on.
    let Some(imported) = read_note_file(&path) else {
        report.skipped.push(desired_name);
        return Ok(());
    };
    let remote_vector = imported.front_matter.version_vector.clone();
    let synced_vector = state.map(|s| s.synced_vector).unwrap_or_default();

    if remote_vector == synced_vector && note.version_vector == synced_vector {
        return Ok(());
    }

    match note.version_vector.compare(&remote_vector) {
        VersionOrder::Equal => {
            store.set_sync_state(&crate::model::SyncState {
                note_id: note.id.clone(),
                file_name,
                synced_vector: remote_vector,
            })?;
        }
        VersionOrder::Ahead => {
            write_note_file(&folder.join(&desired_name), note, tags)?;
            if file_name != desired_name {
                fs::remove_file(&path)?;
            }
            store.set_sync_state(&crate::model::SyncState {
                note_id: note.id.clone(),
                file_name: desired_name,
                synced_vector: note.version_vector.clone(),
            })?;
            report.written += 1;
        }
        VersionOrder::Behind => {
            apply_incoming(store, note, imported)?;
            store.set_sync_state(&crate::model::SyncState {
                note_id: note.id.clone(),
                file_name,
                synced_vector: remote_vector,
            })?;
            report.updated_local += 1;
        }
        VersionOrder::Concurrent => {
            let conflict_name = conflict_file_name(&desired_name, store.device_id());
            write_note_file(&folder.join(&conflict_name), note, tags)?;
            seen_files.insert(conflict_name.clone());

            let merged_vector = note.version_vector.merge(&remote_vector);
            apply_incoming(store, note, imported)?;
            let mut merged = store
                .get_note(&note.id)?
                .ok_or_else(|| Error::Sync("note vanished mid-sync".to_string()))?;
            merged.version_vector = merged_vector.clone();
            store.apply_synced_note(merged)?;

            store.set_sync_state(&crate::model::SyncState {
                note_id: note.id.clone(),
                file_name,
                synced_vector: merged_vector,
            })?;
            report.conflicts.push(conflict_name);
        }
    }

    Ok(())
}

/// Applies a peer's file onto the local note. `locked` is deliberately
/// carried over from `existing` rather than the file: it is a device-local
/// access-control bit, not portable data, and it is not part of the front
/// matter [`export`] writes.
fn apply_incoming(store: &dyn NoteStore, existing: &Note, imported: ImportedNote) -> Result<()> {
    let fm = imported.front_matter.clone();
    let mut updated = Note {
        id: existing.id.clone(),
        kind: fm.kind,
        title: fm.title,
        body_md: imported.body_md,
        checklist: fm.checklist,
        color: fm.color,
        opacity: fm.opacity,
        pinned: fm.pinned,
        on_desktop: fm.on_desktop,
        locked: existing.locked,
        created_at: fm.created_at,
        updated_at: fm.updated_at,
        archived_at: existing.archived_at,
        trashed_at: existing.trashed_at,
        device_id: fm.device_id,
        version_vector: fm.version_vector,
        overlay_x: existing.overlay_x,
        overlay_y: existing.overlay_y,
        overlay_w: existing.overlay_w,
        overlay_h: existing.overlay_h,
        overlay_open: existing.overlay_open,
        overlay_full: existing.overlay_full,
        overlay_picture: existing.overlay_picture,
        overlay_text: existing.overlay_text,
        // Pictures travel now. A file written before
        // has no list, and then this device keeps what it has.
        images: fm.images.clone().unwrap_or_else(|| existing.images.clone()),
        // Device-local, like the overlay position above: a peer's edit must
        // not reshuffle this device's manual board order.
        sort_index: existing.sort_index,
        // Device-local too: opening a note here is not news to a peer.
        opened_at: existing.opened_at,
        // Synced: the same app on a peer is the same app here.
        attached_platform: None,
        attached_target: None,
        attached_label: None,
        // Synced, as the title is.
        emoji: fm.emoji.clone(),
    };
    updated.set_attachment(fm.attachment);
    store.apply_synced_note(updated)?;
    resolve_synced_tags(store, &existing.id, &imported.front_matter)
}

/// A peer's tags, applied without versioning the note again: a
/// tag change versions a note, but these tags arrive with the version the
/// file already carries, and bumping it would send the note back to the
/// peer, pass after pass.
fn resolve_synced_tags(
    store: &dyn NoteStore,
    note_id: &str,
    fm: &export::NoteFrontMatter,
) -> Result<()> {
    resolve_tags(store, note_id, fm, true)?;
    if let Some(mut note) = store.get_note(note_id)? {
        if note.version_vector != fm.version_vector {
            note.version_vector = fm.version_vector.clone();
            store.apply_synced_note(note)?;
        }
    }
    Ok(())
}

/// Files present in the folder that no known note claimed this pass: a new
/// note from a peer this device has never seen.
fn import_unseen_files(
    store: &dyn NoteStore,
    folder: &Path,
    seen_files: &HashSet<String>,
    deleted: &HashSet<String>,
    report: &mut SyncReport,
) -> Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.ends_with(".md") || is_conflict_copy(name) || seen_files.contains(name) {
            continue;
        }

        let Some(imported) = read_note_file(&path) else {
            report.skipped.push(name.to_string());
            continue;
        };
        // Any note this device has is not new, Trash included: a trashed
        // note's file stays in the folder (deletions are not synced), and
        // reading it as new brought the note back out of Trash, unlocked and
        // without its pictures.
        if store.get_note(&imported.front_matter.id)?.is_some() {
            continue;
        }
        // Nor a note deleted for good here: a peer's copy of its
        // file is not a new note.
        if deleted.contains(&imported.front_matter.id) {
            continue;
        }

        let fm = imported.front_matter;
        // The tags are resolved after the note is written; the fields below
        // move out of `fm`, so they read a copy.
        let tags_fm = fm.clone();
        let mut note = Note {
            id: fm.id.clone(),
            kind: fm.kind,
            title: fm.title,
            body_md: imported.body_md,
            checklist: fm.checklist,
            color: fm.color,
            opacity: fm.opacity,
            pinned: fm.pinned,
            on_desktop: fm.on_desktop,
            locked: false,
            created_at: fm.created_at,
            updated_at: fm.updated_at,
            archived_at: None,
            trashed_at: None,
            device_id: fm.device_id,
            version_vector: fm.version_vector.clone(),
            overlay_x: None,
            overlay_y: None,
            overlay_w: None,
            overlay_h: None,
            overlay_open: false,
            overlay_full: false,
            overlay_picture: 0,
            overlay_text: false,
            images: fm.images.clone().unwrap_or_default(),
            // A note new to this device: seeded from its own `updated_at`,
            // same as the V5 migration backfill, rather than `now_ms()` —
            // an imported note takes a position matching its own recency,
            // not "just arrived".
            sort_index: fm.updated_at as f64,
            opened_at: None,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
            emoji: fm.emoji.clone(),
        };
        note.set_attachment(fm.attachment.clone());
        store.apply_synced_note(note)?;
        resolve_synced_tags(store, &tags_fm.id, &tags_fm)?;
        store.set_sync_state(&crate::model::SyncState {
            note_id: fm.id,
            file_name: name.to_string(),
            synced_vector: fm.version_vector,
        })?;
        report.imported_new += 1;
    }

    Ok(())
}

/// Maps front-matter tag *names* onto local tag ids, creating any tag this
/// device has never seen before, and applies them to `note_id`.
///
/// Sync exchanges names, not ids — two databases have no reason to agree on
/// a tag's id, only on what it's called. `pub` because the desktop shell's
/// "Import" command (a one-off file, not a sync pass) needs exactly this
/// same reconciliation and should not reimplement it.
///
/// An attachment tag travels with its attachment
/// (`fm.tag_attachments`). A tag new to this device is created with it. An
/// existing tag of that name takes the file's kind and attachment only when
/// `adopt` is set — a sync pass whose incoming file won on the note's version
/// vector — never on a one-off import, which leaves this device's tags as
/// they are. Names match without regard to case, as `upsert_tag` refuses a
/// clash that way.
pub fn resolve_tags(
    store: &dyn NoteStore,
    note_id: &str,
    fm: &export::NoteFrontMatter,
    adopt: bool,
) -> Result<()> {
    let existing = store.list_tags()?;
    let mut ids = Vec::with_capacity(fm.tags.len());
    for name in &fm.tags {
        let attachment = fm
            .tag_attachments
            .iter()
            .find(|t| &t.name == name)
            .map(|t| t.attachment());
        let same = |t: &&Tag| t.name.trim().to_lowercase() == name.trim().to_lowercase();
        if let Some(tag) = existing.iter().find(same) {
            if adopt && tag.attachment() != attachment {
                let mut changed = tag.clone();
                changed.set_attachment(attachment);
                store.upsert_tag(&changed)?;
            }
            ids.push(tag.id.clone());
        } else {
            let mut tag = Tag {
                id: new_id(),
                name: name.clone(),
                color: "#CBD5E1".to_string(),
                kind: TagKind::Manual,
                ..Default::default()
            };
            tag.set_attachment(attachment);
            let created = store.upsert_tag(&tag)?;
            ids.push(created.id);
        }
    }
    store.set_note_tags(&note_id.to_string(), &ids)
}

/// A note file as a note, or `None` when it cannot be read as one.
fn read_note_file(path: &Path) -> Option<ImportedNote> {
    let text = fs::read_to_string(path).ok()?;
    export::markdown_to_import(&text).ok()
}

fn write_note_file(path: &Path, note: &Note, tags: &[Tag]) -> Result<()> {
    fs::write(path, export::note_to_markdown(note, tags))?;
    Ok(())
}

/// Title-based so the folder is actually browsable, plus a short id suffix
/// so two differently-titled notes can never collide and a title collision
/// never causes one note to overwrite another's file.
fn file_name_for(note: &Note) -> String {
    let slug = export::file_stem(&note.title);
    let short_id: String = note.id.chars().filter(|c| *c != '-').take(8).collect();
    format!("{slug}-{short_id}.md")
}

fn conflict_file_name(main_file_name: &str, device: &str) -> String {
    let base = main_file_name.strip_suffix(".md").unwrap_or(main_file_name);
    let safe_device: String = device
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    format!("{base}.conflict-{safe_device}-{}.md", now_ms())
}

#[cfg(all(test, feature = "sqlite"))]
mod tests {
    use super::*;
    use crate::model::{BulkAction, NoteDraft, NoteId, NotePatch};
    use crate::sqlite::SqliteStore;

    fn store(device: &str) -> SqliteStore {
        SqliteStore::open_in_memory_with_device(device).expect("open store")
    }

    /// A trashed note's file stays in the folder (deletions are
    /// not synced, see the module doc), and the next pass used to read it as
    /// a note this device had never seen: the note came back out of Trash,
    /// unlocked, with its pictures dropped (which the start-up sweep then
    /// deleted for good).
    #[test]
    fn a_trashed_note_is_not_brought_back_by_its_own_file() {
        use crate::model::NoteImage;
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        let note = a
            .create_note(NoteDraft::simple("Mood board", "refs"))
            .expect("create");
        let picture = NoteImage {
            id: "img1".into(),
            file: "img1.png".into(),
            width: 10,
            height: 10,
        };
        a.update_note(NotePatch {
            images: Some(vec![picture.clone()]),
            locked: Some(true),
            ..NotePatch::for_note(&note.id)
        })
        .expect("pictures and lock");
        sync_folder(&a, dir.path()).expect("first pass");

        a.trash_note(&note.id).expect("trash");
        let report = sync_folder(&a, dir.path()).expect("pass after trashing");

        assert_eq!(report.imported_new, 0, "{report:?}");
        let kept = a.get_note(&note.id).expect("query").expect("still here");
        assert!(kept.trashed_at.is_some(), "still in Trash");
        assert!(kept.locked, "still locked");
        assert_eq!(kept.images, vec![picture], "pictures kept");
    }

    /// A locked note's text never goes into the folder.
    /// Locking a synced note removes its file once and forgets it, so a peer
    /// that still has the note unlocked (the lock is per device) can write the
    /// file back without the two passes fighting over it. Unlocked again, the
    /// note syncs as before.
    #[test]
    fn a_locked_note_stays_out_of_the_folder() {
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        let bank = a
            .create_note(NoteDraft::simple("Bank", "12-34-56"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("first pass");
        assert_eq!(note_files(dir.path()).len(), 1);

        let lock = |id: &NoteId, on: bool| {
            a.update_note(NotePatch {
                locked: Some(on),
                ..NotePatch::for_note(id)
            })
            .expect("lock")
        };
        lock(&bank.id, true);
        let secret = a
            .create_note(NoteDraft::simple("Diary", "dear"))
            .expect("create");
        lock(&secret.id, true);
        sync_folder(&a, dir.path()).expect("pass after locking");
        assert!(
            note_files(dir.path()).is_empty(),
            "{:?}",
            note_files(dir.path())
        );

        // A peer writes the file back: left alone, not removed every pass.
        let peer_copy = dir.path().join("bank-from-peer.md");
        fs::write(&peer_copy, export::note_to_markdown(&bank, &[])).expect("peer file");
        let report = sync_folder(&a, dir.path()).expect("pass with the peer's copy");
        assert!(peer_copy.exists());
        assert_eq!(report.imported_new, 0);
        assert!(
            a.get_note(&bank.id)
                .expect("query")
                .expect("still here")
                .locked
        );

        fs::remove_file(&peer_copy).expect("tidy");
        lock(&bank.id, false);
        sync_folder(&a, dir.path()).expect("pass after unlocking");
        let files = note_files(dir.path());
        assert_eq!(files.len(), 1, "{files:?}");
        assert!(fs::read_to_string(dir.path().join(&files[0]))
            .expect("read")
            .contains("12-34-56"));
    }

    /// A tag change alone reaches a peer, and arriving there does
    /// not version the note again (which would send it back, pass after pass).
    #[test]
    fn a_tag_change_alone_reaches_a_peer_once() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");
        let work = a
            .upsert_tag(&Tag {
                id: "tag-work".into(),
                name: "work".into(),
                color: "#CBD5E1".into(),
                kind: TagKind::Manual,
                ..Default::default()
            })
            .expect("tag");
        let note = a
            .create_note(NoteDraft::simple("Plan", "x"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a writes");
        sync_folder(&b, dir.path()).expect("b imports");

        a.set_note_tags(&note.id, std::slice::from_ref(&work.id))
            .expect("tag it");
        assert_eq!(sync_folder(&a, dir.path()).expect("a").written, 1);
        let report = sync_folder(&b, dir.path()).expect("b");
        assert_eq!(report.updated_local, 1, "{report:?}");
        let names: Vec<String> = b
            .tags_for_note(&note.id)
            .expect("tags")
            .into_iter()
            .map(|t| t.name)
            .collect();
        assert_eq!(names, vec!["work".to_string()]);

        for (device, store) in [("a", &a), ("b", &b), ("a", &a), ("b", &b)] {
            let r = sync_folder(store, dir.path()).expect("quiet pass");
            assert_eq!(
                (r.written, r.updated_local, r.conflicts.len()),
                (0, 0, 0),
                "device {device} should be quiet: {r:?}"
            );
        }
    }

    /// A folder this device already synced with that has gone
    /// (an unmounted drive, a cloud folder unshared) is an error, not a new
    /// empty folder quietly refilled with every note.
    #[test]
    fn a_vanished_folder_in_use_is_an_error() {
        let a = store("device-a");
        let parent = tempfile::tempdir().expect("tempdir");
        let folder = parent.path().join("sync");
        a.create_note(NoteDraft::simple("Plan", "x"))
            .expect("create");
        sync_folder(&a, &folder).expect("first pass creates it");

        fs::remove_dir_all(&folder).expect("vanish");
        assert!(matches!(
            sync_folder(&a, &folder),
            Err(Error::SyncFolderMissing(_))
        ));
        assert!(!folder.exists(), "not created again");
    }

    fn note_files(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// A note deleted for good used to come back from its own
    /// file at the next pass, as a new note. Every way of deleting for good:
    /// Delete forever, the bulk bar's Delete, Empty trash and the 30-day
    /// purge.
    #[test]
    fn a_note_deleted_forever_does_not_come_back_from_its_file() {
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        let ids: Vec<NoteId> = ["One", "Two", "Three", "Four", "Kept"]
            .iter()
            .map(|t| a.create_note(NoteDraft::simple(*t, "words")).unwrap().id)
            .collect();
        sync_folder(&a, dir.path()).expect("first pass");
        assert_eq!(note_files(dir.path()).len(), 5);

        for id in &ids[..4] {
            a.trash_note(id).expect("trash");
        }
        a.delete_note(&ids[0]).expect("delete forever");
        a.bulk_apply(&[ids[1].clone()], BulkAction::Delete)
            .expect("bulk delete");
        a.purge_trashed_before(now_ms() + 1).expect("purge");

        let report = sync_folder(&a, dir.path()).expect("pass after deleting");
        assert_eq!(report.imported_new, 0, "{report:?}");
        for id in &ids[..4] {
            assert!(a.get_note(id).unwrap().is_none(), "{id} came back");
        }
        assert_eq!(
            note_files(dir.path()).len(),
            1,
            "the deleted notes' files go"
        );
        assert!(a.get_note(&ids[4]).unwrap().is_some());

        let again = sync_folder(&a, dir.path()).expect("a later pass");
        assert_eq!(again.imported_new, 0, "{again:?}");
    }

    /// Deletions are still not synced (the peer keeps
    /// its copy and writes the file back), but the note stays deleted here,
    /// and this device removes the file once, not on every pass.
    #[test]
    fn a_note_deleted_forever_stays_deleted_while_a_peer_keeps_it() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");
        let note = a
            .create_note(NoteDraft::simple("Shared", "words"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a out");
        sync_folder(&b, dir.path()).expect("b in");

        a.delete_note(&note.id).expect("delete forever on a");
        sync_folder(&a, dir.path()).expect("a removes the file");
        assert!(note_files(dir.path()).is_empty());

        sync_folder(&b, dir.path()).expect("b writes it back");
        assert_eq!(note_files(dir.path()).len(), 1);
        assert!(b.get_note(&note.id).unwrap().is_some(), "b keeps its copy");

        // b edits and renames it too: a still never takes it back.
        b.update_note(NotePatch {
            title: Some("Renamed".into()),
            ..NotePatch::for_note(&note.id)
        })
        .expect("edit on b");
        sync_folder(&b, dir.path()).expect("b out");
        for _ in 0..2 {
            let report = sync_folder(&a, dir.path()).expect("a pass");
            assert_eq!(report.imported_new, 0, "{report:?}");
            assert!(a.get_note(&note.id).unwrap().is_none(), "came back on a");
        }
        assert_eq!(note_files(dir.path()).len(), 1, "a leaves b's file alone");
    }

    /// One note's file that no longer parses used to abort the
    /// whole pass (`?` on `markdown_to_import`), so every note after it
    /// stopped syncing. It is skipped, named in the report, and left as it
    /// is; the rest of the pass carries on.
    #[test]
    fn a_malformed_file_is_skipped_and_the_pass_carries_on() {
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        let ids: Vec<NoteId> = ["Alpha", "Bravo", "Charlie"]
            .iter()
            .map(|t| a.create_note(NoteDraft::simple(*t, "v1")).unwrap().id)
            .collect();
        sync_folder(&a, dir.path()).expect("first pass");

        let bad = a.get_sync_state(&ids[1]).unwrap().unwrap().file_name;
        fs::write(dir.path().join(&bad), "not front matter at all").unwrap();
        fs::write(dir.path().join("readme.md"), "# my own notes file").unwrap();
        for id in &ids {
            a.update_note(NotePatch {
                body_md: Some("v2".into()),
                ..NotePatch::for_note(id)
            })
            .unwrap();
        }

        let report = sync_folder(&a, dir.path()).expect("the pass completes");
        assert_eq!(report.written, 2, "{report:?}");
        assert_eq!(report.skipped, vec![bad.clone(), "readme.md".to_string()]);
        for id in [&ids[0], &ids[2]] {
            let name = a.get_sync_state(id).unwrap().unwrap().file_name;
            let text = fs::read_to_string(dir.path().join(name)).unwrap();
            assert!(text.ends_with("v2"), "{id} synced");
        }
        assert_eq!(
            fs::read_to_string(dir.path().join(&bad)).unwrap(),
            "not front matter at all",
            "the bad file is left for the user"
        );
        assert_eq!(a.get_note(&ids[1]).unwrap().unwrap().body_md, "v2");
    }

    #[test]
    fn two_stores_converge_after_a_sync_pass() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");

        let created = a
            .create_note(NoteDraft::simple("Shared", "hello from a"))
            .expect("create");

        sync_folder(&a, dir.path()).expect("a syncs out");
        sync_folder(&b, dir.path()).expect("b syncs in");

        let on_b = b
            .get_note(&created.id)
            .expect("query")
            .expect("note exists on b");
        assert_eq!(on_b.title, "Shared");
        assert_eq!(on_b.body_md, "hello from a");
    }

    /// An attachment tag reaches a peer with its attachment, and a
    /// later file that wins on the note's version vector carries a changed
    /// attachment onto the peer's tag of that name.
    #[test]
    fn an_attachment_tag_travels_with_its_note() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");

        let note = a
            .create_note(NoteDraft::simple("Floats", ""))
            .expect("create");
        let mut tag = Tag {
            id: "tag-a".into(),
            name: "work".into(),
            color: "#C9A27A".into(),
            ..Default::default()
        };
        tag.set_attachment(Some(crate::model::Attachment {
            platform: "windows".into(),
            target: "code.exe".into(),
            label: "Code".into(),
        }));
        a.upsert_tag(&tag).expect("tag");
        a.set_note_tags(&note.id, &["tag-a".into()]).expect("link");

        sync_folder(&a, dir.path()).expect("a syncs out");
        sync_folder(&b, dir.path()).expect("b syncs in");
        let on_b = b.tags_for_note(&note.id).expect("tags");
        assert_eq!(on_b.len(), 1);
        assert_eq!(on_b[0].kind, TagKind::App);
        assert_eq!(on_b[0].attached_target.as_deref(), Some("code.exe"));

        // a turns it into a normal tag and edits the note; the edit wins on b.
        let mut normal = tag.clone();
        normal.set_attachment(None);
        a.upsert_tag(&normal).expect("convert");
        a.update_note(NotePatch {
            body_md: Some("edited".into()),
            ..NotePatch::for_note(note.id.clone())
        })
        .expect("edit");
        sync_folder(&a, dir.path()).expect("a syncs out again");
        sync_folder(&b, dir.path()).expect("b syncs in again");
        let on_b = b.tags_for_note(&note.id).expect("tags");
        assert_eq!(on_b[0].kind, TagKind::Manual);
        assert_eq!(on_b[0].attachment(), None);
    }

    #[test]
    fn a_peers_edit_never_reshuffles_this_devices_manual_board_order() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");

        let created = a
            .create_note(NoteDraft::simple("Shared", "original"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a syncs out");
        sync_folder(&b, dir.path()).expect("b syncs in");

        // b drags the note to a distinctive manual position, purely local.
        b.update_note(NotePatch {
            sort_index: Some(-999.0),
            ..NotePatch::for_note(created.id.clone())
        })
        .expect("local reorder on b");

        // a edits the body and syncs its change to b.
        a.update_note(NotePatch {
            body_md: Some("edited on a".into()),
            ..NotePatch::for_note(created.id.clone())
        })
        .expect("edit on a");
        sync_folder(&a, dir.path()).expect("a syncs its edit out");
        sync_folder(&b, dir.path()).expect("b syncs the edit in");

        let on_b = b.get_note(&created.id).expect("query").expect("exists");
        assert_eq!(on_b.body_md, "edited on a", "the peer's edit did apply");
        assert_eq!(
            on_b.sort_index, -999.0,
            "a peer's edit must not move this device's own board order"
        );
    }

    #[test]
    fn a_peers_edit_keeps_this_devices_open_card_and_its_strength() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");

        let created = a
            .create_note(NoteDraft::simple("Shared", "original"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a syncs out");
        sync_folder(&b, dir.path()).expect("b syncs in");

        // b keeps it open at full strength on its own desktop.
        b.update_note(NotePatch {
            overlay_open: Some(true),
            overlay_full: Some(true),
            overlay_picture: Some(1),
            overlay_text: Some(true),
            ..NotePatch::for_note(created.id.clone())
        })
        .expect("local on b");

        a.update_note(NotePatch {
            body_md: Some("edited on a".into()),
            ..NotePatch::for_note(created.id.clone())
        })
        .expect("edit on a");
        sync_folder(&a, dir.path()).expect("a syncs its edit out");
        sync_folder(&b, dir.path()).expect("b syncs the edit in");

        let on_b = b.get_note(&created.id).expect("query").expect("exists");
        assert_eq!(on_b.body_md, "edited on a", "the peer's edit did apply");
        assert!(on_b.overlay_open, "still open on b");
        assert!(on_b.overlay_full, "still at full strength on b");
        assert_eq!(on_b.overlay_picture, 1, "still on its second picture on b");
        assert!(on_b.overlay_text, "still showing its text on b");
    }

    #[test]
    fn a_concurrent_offline_edit_on_both_sides_produces_a_conflict_file() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");

        let created = a
            .create_note(NoteDraft::simple("Shared", "original"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a syncs out");
        sync_folder(&b, dir.path()).expect("b syncs in");

        a.update_note(NotePatch {
            body_md: Some("edited on a".into()),
            ..NotePatch::for_note(created.id.clone())
        })
        .expect("edit on a");
        b.update_note(NotePatch {
            body_md: Some("edited on b".into()),
            ..NotePatch::for_note(created.id.clone())
        })
        .expect("edit on b");

        sync_folder(&a, dir.path()).expect("a syncs its edit out");
        let report = sync_folder(&b, dir.path()).expect("b's sync finds the conflict");

        assert_eq!(
            report.conflicts.len(),
            1,
            "concurrent edits on both sides must not be silently resolved"
        );
        let conflict_path = dir.path().join(&report.conflicts[0]);
        assert!(conflict_path.exists());
        let conflict_text = fs::read_to_string(&conflict_path).expect("read conflict file");
        assert!(conflict_text.contains("edited on b"));

        // The peer's edit (a's) is what stayed canonical for the note the
        // user opens; b's own edit survives only in the conflict copy.
        let resolved = b.get_note(&created.id).expect("query").expect("exists");
        assert_eq!(resolved.body_md, "edited on a");
    }

    #[test]
    fn an_untouched_note_does_not_rewrite_its_file_on_a_second_pass() {
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        a.create_note(NoteDraft::simple("Stable", "text"))
            .expect("create");

        sync_folder(&a, dir.path()).expect("first pass");
        let path = dir
            .path()
            .read_dir()
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let written_once = fs::read_to_string(&path).unwrap();

        // A second pass with nothing changed must not even touch the file's
        // content (a real sync client treats a rewrite as a change to push).
        sync_folder(&a, dir.path()).expect("second pass");
        let written_twice = fs::read_to_string(&path).unwrap();
        assert_eq!(written_once, written_twice);
    }

    #[test]
    fn renaming_a_note_removes_its_old_file() {
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        let created = a
            .create_note(NoteDraft::simple("Old Title", "text"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("first pass");

        let old_files: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(old_files.len(), 1);

        a.update_note(NotePatch {
            title: Some("New Title".into()),
            ..NotePatch::for_note(created.id)
        })
        .expect("rename");
        sync_folder(&a, dir.path()).expect("second pass");

        let files: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files.len(), 1, "the old file must be gone, not orphaned");
        assert!(files[0].starts_with("new-title-"));
    }
    /// Syncthing keeps both sides of its own conflicts as
    /// `<name>.sync-conflict-<date>-<time>-<device>.md`. That copy is the
    /// user's to look at, like Pinlo's own `.conflict-` copies: never read in
    /// as the note (it could be taken instead of the real file), and listed.
    #[test]
    fn a_syncthing_conflict_copy_is_never_taken_for_the_note() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");
        let note = a
            .create_note(NoteDraft::simple("Plan", "the real one"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a writes");
        let main = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .next()
            .unwrap();
        let copy_name = main.replace(".md", ".sync-conflict-20261111-220102-ABCDEFG.md");
        let copy = fs::read_to_string(dir.path().join(&main))
            .unwrap()
            .replace("the real one", "the other side");
        fs::write(dir.path().join(&copy_name), copy).unwrap();
        // `read_dir` promises no order, so the copy may be met before the
        // main file; either way it must not be taken for the note.

        let report = sync_folder(&b, dir.path()).expect("b imports");
        assert_eq!(report.imported_new, 1, "{report:?}");
        assert!(report.skipped.is_empty(), "{report:?}");
        let on_b = b.get_note(&note.id).expect("query").expect("b has it");
        assert_eq!(on_b.body_md, "the real one");
        assert!(dir.path().join(&copy_name).exists(), "left for the user");
        assert!(is_conflict_copy(&copy_name));
        assert!(is_conflict_copy(
            "plan-1234abcd.conflict-device-b-1794411637418.md"
        ));
        assert!(!is_conflict_copy(&main));
    }

    /// Found on Mint: a rename made on one device never
    /// reached the other. Its old file was gone, so the other device wrote its
    /// own, older copy back under the old name and never read the renamed
    /// file, and from then on each device read only its own file for the note.
    #[test]
    fn a_rename_on_one_device_reaches_the_other_and_leaves_one_file() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");
        let note = a
            .create_note(NoteDraft::simple("From the peer", "hello"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a writes");
        sync_folder(&b, dir.path()).expect("b imports");

        a.update_note(NotePatch {
            title: Some("Renamed on the peer".into()),
            ..NotePatch::for_note(&note.id)
        })
        .expect("rename on a");
        sync_folder(&a, dir.path()).expect("a renames its file");
        sync_folder(&b, dir.path()).expect("b takes the rename");

        let on_b = b.get_note(&note.id).expect("query").expect("b has it");
        assert_eq!(on_b.title, "Renamed on the peer");
        let names = |dir: &Path| {
            let mut names: Vec<String> = fs::read_dir(dir)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        };
        assert_eq!(names(dir.path()).len(), 1, "{:?}", names(dir.path()));
        assert!(names(dir.path())[0].starts_with("renamed-on-the-peer-"));

        // And edits keep travelling both ways afterwards.
        b.update_note(NotePatch {
            body_md: Some("edited on b".into()),
            ..NotePatch::for_note(&note.id)
        })
        .expect("edit on b");
        sync_folder(&b, dir.path()).expect("b writes");
        sync_folder(&a, dir.path()).expect("a reads");
        let on_a = a.get_note(&note.id).expect("query").expect("a has it");
        assert_eq!(on_a.body_md, "edited on b");
        assert_eq!(names(dir.path()).len(), 1, "{:?}", names(dir.path()));
    }

    /// Moving a square on one device is device-local, so it no
    /// longer bumps the version vector. Before, a square dragged on device A
    /// while device B edited the words made the two versions concurrent and
    /// the next pass wrote a conflict copy of a note only one side had edited.
    #[test]
    fn a_square_moved_here_does_not_conflict_with_an_edit_there() {
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");
        let note = a
            .create_note(NoteDraft::simple("Shopping", "milk"))
            .expect("create");
        sync_folder(&a, dir.path()).expect("a out");
        sync_folder(&b, dir.path()).expect("b in");

        a.update_note(NotePatch::move_on_overlay(&note.id, 700, 400))
            .expect("a moves the square");
        let quiet = sync_folder(&a, dir.path()).expect("a pass after the move");
        assert_eq!(quiet.written, 0, "nothing to sync: {quiet:?}");

        b.update_note(NotePatch {
            body_md: Some("milk, eggs".into()),
            ..NotePatch::for_note(&note.id)
        })
        .expect("b edits");
        sync_folder(&b, dir.path()).expect("b out");
        let report = sync_folder(&a, dir.path()).expect("a in");

        assert!(report.conflicts.is_empty(), "{report:?}");
        let here = a.get_note(&note.id).expect("query").expect("note");
        assert_eq!(here.body_md, "milk, eggs", "b's edit arrived");
        assert_eq!(
            here.overlay_x,
            Some(700),
            "a's square stayed where it was put"
        );
    }

    /// A note's pictures reach a peer, the files through
    /// `<folder>/pictures`. A note that arrives before its picture keeps the
    /// reference and picks the file up at the next pass.
    #[test]
    fn pictures_travel_with_their_note() {
        use crate::model::NoteImage;
        let a = store("device-a");
        let b = store("device-b");
        let dir = tempfile::tempdir().expect("tempdir");
        let folder = dir.path().join("sync");
        let images_a = dir.path().join("a-images");
        let images_b = dir.path().join("b-images");
        fs::create_dir_all(&images_a).expect("a images");
        fs::write(images_a.join("p1.png"), b"picture one").expect("picture");
        let note = a
            .create_note(NoteDraft::simple("Mood board", "refs"))
            .expect("create");
        a.update_note(NotePatch {
            images: Some(vec![NoteImage {
                id: "p1".into(),
                file: "p1.png".into(),
                width: 4,
                height: 3,
            }]),
            ..NotePatch::for_note(&note.id)
        })
        .expect("pictures");

        sync_folder_with_pictures(&a, &folder, Some(&images_a)).expect("a");
        assert!(folder.join(PICTURES_DIR).join("p1.png").is_file());

        // The note's file is there, its picture not yet.
        let early = dir.path().join("early.png");
        fs::rename(folder.join(PICTURES_DIR).join("p1.png"), &early).expect("hold it back");
        sync_folder_with_pictures(&b, &folder, Some(&images_b)).expect("b, early");
        let arrived = b.get_note(&note.id).expect("query").expect("imported");
        assert_eq!(arrived.images.len(), 1, "the reference arrives");
        assert!(!images_b.join("p1.png").exists());

        fs::rename(&early, folder.join(PICTURES_DIR).join("p1.png")).expect("arrives late");
        sync_folder_with_pictures(&b, &folder, Some(&images_b)).expect("b, later");
        assert_eq!(
            fs::read(images_b.join("p1.png")).expect("copied"),
            b"picture one"
        );
    }

    /// A locked note's pictures stay home, as its text does.
    #[test]
    fn a_locked_notes_pictures_stay_home() {
        use crate::model::NoteImage;
        let a = store("device-a");
        let dir = tempfile::tempdir().expect("tempdir");
        let folder = dir.path().join("sync");
        let images = dir.path().join("images");
        fs::create_dir_all(&images).expect("images");
        fs::write(images.join("p2.png"), b"private").expect("picture");
        let note = a
            .create_note(NoteDraft::simple("Scan", "x"))
            .expect("create");
        a.update_note(NotePatch {
            images: Some(vec![NoteImage {
                id: "p2".into(),
                file: "p2.png".into(),
                width: 1,
                height: 1,
            }]),
            locked: Some(true),
            ..NotePatch::for_note(&note.id)
        })
        .expect("lock");
        sync_folder_with_pictures(&a, &folder, Some(&images)).expect("pass");
        assert!(!folder.join(PICTURES_DIR).join("p2.png").exists());
    }
}
