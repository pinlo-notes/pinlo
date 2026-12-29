//! The native `NoteStore`: SQLite via `rusqlite`, bundled so there is no
//! external dependency to install alongside the app.

mod schema;

use std::collections::HashSet;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction};

use crate::error::{Error, Result};
use crate::model::{
    add_sync_tombstones, is_board_place, is_note_color, local_day, new_id, next_sort_index, now_ms,
    tag_name_taken, BoardPosition, BulkAction, ChecklistItem, Note, NoteDraft, NoteFilter, NoteId,
    NoteKind, NotePatch, NoteSort, NoteState, Reminder, ReminderAlert, ReminderDraft, ReminderKind,
    ReminderState, SearchHit, SyncState, Tag, TagId, TagKind, Timestamp, VersionVector, WritingDay,
    DEFAULT_NOTE_COLOR, DEFAULT_NOTE_OPACITY, RING_CAP_MS,
};
use crate::store::{self, NoteStore};
use crate::{recurrence, reminder_flow};

/// Every note read goes through this list, so column order is fixed in one
/// place and the row reader can address columns positionally.
const NOTE_COLUMNS: &str = "id, kind, title, body_md, checklist_json, color, opacity, pinned, \
                            locked, created_at, updated_at, archived_at, trashed_at, device_id, \
                            version_vector, overlay_x, overlay_y, overlay_w, overlay_h, sort_index, \
                            on_desktop, opened_at, attached_platform, attached_target, \
                            attached_label, emoji, overlay_open, images_json, \
                            overlay_full, overlay_picture, overlay_text";

const NOTE_COLUMNS_PREFIXED: &str = "n.id, n.kind, n.title, n.body_md, n.checklist_json, n.color, \
                                     n.opacity, n.pinned, n.locked, n.created_at, n.updated_at, \
                                     n.archived_at, n.trashed_at, n.device_id, n.version_vector, \
                                     n.overlay_x, n.overlay_y, n.overlay_w, n.overlay_h, n.sort_index, \
                                     n.on_desktop, n.opened_at, n.attached_platform, \
                                     n.attached_target, n.attached_label, n.emoji, \
                                     n.overlay_open, n.images_json, n.overlay_full, \
                                     n.overlay_picture, n.overlay_text";

/// How many columns the lists above name.
///
/// Search selects its rank and snippet *after* the note's own columns, so those
/// indices shift every time the list grows. Counted from the list rather than
/// written down, because a hand-maintained number is exactly what silently read
/// the wrong column when `overlay_x` was added.
const NOTE_COLUMN_COUNT: usize = column_count(NOTE_COLUMNS);

const fn column_count(list: &str) -> usize {
    let bytes = list.as_bytes();
    let mut count = 1;
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b',' {
            count += 1;
        }
        index += 1;
    }
    count
}

/// The schema version this build migrates a database to (`PRAGMA
/// user_version`): a backup made by a newer build is refused.
pub fn schema_version() -> i64 {
    schema::current_version()
}

pub struct SqliteStore {
    conn: Mutex<Connection>,
    device_id: String,
}

impl SqliteStore {
    /// Opens (creating if needed) the database at `path`, running migrations
    /// and reusing the device id already recorded in it.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let conn = Connection::open(path)?;
        Self::from_connection(conn, None)
    }

    /// In-memory database. Used by tests and by the passthrough spike, neither
    /// of which should touch a user's real note file.
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::from_connection(conn, None)
    }

    /// Forces a specific device id. Sync tests need two stores that disagree
    /// about who they are.
    pub fn open_with_device(path: impl AsRef<Path>, device_id: impl Into<String>) -> Result<Self> {
        let conn = Connection::open(path)?;
        Self::from_connection(conn, Some(device_id.into()))
    }

    /// In-memory, with a forced device id — two of these standing in for two
    /// machines is how `crate::sync`'s convergence tests exercise
    /// `VersionVector` against something more real than a hand-built vector.
    pub fn open_in_memory_with_device(device_id: impl Into<String>) -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::from_connection(conn, Some(device_id.into()))
    }

    fn from_connection(conn: Connection, device_id: Option<String>) -> Result<Self> {
        conn.execute_batch("PRAGMA journal_mode = WAL;")?;
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        schema::migrate(&conn)?;
        // A note still flagged locked with no PIN left to open it
        // (a database from before Remove PIN unlocked them) could never be
        // opened again. Device-local, so nothing is dated or versioned.
        conn.execute(
            "UPDATE notes SET locked = 0 WHERE locked = 1              AND NOT EXISTS (SELECT 1 FROM settings WHERE key = ?1)",
            params![store::settings::PIN_HASH],
        )?;

        let device_id = match device_id {
            Some(id) => {
                set_meta(&conn, "device_id", &id)?;
                id
            }
            None => match get_meta(&conn, "device_id")? {
                Some(id) => id,
                None => {
                    let id = new_id();
                    set_meta(&conn, "device_id", &id)?;
                    id
                }
            },
        };

        Ok(Self {
            conn: Mutex::new(conn),
            device_id,
        })
    }

    pub fn device_id(&self) -> &str {
        &self.device_id
    }

    /// A poisoned lock means another thread panicked mid-query, not that this
    /// database is unusable — recover the guard rather than cascading a panic.
    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Shared tail of every lifecycle transition: stamp a timestamp column,
    /// advance the clock, reindex.
    fn set_lifecycle(&self, id: &str, column: &str, value: Option<Timestamp>) -> Result<Note> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;

        let mut note = load_note(&tx, id)?.ok_or_else(|| Error::NoteNotFound(id.to_string()))?;
        match column {
            "archived_at" => note.archived_at = value,
            "trashed_at" => note.trashed_at = value,
            other => return Err(Error::Invalid(format!("unknown lifecycle column: {other}"))),
        }
        note.updated_at = now_ms();
        note.version_vector.bump(&self.device_id);

        write_note(&tx, &note)?;
        reindex_note(&tx, &note)?;
        tx.commit()?;

        Ok(note)
    }
}

impl NoteStore for SqliteStore {
    fn device_id(&self) -> &str {
        &self.device_id
    }

    fn create_note(&self, draft: NoteDraft) -> Result<Note> {
        let now = now_ms();
        let mut version_vector = VersionVector::new();
        version_vector.bump(&self.device_id);

        let note = Note {
            id: new_id(),
            kind: draft.kind,
            title: draft.title,
            body_md: draft.body_md,
            checklist: draft.checklist,
            color: draft
                .color
                .filter(|c| is_note_color(c))
                .unwrap_or_else(|| DEFAULT_NOTE_COLOR.to_string()),
            opacity: draft
                .opacity
                .unwrap_or(DEFAULT_NOTE_OPACITY)
                .clamp(0.0, 1.0),
            pinned: draft.pinned,
            on_desktop: draft.on_desktop,
            locked: false,
            created_at: now,
            updated_at: now,
            archived_at: None,
            trashed_at: None,
            device_id: self.device_id.clone(),
            version_vector,
            // Unplaced. The overlay auto-tiles a new note into the first free
            // slot; a position only becomes real once the user drags it.
            overlay_x: None,
            overlay_y: None,
            overlay_w: None,
            overlay_h: None,
            overlay_open: false,
            overlay_full: false,
            overlay_picture: 0,
            overlay_text: false,
            images: Vec::new(),
            // Set below, inside the transaction: see `next_sort_index`.
            sort_index: 0.0,
            opened_at: None,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
            emoji: draft.emoji.as_deref().and_then(crate::model::clean_emoji),
        };

        let mut guard = self.conn();
        let tx = guard.transaction()?;
        let max: Option<f64> =
            tx.query_row("SELECT MAX(sort_index) FROM notes", [], |row| row.get(0))?;
        let note = Note {
            sort_index: next_sort_index(now, max),
            ..note
        };
        write_note(&tx, &note)?;
        reindex_note(&tx, &note)?;
        record_writing(&tx, now)?;
        tx.commit()?;

        Ok(note)
    }

    fn get_note(&self, id: &str) -> Result<Option<Note>> {
        let guard = self.conn();
        load_note(&guard, id)
    }

    fn update_note(&self, patch: NotePatch) -> Result<Note> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;

        let mut note =
            load_note(&tx, &patch.id)?.ok_or_else(|| Error::NoteNotFound(patch.id.clone()))?;
        let before = note.clone();
        patch.apply_to(&mut note);
        // Dated only by an edit, versioned only by a synced change.
        if note.edited_since(&before) {
            note.updated_at = now_ms();
        }
        if note.synced_differs(&before) {
            note.version_vector.bump(&self.device_id);
        }
        let wrote = note.content_differs(&before);
        if wrote {
            // An edit counts as having looked at the note (Rediscover).
            note.opened_at = Some(note.updated_at);
        }

        write_note(&tx, &note)?;
        reindex_note(&tx, &note)?;
        if wrote {
            record_writing(&tx, note.updated_at)?;
        }
        tx.commit()?;
        drop(guard);
        self.note_desktop_changed(&before, &note)?;

        Ok(note)
    }

    fn list_notes(&self, filter: &NoteFilter) -> Result<Vec<Note>> {
        let guard = self.conn();
        let (where_sql, tag_id, app_target) = filter_clause(filter);

        let sql = format!(
            "SELECT {NOTE_COLUMNS_PREFIXED} FROM notes n {join} WHERE {where_sql} \
             ORDER BY {order} LIMIT ?3 OFFSET ?4",
            join = if tag_id.is_some() {
                "JOIN note_tags nt ON nt.note_id = n.id"
            } else {
                ""
            },
            order = order_clause(filter.sort),
        );

        let mut stmt = guard.prepare(&sql)?;
        let rows = stmt.query_map(
            params![
                tag_id.unwrap_or_default(),
                app_target.unwrap_or_default(),
                filter.limit.map(i64::from).unwrap_or(-1),
                filter.offset.unwrap_or(0),
            ],
            read_raw,
        )?;

        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(Note::try_from)
            .collect()
    }

    fn count_notes(&self, filter: &NoteFilter) -> Result<u32> {
        let guard = self.conn();
        let (where_sql, tag_id, app_target) = filter_clause(filter);

        let sql = format!(
            "SELECT COUNT(DISTINCT n.id) FROM notes n {join} WHERE {where_sql}",
            join = if tag_id.is_some() {
                "JOIN note_tags nt ON nt.note_id = n.id"
            } else {
                ""
            },
        );

        let count: i64 = guard.query_row(
            &sql,
            params![tag_id.unwrap_or_default(), app_target.unwrap_or_default()],
            |r| r.get(0),
        )?;
        Ok(count as u32)
    }

    fn trash_note(&self, id: &str) -> Result<Note> {
        self.set_lifecycle(id, "trashed_at", Some(now_ms()))
    }

    fn restore_note(&self, id: &str) -> Result<Note> {
        self.set_lifecycle(id, "trashed_at", None)
    }

    fn archive_note(&self, id: &str) -> Result<Note> {
        self.set_lifecycle(id, "archived_at", Some(now_ms()))
    }

    fn unarchive_note(&self, id: &str) -> Result<Note> {
        self.set_lifecycle(id, "archived_at", None)
    }

    fn delete_note(&self, id: &str) -> Result<()> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;

        record_sync_deletions(&tx, &[id.to_string()])?;
        let removed = tx.execute("DELETE FROM notes WHERE id = ?1", params![id])?;
        if removed == 0 {
            return Err(Error::NoteNotFound(id.to_string()));
        }
        tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])?;
        tx.commit()?;

        Ok(())
    }

    fn bulk_apply(&self, ids: &[NoteId], action: BulkAction) -> Result<u32> {
        if ids.is_empty() {
            return Ok(0);
        }

        let mut guard = self.conn();
        let tx = guard.transaction()?;
        let now = now_ms();
        let mut changed = 0u32;

        for id in ids {
            if action == BulkAction::Delete {
                record_sync_deletions(&tx, std::slice::from_ref(id))?;
                tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])?;
                changed += tx.execute("DELETE FROM notes WHERE id = ?1", params![id])? as u32;
                continue;
            }

            // A selection can go stale between the user ticking a row and
            // pressing the button, so a missing note is skipped rather than
            // failing every other note in the batch.
            let Some(mut note) = load_note(&tx, id)? else {
                continue;
            };

            // Bulk selections routinely include notes already in the target
            // state — "archive all" over a list that is half archived. Writing
            // those anyway would bump their version vectors for no change,
            // which is exactly what manufactures a sync conflict out of
            // nothing.
            let already_there = match action {
                BulkAction::Trash => note.trashed_at.is_some(),
                BulkAction::Restore => note.trashed_at.is_none(),
                BulkAction::Archive => note.archived_at.is_some(),
                BulkAction::Unarchive => note.archived_at.is_none(),
                BulkAction::Pin => note.pinned,
                BulkAction::Unpin => !note.pinned,
                BulkAction::Delete => continue,
            };
            if already_there {
                continue;
            }

            match action {
                BulkAction::Trash => note.trashed_at = Some(now),
                BulkAction::Restore => note.trashed_at = None,
                BulkAction::Archive => note.archived_at = Some(now),
                BulkAction::Unarchive => note.archived_at = None,
                BulkAction::Pin => note.pinned = true,
                BulkAction::Unpin => note.pinned = false,
                BulkAction::Delete => continue,
            }

            // Pinning is not an edit; moving it in or out of
            // Archive or Trash still dates it, as it always has.
            if !matches!(action, BulkAction::Pin | BulkAction::Unpin) {
                note.updated_at = now;
            }
            note.version_vector.bump(&self.device_id);
            write_note(&tx, &note)?;
            reindex_note(&tx, &note)?;
            changed += 1;
        }

        tx.commit()?;

        Ok(changed)
    }

    fn purge_trashed_before(&self, cutoff: Timestamp) -> Result<u32> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;

        let doomed: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT id FROM notes WHERE trashed_at IS NOT NULL AND trashed_at < ?1")?;
            let rows = stmt.query_map(params![cutoff], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        record_sync_deletions(&tx, &doomed)?;
        tx.execute(
            "DELETE FROM notes_fts WHERE note_id IN \
             (SELECT id FROM notes WHERE trashed_at IS NOT NULL AND trashed_at < ?1)",
            params![cutoff],
        )?;
        let removed = tx.execute(
            "DELETE FROM notes WHERE trashed_at IS NOT NULL AND trashed_at < ?1",
            params![cutoff],
        )?;
        tx.commit()?;

        Ok(removed as u32)
    }

    fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchHit>> {
        let Some(match_query) = build_match_query(query) else {
            return Ok(Vec::new());
        };
        // A locked note matches on its title only: the
        // card hides everything else, so a match must not reveal it.
        let title_query = build_title_match_query(query).unwrap_or_default();

        let guard = self.conn();
        let sql = format!(
            "SELECT {NOTE_COLUMNS_PREFIXED}, bm25(notes_fts) AS rank_score, \
             snippet(notes_fts, 2, '{MARK_OPEN_SENTINEL}', '{MARK_CLOSE_SENTINEL}', '…', 16) \
             AS body_snippet \
             FROM notes_fts JOIN notes n ON n.id = notes_fts.note_id \
             WHERE notes_fts MATCH ?1 AND n.trashed_at IS NULL \
             AND (n.locked = 0 OR notes_fts.note_id IN \
               (SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?3)) \
             ORDER BY rank_score LIMIT ?2"
        );

        let mut stmt = guard.prepare(&sql)?;
        let rows = stmt.query_map(params![match_query, limit, title_query], |row| {
            // The two synthetic columns sit immediately after the note's own,
            // so their indices move whenever NOTE_COLUMNS grows.
            Ok((
                read_raw(row)?,
                row.get::<_, f64>(NOTE_COLUMN_COUNT)?,
                row.get::<_, String>(NOTE_COLUMN_COUNT + 1)?,
            ))
        })?;

        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(|(raw, rank, snippet)| {
                let note = Note::try_from(raw)?;
                // The snippet is cut from the body, which a locked note hides.
                let snippet = if note.locked {
                    String::new()
                } else {
                    escape_snippet(&snippet)
                };
                Ok(SearchHit {
                    note,
                    rank,
                    snippet,
                })
            })
            .collect()
    }

    fn upsert_tag(&self, tag: &Tag) -> Result<Tag> {
        let tag = tag.normalised();
        if tag.name.is_empty() {
            return Err(Error::Invalid("a tag needs a name".to_string()));
        }
        let mut guard = self.conn();
        let tx = guard.transaction()?;
        let existing: Vec<Tag> = {
            let mut stmt = tx.prepare(&format!("SELECT {TAG_COLUMNS} FROM tags"))?;
            let rows = stmt.query_map([], read_tag)?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        if tag_name_taken(&existing, &tag.id, &tag.name) {
            return Err(Error::Invalid(format!(
                "a tag called {} already exists",
                tag.name
            )));
        }
        let renamed = existing
            .iter()
            .find(|t| t.id == tag.id)
            .is_some_and(|t| t.name != tag.name);
        tx.execute(
            "INSERT INTO tags (id, name, color, kind, attached_platform, attached_target, \
             attached_label) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, color = excluded.color, \
             kind = excluded.kind, attached_platform = excluded.attached_platform, \
             attached_target = excluded.attached_target, attached_label = excluded.attached_label",
            params![
                tag.id,
                tag.name,
                tag.color,
                tag.kind.as_str(),
                tag.attached_platform,
                tag.attached_target,
                tag.attached_label
            ],
        )?;
        // The search index carries tag names; a rename reaches it here.
        if renamed {
            let notes: Vec<String> = {
                let mut stmt = tx.prepare("SELECT note_id FROM note_tags WHERE tag_id = ?1")?;
                let rows = stmt.query_map(params![tag.id], |r| r.get::<_, String>(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            for note_id in notes {
                if let Some(mut note) = load_note(&tx, &note_id)? {
                    // The name is in the note's file, so a rename
                    // versions every note that carries the tag.
                    note.version_vector.bump(&self.device_id);
                    write_note(&tx, &note)?;
                    reindex_note(&tx, &note)?;
                }
            }
        }
        tx.commit()?;
        Ok(tag)
    }

    fn list_tags(&self) -> Result<Vec<Tag>> {
        let guard = self.conn();
        let mut stmt = guard.prepare(&format!("SELECT {TAG_COLUMNS} FROM tags ORDER BY name"))?;
        let rows = stmt.query_map([], read_tag)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    fn delete_tag(&self, id: &str) -> Result<()> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;

        // Cascade removes the note_tags rows, but the FTS tags column is
        // denormalised, so every affected note has to be reindexed.
        let affected: Vec<String> = {
            let mut stmt = tx.prepare("SELECT note_id FROM note_tags WHERE tag_id = ?1")?;
            let rows = stmt.query_map(params![id], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        let removed = tx.execute("DELETE FROM tags WHERE id = ?1", params![id])?;
        if removed == 0 {
            return Err(Error::TagNotFound(id.to_string()));
        }

        for note_id in affected {
            if let Some(mut note) = load_note(&tx, &note_id)? {
                // The tag comes off the note's file too.
                note.version_vector.bump(&self.device_id);
                write_note(&tx, &note)?;
                reindex_note(&tx, &note)?;
            }
        }
        tx.commit()?;

        Ok(())
    }

    fn set_note_tags(&self, note_id: &NoteId, tag_ids: &[TagId]) -> Result<()> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;

        let mut note =
            load_note(&tx, note_id)?.ok_or_else(|| Error::NoteNotFound(note_id.clone()))?;
        let current: HashSet<String> = {
            let mut stmt = tx.prepare("SELECT tag_id FROM note_tags WHERE note_id = ?1")?;
            let rows = stmt.query_map(params![note_id], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let wanted: HashSet<String> = tag_ids.iter().cloned().collect();
        // A tag deleted meanwhile is named, not a foreign-key error.
        for tag_id in &wanted {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM tags WHERE id = ?1)",
                params![tag_id],
                |r| r.get(0),
            )?;
            if !exists {
                return Err(Error::TagNotFound(tag_id.clone()));
            }
        }

        tx.execute("DELETE FROM note_tags WHERE note_id = ?1", params![note_id])?;
        for tag_id in tag_ids {
            tx.execute(
                "INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?1, ?2)",
                params![note_id, tag_id],
            )?;
        }
        // A tag change is a synced setting, not an edit:
        // versioned so folder sync carries it, never dated.
        if current != wanted {
            note.version_vector.bump(&self.device_id);
            write_note(&tx, &note)?;
        }

        reindex_note(&tx, &note)?;
        tx.commit()?;

        Ok(())
    }

    fn tags_for_note(&self, note_id: &NoteId) -> Result<Vec<Tag>> {
        let guard = self.conn();
        let mut stmt = guard.prepare(
            "SELECT t.id, t.name, t.color, t.kind, t.attached_platform, t.attached_target, \
             t.attached_label FROM tags t \
             JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ?1 ORDER BY t.name",
        )?;
        let rows = stmt.query_map(params![note_id], read_tag)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    fn list_note_tags(&self) -> Result<Vec<crate::model::NoteTag>> {
        let guard = self.conn();
        let mut stmt =
            guard.prepare("SELECT note_id, tag_id FROM note_tags ORDER BY note_id, tag_id")?;
        let rows = stmt.query_map([], |r| {
            Ok(crate::model::NoteTag {
                note_id: r.get(0)?,
                tag_id: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    fn create_reminder(&self, note_id: &NoteId, draft: ReminderDraft) -> Result<Reminder> {
        if draft.kind == ReminderKind::Calendar && draft.rrule.is_none() {
            return Err(Error::Invalid(
                "a calendar reminder needs an rrule".to_string(),
            ));
        }
        if let Some(rule) = &draft.rrule {
            recurrence::validate(rule, draft.fire_at)?;
        }
        let alert = match draft.alert {
            Some(alert) => alert,
            None => self.reminder_alert_defaults()?,
        };

        let mut reminder = Reminder {
            id: new_id(),
            note_id: note_id.clone(),
            kind: draft.kind,
            fire_at: draft.fire_at,
            dtstart: draft.fire_at,
            rrule: draft.rrule,
            snooze_until: None,
            state: ReminderState::Pending,
            alert: ReminderAlert::default(),
            sound: String::new(),
            snooze_minutes: 0,
            ringing_since: None,
            missed_at: None,
        };
        reminder.set_alert_settings(alert);

        let guard = self.conn();
        // A note deleted meanwhile is named, not a foreign-key error.
        if load_note(&guard, note_id)?.is_none() {
            return Err(Error::NoteNotFound(note_id.clone()));
        }
        write_reminder(&guard, &reminder)?;
        Ok(reminder)
    }

    fn get_reminder(&self, id: &str) -> Result<Option<Reminder>> {
        let guard = self.conn();
        load_reminder(&guard, id)
    }

    fn list_reminders_for_note(&self, note_id: &NoteId) -> Result<Vec<Reminder>> {
        let guard = self.conn();
        let sql = format!(
            "SELECT {REMINDER_COLUMNS} FROM reminders WHERE note_id = ?1 \
             ORDER BY COALESCE(snooze_until, fire_at) ASC"
        );
        let mut stmt = guard.prepare(&sql)?;
        let rows = stmt.query_map(params![note_id], read_reminder)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(Reminder::try_from)
            .collect()
    }

    fn list_upcoming_reminders(&self, limit: u32) -> Result<Vec<Reminder>> {
        let guard = self.conn();
        let sql = format!(
            "SELECT {REMINDER_COLUMNS} FROM reminders \
             WHERE state != 'completed' OR missed_at IS NOT NULL \
             ORDER BY COALESCE(snooze_until, fire_at) ASC LIMIT ?1"
        );
        let mut stmt = guard.prepare(&sql)?;
        let rows = stmt.query_map(params![limit], read_reminder)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(Reminder::try_from)
            .collect()
    }

    fn list_due_reminders(&self, now: Timestamp) -> Result<Vec<Reminder>> {
        let guard = self.conn();
        let sql = format!(
            "SELECT {REMINDER_COLUMNS} FROM reminders \
             WHERE state != 'completed' AND ringing_since IS NULL \
               AND COALESCE(snooze_until, fire_at) <= ?1 \
             ORDER BY COALESCE(snooze_until, fire_at) ASC"
        );
        let mut stmt = guard.prepare(&sql)?;
        let rows = stmt.query_map(params![now], read_reminder)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(Reminder::try_from)
            .collect()
    }

    fn next_reminder_due_at(&self) -> Result<Option<Timestamp>> {
        let guard = self.conn();
        // A bare MIN() aggregate always returns exactly one row, NULL when
        // nothing matches — there is no "no rows" case here to call
        // `.optional()` for.
        // A ringing alarm's next moment is its ring cap running out, not its
        // (already passed) due time — see `reminder_flow::wake_at`.
        let next: Option<i64> = guard.query_row(
            "SELECT MIN(CASE WHEN ringing_since IS NOT NULL THEN ringing_since + ?1 \
                             ELSE COALESCE(snooze_until, fire_at) END) \
             FROM reminders \
             WHERE state != 'completed' OR ringing_since IS NOT NULL",
            params![RING_CAP_MS],
            |r| r.get(0),
        )?;
        Ok(next)
    }

    fn update_reminder(&self, id: &str, draft: ReminderDraft) -> Result<Reminder> {
        if draft.kind == ReminderKind::Calendar && draft.rrule.is_none() {
            return Err(Error::Invalid(
                "a calendar reminder needs an rrule".to_string(),
            ));
        }
        if let Some(rule) = &draft.rrule {
            recurrence::validate(rule, draft.fire_at)?;
        }

        let guard = self.conn();
        let existing =
            load_reminder(&guard, id)?.ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;

        let mut reminder = Reminder {
            kind: draft.kind,
            fire_at: draft.fire_at,
            dtstart: draft.fire_at,
            rrule: draft.rrule,
            snooze_until: None,
            state: ReminderState::Pending,
            ringing_since: None,
            missed_at: None,
            ..existing
        };
        if let Some(alert) = draft.alert {
            reminder.set_alert_settings(alert);
        }
        write_reminder(&guard, &reminder)?;
        Ok(reminder)
    }

    fn snooze_reminder(&self, id: &str, until: Timestamp) -> Result<Reminder> {
        let guard = self.conn();
        let mut reminder =
            load_reminder(&guard, id)?.ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;

        reminder_flow::snooze_until(&mut reminder, until);
        write_reminder(&guard, &reminder)?;
        Ok(reminder)
    }

    fn complete_reminder(&self, id: &str) -> Result<Reminder> {
        let guard = self.conn();
        let mut reminder =
            load_reminder(&guard, id)?.ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;

        reminder.state = ReminderState::Completed;
        reminder.snooze_until = None;
        reminder.ringing_since = None;
        reminder.missed_at = None;
        write_reminder(&guard, &reminder)?;
        Ok(reminder)
    }

    fn delete_reminder(&self, id: &str) -> Result<()> {
        let guard = self.conn();
        let removed = guard.execute("DELETE FROM reminders WHERE id = ?1", params![id])?;
        if removed == 0 {
            return Err(Error::ReminderNotFound(id.to_string()));
        }
        Ok(())
    }

    fn fire_reminder(&self, id: &str, now: Timestamp) -> Result<Option<Reminder>> {
        let guard = self.conn();
        let Some(mut reminder) = load_reminder(&guard, id)? else {
            return Ok(None);
        };

        reminder_flow::advance(&mut reminder, now)?;
        reminder.missed_at = None;

        write_reminder(&guard, &reminder)?;
        Ok(Some(reminder))
    }

    fn save_reminder(&self, reminder: &Reminder) -> Result<()> {
        let guard = self.conn();
        write_reminder(&guard, reminder)
    }

    fn mark_note_opened(&self, id: &str, at: Timestamp) -> Result<()> {
        let guard = self.conn();
        let changed = guard.execute(
            "UPDATE notes SET opened_at = ?2 WHERE id = ?1",
            params![id, at],
        )?;
        if changed == 0 {
            return Err(Error::NoteNotFound(id.to_string()));
        }
        Ok(())
    }

    fn list_writing_days(&self, since_day: &str) -> Result<Vec<WritingDay>> {
        let guard = self.conn();
        let mut stmt = guard
            .prepare("SELECT day, edits FROM writing_days WHERE day >= ?1 ORDER BY day ASC")?;
        let rows = stmt.query_map(params![since_day], |r| {
            Ok(WritingDay {
                day: r.get(0)?,
                edits: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    fn board_layout(&self, place: &str) -> Result<Vec<BoardPosition>> {
        let guard = self.conn();
        let mut stmt = guard.prepare(
            "SELECT place, note_id, x, y, w, h, screen FROM board_layout WHERE place = ?1",
        )?;
        let rows = stmt.query_map(params![place], |r| {
            Ok(BoardPosition {
                place: r.get(0)?,
                note_id: r.get(1)?,
                x: r.get(2)?,
                y: r.get(3)?,
                w: r.get(4)?,
                h: r.get(5)?,
                screen: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    fn board_places(&self) -> Result<Vec<(String, usize)>> {
        let guard = self.conn();
        let mut stmt = guard.prepare("SELECT place, COUNT(*) FROM board_layout GROUP BY place")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? as usize)))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    fn set_board_position(&self, position: &BoardPosition) -> Result<()> {
        if !is_board_place(&position.place) {
            return Err(Error::Invalid(format!(
                "not a board place: {}",
                position.place
            )));
        }
        let guard = self.conn();
        write_board_position(&guard, position)
    }

    fn clear_board_position(&self, place: &str, note_id: &str) -> Result<()> {
        self.conn().execute(
            "DELETE FROM board_layout WHERE place = ?1 AND note_id = ?2",
            params![place, note_id],
        )?;
        Ok(())
    }

    fn set_board_layout(
        &self,
        place: &str,
        positions: &[BoardPosition],
        cleared: &[NoteId],
    ) -> Result<()> {
        if !is_board_place(place) {
            return Err(Error::Invalid(format!("not a board place: {place}")));
        }
        if let Some(other) = positions.iter().find(|p| p.place != place) {
            return Err(Error::Invalid(format!(
                "a spot for {} on {} in a layout for {place}",
                other.note_id, other.place
            )));
        }
        let mut guard = self.conn();
        let tx = guard.transaction()?;
        for position in positions {
            write_board_position(&tx, position)?;
        }
        for note_id in cleared {
            tx.execute(
                "DELETE FROM board_layout WHERE place = ?1 AND note_id = ?2",
                params![place, note_id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let guard = self.conn();
        Ok(guard
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?)
    }

    fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        let guard = self.conn();
        guard.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) \
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    fn get_sync_state(&self, note_id: &NoteId) -> Result<Option<SyncState>> {
        let guard = self.conn();
        guard
            .query_row(
                "SELECT note_id, file_name, synced_vector FROM sync_state WHERE note_id = ?1",
                params![note_id],
                read_sync_state,
            )
            .optional()?
            .transpose()
    }

    fn set_sync_state(&self, state: &SyncState) -> Result<()> {
        let guard = self.conn();
        guard.execute(
            "INSERT INTO sync_state (note_id, file_name, synced_vector) VALUES (?1, ?2, ?3) \
             ON CONFLICT (note_id) DO UPDATE SET \
               file_name = excluded.file_name, synced_vector = excluded.synced_vector",
            params![
                state.note_id,
                state.file_name,
                serde_json::to_string(&state.synced_vector)?
            ],
        )?;
        Ok(())
    }

    fn delete_sync_state(&self, note_id: &NoteId) -> Result<()> {
        let guard = self.conn();
        guard.execute(
            "DELETE FROM sync_state WHERE note_id = ?1",
            params![note_id],
        )?;
        Ok(())
    }

    fn list_syncable_notes(&self) -> Result<Vec<Note>> {
        let guard = self.conn();
        let sql = format!("SELECT {NOTE_COLUMNS} FROM notes WHERE trashed_at IS NULL");
        let mut stmt = guard.prepare(&sql)?;
        let rows = stmt.query_map([], read_raw)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .map(Note::try_from)
            .collect()
    }

    fn apply_synced_note(&self, note: Note) -> Result<Note> {
        let mut guard = self.conn();
        let tx = guard.transaction()?;
        write_note(&tx, &note)?;
        reindex_note(&tx, &note)?;
        tx.commit()?;
        Ok(note)
    }

    fn has_pin(&self) -> Result<bool> {
        Ok(self.get_setting(store::settings::PIN_HASH)?.is_some())
    }

    fn set_pin(&self, pin: &str) -> Result<()> {
        store::check_new_pin(self, pin)?;
        let salt = SaltString::generate(&mut OsRng);
        let hash = Argon2::default()
            .hash_password(pin.as_bytes(), &salt)
            .map_err(|e| Error::Invalid(format!("hashing PIN: {e}")))?
            .to_string();
        self.set_setting(store::settings::PIN_HASH, &hash)
    }

    fn check_pin(&self, pin: &str) -> Result<bool> {
        let Some(stored) = self.get_setting(store::settings::PIN_HASH)? else {
            return Err(Error::NoPinSet);
        };
        let parsed = PasswordHash::new(&stored)
            .map_err(|e| Error::Invalid(format!("stored PIN hash unreadable: {e}")))?;
        Ok(Argon2::default()
            .verify_password(pin.as_bytes(), &parsed)
            .is_ok())
    }

    fn clear_pin(&self, current_pin: &str) -> Result<()> {
        if !self.check_pin(current_pin)? {
            return Err(Error::WrongPin);
        }
        let mut guard = self.conn();
        let tx = guard.transaction()?;
        tx.execute(
            "DELETE FROM settings WHERE key = ?1",
            params![store::settings::PIN_HASH],
        )?;
        // With the PIN gone, a note left locked could
        // never be opened again. The current PIN has proven ownership, so
        // every locked note is unlocked. Device-local: not dated,
        // not versioned.
        tx.execute("UPDATE notes SET locked = 0 WHERE locked = 1", [])?;
        tx.commit()?;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Row plumbing
// ---------------------------------------------------------------------------

/// A note exactly as the columns hold it, before the JSON fields are parsed.
struct RawNote {
    id: String,
    kind: String,
    title: String,
    body_md: String,
    checklist_json: String,
    color: String,
    opacity: f64,
    pinned: bool,
    locked: bool,
    created_at: i64,
    updated_at: i64,
    archived_at: Option<i64>,
    trashed_at: Option<i64>,
    device_id: String,
    version_vector: String,
    overlay_x: Option<i32>,
    overlay_y: Option<i32>,
    overlay_w: Option<i32>,
    overlay_h: Option<i32>,
    sort_index: f64,
    on_desktop: bool,
    opened_at: Option<i64>,
    attached_platform: Option<String>,
    attached_target: Option<String>,
    attached_label: Option<String>,
    emoji: Option<String>,
    overlay_open: bool,
    images_json: String,
    overlay_full: bool,
    overlay_picture: i32,
    overlay_text: bool,
}

fn read_raw(row: &Row<'_>) -> rusqlite::Result<RawNote> {
    Ok(RawNote {
        id: row.get(0)?,
        kind: row.get(1)?,
        title: row.get(2)?,
        body_md: row.get(3)?,
        checklist_json: row.get(4)?,
        color: row.get(5)?,
        opacity: row.get(6)?,
        pinned: row.get(7)?,
        locked: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        archived_at: row.get(11)?,
        trashed_at: row.get(12)?,
        device_id: row.get(13)?,
        version_vector: row.get(14)?,
        overlay_x: row.get(15)?,
        overlay_y: row.get(16)?,
        overlay_w: row.get(17)?,
        overlay_h: row.get(18)?,
        sort_index: row.get(19)?,
        on_desktop: row.get(20)?,
        opened_at: row.get(21)?,
        attached_platform: row.get(22)?,
        attached_target: row.get(23)?,
        attached_label: row.get(24)?,
        emoji: row.get(25)?,
        overlay_open: row.get(26)?,
        images_json: row.get(27)?,
        overlay_full: row.get(28)?,
        overlay_picture: row.get(29)?,
        overlay_text: row.get(30)?,
    })
}

impl TryFrom<RawNote> for Note {
    type Error = Error;

    fn try_from(raw: RawNote) -> Result<Self> {
        Ok(Note {
            kind: NoteKind::parse(&raw.kind)
                .ok_or_else(|| Error::Invalid(format!("unknown note kind: {}", raw.kind)))?,
            checklist: serde_json::from_str::<Vec<ChecklistItem>>(&raw.checklist_json)?,
            version_vector: serde_json::from_str::<VersionVector>(&raw.version_vector)?,
            opacity: raw.opacity as f32,
            id: raw.id,
            title: raw.title,
            body_md: raw.body_md,
            color: raw.color,
            pinned: raw.pinned,
            on_desktop: raw.on_desktop,
            locked: raw.locked,
            created_at: raw.created_at,
            updated_at: raw.updated_at,
            archived_at: raw.archived_at,
            trashed_at: raw.trashed_at,
            device_id: raw.device_id,
            overlay_x: raw.overlay_x,
            overlay_y: raw.overlay_y,
            overlay_w: raw.overlay_w,
            overlay_h: raw.overlay_h,
            overlay_open: raw.overlay_open,
            overlay_full: raw.overlay_full,
            overlay_picture: raw.overlay_picture,
            overlay_text: raw.overlay_text,
            images: serde_json::from_str::<Vec<crate::model::NoteImage>>(&raw.images_json)?,
            sort_index: raw.sort_index,
            opened_at: raw.opened_at,
            attached_platform: raw.attached_platform,
            attached_target: raw.attached_target,
            attached_label: raw.attached_label,
            emoji: raw.emoji,
        })
    }
}

/// What `read_tag` reads, in order.
const TAG_COLUMNS: &str =
    "id, name, color, kind, attached_platform, attached_target, attached_label";

fn read_tag(row: &Row<'_>) -> rusqlite::Result<Tag> {
    let kind: String = row.get(3)?;
    Ok(Tag {
        id: row.get(0)?,
        name: row.get(1)?,
        color: row.get(2)?,
        kind: TagKind::parse(&kind).unwrap_or(TagKind::Manual),
        attached_platform: row.get(4)?,
        attached_target: row.get(5)?,
        attached_label: row.get(6)?,
    })
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

const REMINDER_COLUMNS: &str = "id, note_id, kind, fire_at, dtstart, rrule, snooze_until, state, \
                                alert, sound, snooze_minutes, ringing_since, missed_at";

struct RawReminder {
    id: String,
    note_id: String,
    kind: String,
    fire_at: i64,
    dtstart: i64,
    rrule: Option<String>,
    snooze_until: Option<i64>,
    state: String,
    alert: String,
    sound: String,
    snooze_minutes: u32,
    ringing_since: Option<i64>,
    missed_at: Option<i64>,
}

fn read_reminder(row: &Row<'_>) -> rusqlite::Result<RawReminder> {
    Ok(RawReminder {
        id: row.get(0)?,
        note_id: row.get(1)?,
        kind: row.get(2)?,
        fire_at: row.get(3)?,
        dtstart: row.get(4)?,
        rrule: row.get(5)?,
        snooze_until: row.get(6)?,
        state: row.get(7)?,
        alert: row.get(8)?,
        sound: row.get(9)?,
        snooze_minutes: row.get(10)?,
        ringing_since: row.get(11)?,
        missed_at: row.get(12)?,
    })
}

impl TryFrom<RawReminder> for Reminder {
    type Error = Error;

    fn try_from(raw: RawReminder) -> Result<Self> {
        Ok(Reminder {
            kind: ReminderKind::parse(&raw.kind)
                .ok_or_else(|| Error::Invalid(format!("unknown reminder kind: {}", raw.kind)))?,
            state: ReminderState::parse(&raw.state)
                .ok_or_else(|| Error::Invalid(format!("unknown reminder state: {}", raw.state)))?,
            id: raw.id,
            note_id: raw.note_id,
            fire_at: raw.fire_at,
            dtstart: raw.dtstart,
            rrule: raw.rrule,
            snooze_until: raw.snooze_until,
            alert: ReminderAlert::parse(&raw.alert)
                .ok_or_else(|| Error::Invalid(format!("unknown reminder alert: {}", raw.alert)))?,
            sound: raw.sound,
            snooze_minutes: raw.snooze_minutes,
            ringing_since: raw.ringing_since,
            missed_at: raw.missed_at,
        })
    }
}

fn load_reminder(conn: &Connection, id: &str) -> Result<Option<Reminder>> {
    let sql = format!("SELECT {REMINDER_COLUMNS} FROM reminders WHERE id = ?1");
    let raw = conn
        .query_row(&sql, params![id], read_reminder)
        .optional()?;
    raw.map(Reminder::try_from).transpose()
}

fn write_reminder(conn: &Connection, reminder: &Reminder) -> Result<()> {
    conn.execute(
        "INSERT INTO reminders (id, note_id, kind, fire_at, dtstart, rrule, snooze_until, state, \
         alert, sound, snooze_minutes, ringing_since, missed_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) \
         ON CONFLICT (id) DO UPDATE SET \
           note_id = excluded.note_id, kind = excluded.kind, fire_at = excluded.fire_at, \
           dtstart = excluded.dtstart, rrule = excluded.rrule, \
           snooze_until = excluded.snooze_until, state = excluded.state, \
           alert = excluded.alert, sound = excluded.sound, \
           snooze_minutes = excluded.snooze_minutes, ringing_since = excluded.ringing_since, \
           missed_at = excluded.missed_at",
        params![
            reminder.id,
            reminder.note_id,
            reminder.kind.as_str(),
            reminder.fire_at,
            reminder.dtstart,
            reminder.rrule,
            reminder.snooze_until,
            reminder.state.as_str(),
            reminder.alert.as_str(),
            reminder.sound,
            reminder.snooze_minutes,
            reminder.ringing_since,
            reminder.missed_at,
        ],
    )?;
    Ok(())
}

/// Counts one write towards today in the writing log (F1.3's streak).
/// One card's spot on its place, replacing any earlier one (V12).
fn write_board_position(conn: &Connection, position: &BoardPosition) -> Result<()> {
    conn.execute(
        "INSERT INTO board_layout (place, note_id, x, y, w, h, screen) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
         ON CONFLICT (place, note_id) DO UPDATE SET x = excluded.x, y = excluded.y, \
         w = excluded.w, h = excluded.h, screen = excluded.screen",
        params![
            position.place,
            position.note_id,
            position.x,
            position.y,
            position.w,
            position.h,
            position.screen
        ],
    )?;
    Ok(())
}

fn record_writing(conn: &Connection, at: Timestamp) -> Result<()> {
    conn.execute(
        "INSERT INTO writing_days (day, edits) VALUES (?1, 1) \
         ON CONFLICT (day) DO UPDATE SET edits = edits + 1",
        params![local_day(at)],
    )?;
    Ok(())
}

fn load_note(conn: &Connection, id: &str) -> Result<Option<Note>> {
    let sql = format!("SELECT {NOTE_COLUMNS} FROM notes WHERE id = ?1");
    let raw = conn.query_row(&sql, params![id], read_raw).optional()?;

    raw.map(Note::try_from).transpose()
}

fn write_note(tx: &Transaction<'_>, note: &Note) -> Result<()> {
    tx.execute(
        "INSERT INTO notes (id, kind, title, body_md, checklist_json, color, opacity, pinned, \
         locked, created_at, updated_at, archived_at, trashed_at, device_id, version_vector, \
         overlay_x, overlay_y, overlay_w, overlay_h, sort_index, on_desktop, opened_at, \
         attached_platform, attached_target, attached_label, emoji, overlay_open, images_json, \
         overlay_full, overlay_picture, overlay_text) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, \
                 ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31) \
         ON CONFLICT (id) DO UPDATE SET \
           kind = excluded.kind, title = excluded.title, body_md = excluded.body_md, \
           checklist_json = excluded.checklist_json, color = excluded.color, \
           opacity = excluded.opacity, pinned = excluded.pinned, locked = excluded.locked, \
           updated_at = excluded.updated_at, archived_at = excluded.archived_at, \
           trashed_at = excluded.trashed_at, device_id = excluded.device_id, \
           version_vector = excluded.version_vector, overlay_x = excluded.overlay_x, \
           overlay_y = excluded.overlay_y, overlay_w = excluded.overlay_w, \
           overlay_h = excluded.overlay_h, sort_index = excluded.sort_index, \
           on_desktop = excluded.on_desktop, opened_at = excluded.opened_at, \
           attached_platform = excluded.attached_platform, \
           attached_target = excluded.attached_target, attached_label = excluded.attached_label, \
           emoji = excluded.emoji, overlay_open = excluded.overlay_open, \
           images_json = excluded.images_json, overlay_full = excluded.overlay_full, \
           overlay_picture = excluded.overlay_picture, overlay_text = excluded.overlay_text",
        params![
            note.id,
            note.kind.as_str(),
            note.title,
            note.body_md,
            serde_json::to_string(&note.checklist)?,
            note.color,
            note.opacity as f64,
            note.pinned,
            note.locked,
            note.created_at,
            note.updated_at,
            note.archived_at,
            note.trashed_at,
            note.device_id,
            serde_json::to_string(&note.version_vector)?,
            note.overlay_x,
            note.overlay_y,
            note.overlay_w,
            note.overlay_h,
            note.sort_index,
            note.on_desktop,
            note.opened_at,
            note.attached_platform,
            note.attached_target,
            note.attached_label,
            note.emoji,
            note.overlay_open,
            serde_json::to_string(&note.images)?,
            note.overlay_full,
            note.overlay_picture,
            note.overlay_text,
        ],
    )?;
    Ok(())
}

/// Replaces the note's FTS row. Tag names are pulled fresh so a tag rename or
/// reassignment shows up in search without touching the note itself.
fn reindex_note(tx: &Transaction<'_>, note: &Note) -> Result<()> {
    write_index(
        tx,
        &note.id,
        &note.title,
        &note.body_md,
        &note.checklist_text(),
    )
}

/// Reindexes a note from the four columns the index needs, which every
/// schema since V1 has — for a migration, which must not read through
/// [`NOTE_COLUMNS`]: that list names today's columns, and a column a later
/// migration adds does not exist yet (found in F1.7: V13's `emoji` made
/// V11's reindex fail quietly).
pub(super) fn reindex_by_id(tx: &Transaction<'_>, note_id: &str) -> Result<()> {
    let row: Option<(String, String, String)> = tx
        .query_row(
            "SELECT title, body_md, checklist_json FROM notes WHERE id = ?1",
            params![note_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((title, body_md, checklist_json)) = row else {
        return Ok(());
    };
    let checklist = serde_json::from_str::<Vec<ChecklistItem>>(&checklist_json)
        .map(|items| {
            items
                .iter()
                .map(|i| i.text.as_str())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();
    write_index(tx, note_id, &title, &body_md, &checklist)
}

fn write_index(
    tx: &Transaction<'_>,
    note_id: &str,
    title: &str,
    body_md: &str,
    checklist: &str,
) -> Result<()> {
    let tag_text: String = {
        let mut stmt = tx.prepare(
            "SELECT t.name FROM tags t JOIN note_tags nt ON nt.tag_id = t.id \
             WHERE nt.note_id = ?1",
        )?;
        let names = stmt.query_map(params![note_id], |r| r.get::<_, String>(0))?;
        names.collect::<rusqlite::Result<Vec<_>>>()?.join(" ")
    };

    tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![note_id])?;
    tx.execute(
        "INSERT INTO notes_fts (note_id, title, body, checklist, tags) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![note_id, title, body_md, checklist, tag_text],
    )?;

    Ok(())
}

/// Before notes are deleted for good, records a tombstone for each
/// one folder sync knew (it has a `sync_state` row, which the delete then
/// cascades away), in the same transaction, so its file is never read back
/// in as a new note.
fn record_sync_deletions(tx: &Transaction<'_>, ids: &[String]) -> Result<()> {
    let mut deleted = Vec::new();
    for id in ids {
        if let Some(state) = tx
            .query_row(
                "SELECT note_id, file_name, synced_vector FROM sync_state WHERE note_id = ?1",
                params![id],
                read_sync_state,
            )
            .optional()?
        {
            deleted.push(state?);
        }
    }
    let raw: Option<String> = tx
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![store::settings::SYNC_DELETED],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(list) = add_sync_tombstones(raw.as_deref(), &deleted) {
        tx.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) \
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![store::settings::SYNC_DELETED, list],
        )?;
    }
    Ok(())
}

fn read_sync_state(row: &Row<'_>) -> rusqlite::Result<Result<SyncState>> {
    let note_id: String = row.get(0)?;
    let file_name: String = row.get(1)?;
    let synced_vector_json: String = row.get(2)?;
    Ok(serde_json::from_str::<VersionVector>(&synced_vector_json)
        .map(|synced_vector| SyncState {
            note_id,
            file_name,
            synced_vector,
        })
        .map_err(Error::from))
}

fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT value FROM sync_meta WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()?)
}

fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES (?1, ?2) \
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// Returns the WHERE fragment plus the tag id bound to `?1` and the app
/// target bound to `?2`. Both parameters are always bound (as an empty string
/// when unused) so the parameter indices stay identical across every shape of
/// the query.
fn filter_clause(filter: &NoteFilter) -> (String, Option<String>, Option<String>) {
    let mut clauses = vec![match filter.state {
        NoteState::Active => "n.trashed_at IS NULL AND n.archived_at IS NULL".to_string(),
        NoteState::Archived => "n.trashed_at IS NULL AND n.archived_at IS NOT NULL".to_string(),
        NoteState::Trashed => "n.trashed_at IS NOT NULL".to_string(),
        NoteState::All => "1 = 1".to_string(),
    }];

    if filter.pinned_only {
        clauses.push("n.pinned = 1".to_string());
    }

    // Interpolated rather than bound because `NoteKind` is a closed enum whose
    // `as_str` returns one of two fixed literals — there is no user input on
    // this path to inject with, and binding it would need a parameter slot
    // the tag-id and app-target shapes below are deliberately keeping stable.
    if let Some(kind) = filter.kind {
        clauses.push(format!("n.kind = '{}'", kind.as_str()));
    }

    let tag_id = match &filter.tag_id {
        Some(tag_id) => {
            clauses.push("nt.tag_id = ?1".to_string());
            Some(tag_id.clone())
        }
        None => {
            // Keeps ?1 bound and unused rather than renumbering the query.
            clauses.push("?1 = ?1".to_string());
            None
        }
    };

    // The read-only ambient layer's rule (replacing M3's "untagged always
    // shows" clause): a note matches if it is kept on the desktop, attached
    // to this app directly, or carries an attachment tag for
    // it. The tag EXISTS is independent of the `tag_id` join
    // above, because the two filters answer unrelated questions and a note
    // can be reached by either, both, or neither.
    //
    // `?2` stays bound to an empty string when `app_target` is `None` (rather
    // than switching the SQL shape), which is also what makes "no foreground
    // app known" fall out correctly as "nothing is attached": neither a note's
    // nor a tag's `attached_target` is ever stored empty (both
    // `set_attachment`s refuse a blank target), so only `n.on_desktop = 1`
    // can still match.
    //
    // An .exe name matches without regard to (ASCII) case, as
    // Windows treats it: detection reports `Code.exe`, a typed attachment
    // may say `code.exe`. Stored targets keep their own spelling.
    let app_target = if filter.on_desktop_or_bound {
        clauses.push(
            "(n.on_desktop = 1 OR n.attached_target = ?2 COLLATE NOCASE \
              OR EXISTS (SELECT 1 FROM note_tags nt_at \
              JOIN tags t_at ON t_at.id = nt_at.tag_id \
              WHERE nt_at.note_id = n.id AND t_at.attached_target = ?2 COLLATE NOCASE))"
                .to_string(),
        );
        filter.app_target.clone()
    } else {
        clauses.push("?2 = ?2".to_string());
        None
    };

    (clauses.join(" AND "), tag_id, app_target)
}

/// The ORDER BY body for a sort.
///
/// Every order ends with `n.id` so two notes written in the same millisecond
/// still come back in a stable order — without that tiebreak a paged Manage
/// Notes list can show one note twice and skip another.
fn order_clause(sort: NoteSort) -> &'static str {
    match sort {
        NoteSort::PinnedThenUpdated => "n.pinned DESC, n.updated_at DESC, n.id ASC",
        NoteSort::UpdatedDesc => "n.updated_at DESC, n.id ASC",
        NoteSort::UpdatedAsc => "n.updated_at ASC, n.id ASC",
        NoteSort::CreatedDesc => "n.created_at DESC, n.id ASC",
        NoteSort::CreatedAsc => "n.created_at ASC, n.id ASC",
        // `n.title = ''` yields 0 before 1, so untitled notes land at the end
        // of an A–Z list rather than forming a block of blanks at the top.
        NoteSort::TitleAsc => "(n.title = '') ASC, n.title COLLATE NOCASE ASC, n.id ASC",
        NoteSort::TitleDesc => "(n.title = '') ASC, n.title COLLATE NOCASE DESC, n.id ASC",
        NoteSort::Manual => "n.pinned DESC, n.sort_index ASC, n.id ASC",
    }
}

/// Private-use code points standing in for the `<mark>` tags while the snippet
/// is still raw. FTS5 inserts its delimiters verbatim and escapes nothing
/// around them, so asking it for literal `<mark>` would mean an excerpt of a
/// note body containing `<img onerror=…>` arrives as live markup.
const MARK_OPEN_SENTINEL: char = '\u{E000}';
const MARK_CLOSE_SENTINEL: char = '\u{E001}';

/// Escapes an FTS5 excerpt and turns the sentinels back into real tags, in one
/// pass so a sentinel can never be escaped and a `<` in the note can never
/// become a tag.
fn escape_snippet(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 16);
    for ch in raw.chars() {
        match ch {
            MARK_OPEN_SENTINEL => out.push_str("<mark>"),
            MARK_CLOSE_SENTINEL => out.push_str("</mark>"),
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            other => out.push(other),
        }
    }
    out
}

/// Turns typed text into an FTS5 MATCH expression.
///
/// Users type prose, not query syntax; feeding it to FTS5 raw turns a stray
/// quote or hyphen into a syntax error. Each token becomes a quoted phrase,
/// and the final token gets a prefix `*` so results narrow as you type.
fn build_match_query(input: &str) -> Option<String> {
    build_query(input, "")
}

/// [`build_match_query`] held to the title column: what a locked note may
/// match on.
fn build_title_match_query(input: &str) -> Option<String> {
    build_query(input, "title : ")
}

fn build_query(input: &str, column: &str) -> Option<String> {
    let tokens: Vec<String> = input
        .split_whitespace()
        .map(|token| {
            token
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '_')
                .collect::<String>()
        })
        .filter(|token| !token.is_empty())
        .collect();

    if tokens.is_empty() {
        return None;
    }

    let last = tokens.len() - 1;
    let expression = tokens
        .iter()
        .enumerate()
        .map(|(index, token)| {
            if index == last {
                format!("{column}\"{token}\"*")
            } else {
                format!("{column}\"{token}\"")
            }
        })
        .collect::<Vec<_>>()
        .join(" AND ");

    Some(expression)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_two_column_lists_stay_the_same_length() {
        // They are read positionally by the same row reader, so a column added
        // to one and not the other silently shifts every field after it.
        assert_eq!(
            column_count(NOTE_COLUMNS),
            column_count(NOTE_COLUMNS_PREFIXED)
        );
        assert_eq!(NOTE_COLUMN_COUNT, column_count(NOTE_COLUMNS));
    }

    #[test]
    fn a_blank_query_matches_nothing_rather_than_everything() {
        assert!(build_match_query("").is_none());
        assert!(build_match_query("   ").is_none());
        assert!(build_match_query("!!! ???").is_none());
    }

    #[test]
    fn the_last_token_is_a_prefix_match() {
        assert_eq!(build_match_query("groceries").unwrap(), "\"groceries\"*");
        assert_eq!(
            build_match_query("buy milk").unwrap(),
            "\"buy\" AND \"milk\"*"
        );
    }

    #[test]
    fn fts_syntax_characters_are_stripped_not_passed_through() {
        // A raw `"` or `*` here would be an FTS5 syntax error at query time.
        assert_eq!(build_match_query("\"quoted\"").unwrap(), "\"quoted\"*");
        assert_eq!(build_match_query("a-b").unwrap(), "\"ab\"*");
    }
}
