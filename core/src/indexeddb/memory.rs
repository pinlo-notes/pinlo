//! Pure in-memory half of the IndexedDB store — see the module doc comment.
//!
//! Every method here mirrors `sqlite::SqliteStore`'s behaviour exactly (same
//! filters, same sort orders, same version-vector bumping, same PIN
//! handling) so a note created on the web build looks identical to one
//! created on desktop. The one deliberate divergence is `search`: there is no
//! IndexedDB equivalent of SQLite's FTS5 virtual table, so this is a smaller
//! in-memory substring/token index rather than a BM25-ranked one — see ADR
//! 0005 for why that is an acceptable v1 rather than a gap discovered later.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;

use crate::error::{Error, Result};
use crate::model::{
    is_board_place, is_note_color, local_day, new_id, next_sort_index, now_ms, split_bindings,
    tag_name_taken, BoardPosition, BulkAction, LegacyBinding, Note, NoteDraft, NoteFilter, NoteId,
    NotePatch, NoteSort, NoteState, Reminder, ReminderAlert, ReminderDraft, ReminderKind,
    ReminderState, SearchHit, SyncState, Tag, TagId, Timestamp, VersionVector, WritingDay,
    DEFAULT_NOTE_COLOR, DEFAULT_NOTE_OPACITY, TRASH_RETENTION_MS,
};
use crate::store::{self, NoteStore};
use crate::{recurrence, reminder_flow};

#[cfg(target_arch = "wasm32")]
use crate::indexeddb::persist;

/// Everything the store holds, as plain Rust collections. Loaded whole from
/// IndexedDB at boot and mutated in place from then on — see the module doc
/// comment for why that is an acceptable trade for a web demo's scale.
#[derive(Default)]
pub struct MemoryState {
    pub notes: HashMap<NoteId, Note>,
    pub tags: HashMap<TagId, Tag>,
    pub note_tags: HashMap<NoteId, HashSet<TagId>>,
    pub reminders: HashMap<String, Reminder>,
    pub settings: HashMap<String, String>,
    pub sync_state: HashMap<NoteId, SyncState>,
    /// The writing log: local day to writes that day.
    pub writing_days: HashMap<String, u32>,
    /// Focus-mode board layouts (SQLite's V12), by place and note.
    /// Kept in memory only: the web build has no focus mode, so nothing writes
    /// them there yet, and they are device-local like `overlay_x/y`.
    pub board_layout: HashMap<(String, NoteId), BoardPosition>,
}

pub struct IndexedDbStore {
    state: RefCell<MemoryState>,
    device_id: String,
}

impl IndexedDbStore {
    /// An empty store with a freshly generated device id. `persist::boot`
    /// calls [`Self::hydrate`] on one of these once IndexedDB has answered,
    /// before it is ever handed to the UI.
    pub fn empty() -> Self {
        Self {
            state: RefCell::new(MemoryState::default()),
            device_id: new_id(),
        }
    }

    /// SQLite's V11 for this store: every pre-V11 tag →
    /// app binding moves onto its tag, a tag bound to several apps split one
    /// tag per app with its notes ([`split_bindings`]). `bindings` is the
    /// legacy `app_bindings` store in the order its rows were read. Returns
    /// the tags written and the notes whose links changed, for
    /// `persist::boot` to write back before it clears the legacy store.
    /// Idempotent: with no bindings left it does nothing.
    pub fn split_legacy_bindings(&self, bindings: &[LegacyBinding]) -> (Vec<Tag>, Vec<NoteId>) {
        if bindings.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let mut state = self.state.borrow_mut();
        let mut tags: Vec<Tag> = state.tags.values().cloned().collect();
        tags.sort_by(|a, b| a.id.cmp(&b.id));
        let links: Vec<crate::model::NoteTag> = state
            .note_tags
            .iter()
            .flat_map(|(note_id, ids)| {
                ids.iter().map(|tag_id| crate::model::NoteTag {
                    note_id: note_id.clone(),
                    tag_id: tag_id.clone(),
                })
            })
            .collect();
        let split = split_bindings(&tags, &links, bindings, new_id);
        let written: Vec<Tag> = split.updated.into_iter().chain(split.created).collect();
        for tag in &written {
            state.tags.insert(tag.id.clone(), tag.clone());
        }
        let mut touched: Vec<NoteId> = Vec::new();
        for link in split.links {
            state
                .note_tags
                .entry(link.note_id.clone())
                .or_default()
                .insert(link.tag_id);
            if !touched.contains(&link.note_id) {
                touched.push(link.note_id);
            }
        }
        (written, touched)
    }

    /// The tag ids linked to `note_id`, for writing a note's links back.
    pub fn note_tag_ids(&self, note_id: &str) -> Vec<TagId> {
        let mut ids: Vec<TagId> = self
            .state
            .borrow()
            .note_tags
            .get(note_id)
            .map(|set| set.iter().cloned().collect())
            .unwrap_or_default();
        ids.sort();
        ids
    }

    /// Replaces the cache wholesale with what IndexedDB had, reusing a
    /// previously persisted device id when there is one — a fresh id every
    /// reload would make every note's version vector grow forever for no
    /// reason.
    pub fn hydrate(
        notes: Vec<Note>,
        tags: Vec<Tag>,
        note_tags: HashMap<NoteId, HashSet<TagId>>,
        reminders: Vec<Reminder>,
        settings: HashMap<String, String>,
        sync_state: Vec<SyncState>,
        writing_days: Vec<WritingDay>,
    ) -> Self {
        let device_id = settings.get(DEVICE_ID_KEY).cloned().unwrap_or_else(new_id);
        let mut notes: HashMap<NoteId, Note> =
            notes.into_iter().map(|n| (n.id.clone(), n)).collect();
        // A note flagged locked with no PIN left to open it, as
        // SQLite's open repairs it. Device-local: not dated, not versioned.
        if !settings.contains_key(store::settings::PIN_HASH) {
            for note in notes.values_mut() {
                note.locked = false;
            }
        }
        // A note deleted by an earlier build left its reminders and tag links
        // behind; they belong to nothing, so they are not loaded (a reminder
        // of a deleted note would still ring).
        // Nor are links to a tag deleted by an earlier build.
        let tags: HashMap<TagId, Tag> = tags.into_iter().map(|t| (t.id.clone(), t)).collect();
        let mut note_tags = note_tags;
        note_tags.retain(|note_id, _| notes.contains_key(note_id));
        for links in note_tags.values_mut() {
            links.retain(|tag_id| tags.contains_key(tag_id));
        }
        let reminders = reminders
            .into_iter()
            .filter(|r| notes.contains_key(&r.note_id))
            .map(|r| (r.id.clone(), r))
            .collect();

        let store = Self {
            state: RefCell::new(MemoryState {
                notes,
                tags,
                note_tags,
                reminders,
                settings,
                sync_state: sync_state
                    .into_iter()
                    .map(|s| (s.note_id.clone(), s))
                    .collect(),
                writing_days: writing_days.into_iter().map(|d| (d.day, d.edits)).collect(),
                board_layout: HashMap::new(),
            }),
            device_id,
        };
        store
            .state
            .borrow_mut()
            .settings
            .insert(DEVICE_ID_KEY.to_string(), store.device_id.clone());
        store
    }
}

impl IndexedDbStore {
    /// SQLite's V9 backfill, the IndexedDB way: the first boot after the
    /// writing log existed fills it from every note's `created_at` and
    /// `updated_at` (each note once per day), then records that it has, so
    /// it never runs again. Returns the rows to persist.
    pub fn backfill_writing_log_once(&self) -> Vec<WritingDay> {
        if self
            .state
            .borrow()
            .settings
            .contains_key(WRITING_BACKFILLED_KEY)
        {
            return Vec::new();
        }
        let mut state = self.state.borrow_mut();
        let mut per_day: HashMap<String, HashSet<NoteId>> = HashMap::new();
        for note in state.notes.values() {
            for at in [note.created_at, note.updated_at] {
                per_day
                    .entry(local_day(at))
                    .or_default()
                    .insert(note.id.clone());
            }
        }
        let mut rows = Vec::new();
        for (day, notes) in per_day {
            let edits = state.writing_days.entry(day.clone()).or_insert(0);
            *edits = (*edits).max(notes.len() as u32);
            rows.push(WritingDay { day, edits: *edits });
        }
        state
            .settings
            .insert(WRITING_BACKFILLED_KEY.to_string(), "true".to_string());
        rows
    }

    fn record_writing(&self, at: Timestamp) {
        let day = local_day(at);
        let mut state = self.state.borrow_mut();
        let edits = state.writing_days.entry(day.clone()).or_insert(0);
        *edits += 1;
        let _row = WritingDay { day, edits: *edits };
        drop(state);
        #[cfg(target_arch = "wasm32")]
        persist::queue_writing_day_write(&_row);
    }

    fn write_reminder(&self, reminder: &Reminder) {
        self.state
            .borrow_mut()
            .reminders
            .insert(reminder.id.clone(), reminder.clone());
        #[cfg(target_arch = "wasm32")]
        persist::queue_reminder_write(reminder);
    }
}

/// Settings key recording that the writing log has been backfilled.
pub const WRITING_BACKFILLED_KEY: &str = "__writing_backfilled";

/// Settings key the device id is persisted under — internal bookkeeping, not
/// part of `crate::store::settings`'s public keys because no shell but this
/// one needs to read it back.
const DEVICE_ID_KEY: &str = "__device_id";

fn purge_predicate(note: &Note, cutoff: Timestamp) -> bool {
    note.trashed_at.map(|t| t < cutoff).unwrap_or(false)
}

/// Deletes a note for good with everything that hangs off it — its tag
/// links, reminders, board spots and sync bookkeeping — as SQLite's foreign
/// keys cascade (the reminders and, in IndexedDB, the tag links used
/// to stay, so a deleted note's reminders still listed and rang). `None`
/// when there was no such note; otherwise its sync bookkeeping, if any.
fn forget_note(state: &mut MemoryState, id: &str) -> Option<Option<SyncState>> {
    state.notes.remove(id)?;
    state.note_tags.remove(id);
    state.board_layout.retain(|(_, note), _| note != id);
    let reminders: Vec<String> = state
        .reminders
        .values()
        .filter(|r| r.note_id == id)
        .map(|r| r.id.clone())
        .collect();
    for reminder in &reminders {
        state.reminders.remove(reminder);
    }
    let synced = state.sync_state.remove(id);

    #[cfg(target_arch = "wasm32")]
    {
        persist::queue_note_delete(id);
        persist::queue_note_tags_delete(id);
        for reminder in &reminders {
            persist::queue_reminder_delete(reminder);
        }
        if synced.is_some() {
            persist::queue_sync_state_delete(id);
        }
    }
    Some(synced)
}

fn matches_filter(
    note: &Note,
    filter: &NoteFilter,
    note_tags: &HashMap<NoteId, HashSet<TagId>>,
    tags: &HashMap<TagId, Tag>,
) -> bool {
    let state_ok = match filter.state {
        NoteState::Active => note.archived_at.is_none() && note.trashed_at.is_none(),
        NoteState::Archived => note.archived_at.is_some() && note.trashed_at.is_none(),
        NoteState::Trashed => note.trashed_at.is_some(),
        NoteState::All => true,
    };
    if !state_ok {
        return false;
    }
    if filter.pinned_only && !note.pinned {
        return false;
    }
    if let Some(kind) = filter.kind {
        if note.kind != kind {
            return false;
        }
    }
    if let Some(tag_id) = &filter.tag_id {
        if !note_tags
            .get(&note.id)
            .map(|s| s.contains(tag_id))
            .unwrap_or(false)
        {
            return false;
        }
    }
    if filter.on_desktop_or_bound {
        // Carries an attachment tag for the app in front.
        let bound = filter
            .app_target
            .as_ref()
            .map(|app_target| {
                note_tags
                    .get(&note.id)
                    .map(|ids| {
                        ids.iter().any(|tag_id| {
                            tags.get(tag_id).is_some_and(|t| {
                                t.attached_target
                                    .as_deref()
                                    .is_some_and(|target| target.eq_ignore_ascii_case(app_target))
                            })
                        })
                    })
                    .unwrap_or(false)
            })
            .unwrap_or(false);
        // Attached straight to the app in front. Both
        // compare without regard to case, as Windows names .exe files and
        // as `SqliteStore` does.
        let attached = match (&filter.app_target, &note.attached_target) {
            (Some(app), Some(target)) => !target.is_empty() && app.eq_ignore_ascii_case(target),
            _ => false,
        };
        if !(note.on_desktop || attached || bound) {
            return false;
        }
    }
    true
}

fn compare(sort: NoteSort, a: &Note, b: &Note) -> std::cmp::Ordering {
    use std::cmp::Ordering;

    let tiebreak = || a.id.cmp(&b.id);
    match sort {
        NoteSort::PinnedThenUpdated => b
            .pinned
            .cmp(&a.pinned)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(tiebreak),
        NoteSort::UpdatedDesc => b.updated_at.cmp(&a.updated_at).then_with(tiebreak),
        NoteSort::UpdatedAsc => a.updated_at.cmp(&b.updated_at).then_with(tiebreak),
        NoteSort::CreatedDesc => b.created_at.cmp(&a.created_at).then_with(tiebreak),
        NoteSort::CreatedAsc => a.created_at.cmp(&b.created_at).then_with(tiebreak),
        NoteSort::TitleAsc => (a.title.is_empty())
            .cmp(&b.title.is_empty())
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
            .then_with(tiebreak),
        NoteSort::TitleDesc => {
            let ord = (a.title.is_empty()).cmp(&b.title.is_empty());
            if ord != Ordering::Equal {
                return ord.then_with(tiebreak);
            }
            b.title
                .to_lowercase()
                .cmp(&a.title.to_lowercase())
                .then_with(tiebreak)
        }
        NoteSort::Manual => b
            .pinned
            .cmp(&a.pinned)
            .then_with(|| {
                a.sort_index
                    .partial_cmp(&b.sort_index)
                    .unwrap_or(Ordering::Equal)
            })
            .then_with(tiebreak),
    }
}

impl NoteStore for IndexedDbStore {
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
            overlay_x: None,
            overlay_y: None,
            overlay_w: None,
            overlay_h: None,
            overlay_open: false,
            overlay_full: false,
            overlay_picture: 0,
            overlay_text: false,
            images: Vec::new(),
            // Set below, against the notes already there: see `next_sort_index`.
            sort_index: 0.0,
            opened_at: None,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
            emoji: draft.emoji.as_deref().and_then(crate::model::clean_emoji),
        };

        let mut state = self.state.borrow_mut();
        let max = state.notes.values().map(|n| n.sort_index).reduce(f64::max);
        let note = Note {
            sort_index: next_sort_index(now, max),
            ..note
        };
        state.notes.insert(note.id.clone(), note.clone());
        drop(state);
        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(&note);
        self.record_writing(now);

        Ok(note)
    }

    fn get_note(&self, id: &str) -> Result<Option<Note>> {
        Ok(self.state.borrow().notes.get(id).cloned())
    }

    fn update_note(&self, patch: NotePatch) -> Result<Note> {
        let mut state = self.state.borrow_mut();
        let note = state
            .notes
            .get_mut(&patch.id)
            .ok_or_else(|| Error::NoteNotFound(patch.id.clone()))?;

        let before = note.clone();
        patch.apply_to(note);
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
        let out = note.clone();
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(&out);
        if wrote {
            self.record_writing(out.updated_at);
        }
        self.note_desktop_changed(&before, &out)?;
        Ok(out)
    }

    fn list_notes(&self, filter: &NoteFilter) -> Result<Vec<Note>> {
        let state = self.state.borrow();
        let mut notes: Vec<Note> = state
            .notes
            .values()
            .filter(|n| matches_filter(n, filter, &state.note_tags, &state.tags))
            .cloned()
            .collect();
        notes.sort_by(|a, b| compare(filter.sort, a, b));

        let offset = filter.offset.unwrap_or(0) as usize;
        let notes = if offset >= notes.len() {
            Vec::new()
        } else {
            notes.split_off(offset)
        };
        let notes = match filter.limit {
            Some(limit) => notes.into_iter().take(limit as usize).collect(),
            None => notes,
        };
        Ok(notes)
    }

    fn count_notes(&self, filter: &NoteFilter) -> Result<u32> {
        let state = self.state.borrow();
        Ok(state
            .notes
            .values()
            .filter(|n| matches_filter(n, filter, &state.note_tags, &state.tags))
            .count() as u32)
    }

    fn trash_note(&self, id: &str) -> Result<Note> {
        self.set_lifecycle(id, true)
    }

    fn restore_note(&self, id: &str) -> Result<Note> {
        self.set_lifecycle(id, false)
    }

    fn archive_note(&self, id: &str) -> Result<Note> {
        self.set_archived(id, true)
    }

    fn unarchive_note(&self, id: &str) -> Result<Note> {
        self.set_archived(id, false)
    }

    fn delete_note(&self, id: &str) -> Result<()> {
        let mut state = self.state.borrow_mut();
        let Some(synced) = forget_note(&mut state, id) else {
            return Err(Error::NoteNotFound(id.to_string()));
        };
        drop(state);
        self.record_sync_deletions(synced.as_slice())
    }

    fn bulk_apply(&self, ids: &[NoteId], action: BulkAction) -> Result<u32> {
        if ids.is_empty() {
            return Ok(0);
        }
        let now = now_ms();
        let mut changed = 0u32;
        let mut written = Vec::new();
        let mut synced = Vec::new();

        {
            let mut state = self.state.borrow_mut();
            for id in ids {
                if action == BulkAction::Delete {
                    if let Some(sync) = forget_note(&mut state, id) {
                        synced.extend(sync);
                        changed += 1;
                    }
                    continue;
                }

                let Some(note) = state.notes.get_mut(id) else {
                    continue;
                };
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
                changed += 1;
                written.push(note.clone());
            }
        }

        #[cfg(target_arch = "wasm32")]
        for note in &written {
            persist::queue_note_write(note);
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = &written;

        self.record_sync_deletions(&synced)?;
        Ok(changed)
    }

    fn purge_trashed_before(&self, cutoff: Timestamp) -> Result<u32> {
        let mut state = self.state.borrow_mut();
        let doomed: Vec<NoteId> = state
            .notes
            .values()
            .filter(|n| purge_predicate(n, cutoff))
            .map(|n| n.id.clone())
            .collect();
        let mut synced = Vec::new();
        for id in &doomed {
            synced.extend(forget_note(&mut state, id).flatten());
        }
        drop(state);

        self.record_sync_deletions(&synced)?;
        Ok(doomed.len() as u32)
    }

    fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchHit>> {
        let tokens: Vec<String> = query
            .split_whitespace()
            .map(|t| {
                fold(
                    &t.chars()
                        .filter(|c| c.is_alphanumeric())
                        .collect::<String>(),
                )
            })
            .filter(|t| !t.is_empty())
            .collect();
        if tokens.is_empty() {
            return Ok(Vec::new());
        }

        let state = self.state.borrow();
        let mut hits: Vec<(Note, f64, String)> = Vec::new();

        for note in state.notes.values() {
            if note.trashed_at.is_some() {
                continue;
            }
            let tag_text = state
                .note_tags
                .get(&note.id)
                .map(|ids| {
                    ids.iter()
                        .filter_map(|id| state.tags.get(id))
                        .map(|t| t.name.as_str())
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();
            let checklist_text = note.checklist_text();

            let title_lc = fold(&note.title);
            let body_lc = fold(&note.body_md);
            let checklist_lc = fold(&checklist_text);
            let tags_lc = fold(&tag_text);

            // A locked note matches on its title only, and shows no snippet:
            // the card hides everything else.
            let (body_lc, checklist_lc, tags_lc) = if note.locked {
                (String::new(), String::new(), String::new())
            } else {
                (body_lc, checklist_lc, tags_lc)
            };
            let all_match = tokens.iter().all(|t| {
                title_lc.contains(t.as_str())
                    || body_lc.contains(t.as_str())
                    || checklist_lc.contains(t.as_str())
                    || tags_lc.contains(t.as_str())
            });
            if !all_match {
                continue;
            }

            let score: f64 = tokens
                .iter()
                .map(|t| {
                    3.0 * title_lc.matches(t.as_str()).count() as f64
                        + body_lc.matches(t.as_str()).count() as f64
                        + checklist_lc.matches(t.as_str()).count() as f64
                        + tags_lc.matches(t.as_str()).count() as f64
                })
                .sum();

            let snippet = if note.locked {
                String::new()
            } else {
                build_snippet(&note.body_md, &note.title, &tokens)
            };
            // Lower is better, matching `SqliteStore::search`'s bm25 convention.
            hits.push((note.clone(), -score, snippet));
        }

        hits.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        hits.truncate(limit as usize);

        Ok(hits
            .into_iter()
            .map(|(note, rank, snippet)| SearchHit {
                note,
                rank,
                snippet,
            })
            .collect())
    }

    fn upsert_tag(&self, tag: &Tag) -> Result<Tag> {
        let tag = tag.normalised();
        if tag.name.is_empty() {
            return Err(Error::Invalid("a tag needs a name".to_string()));
        }
        let mut state = self.state.borrow_mut();
        let existing: Vec<Tag> = state.tags.values().cloned().collect();
        if tag_name_taken(&existing, &tag.id, &tag.name) {
            return Err(Error::Invalid(format!(
                "a tag called {} already exists",
                tag.name
            )));
        }
        let renamed = state
            .tags
            .get(&tag.id)
            .is_some_and(|old| old.name != tag.name);
        state.tags.insert(tag.id.clone(), tag.clone());
        let carriers: Vec<NoteId> = if renamed {
            state
                .note_tags
                .iter()
                .filter(|(_, ids)| ids.contains(&tag.id))
                .map(|(note_id, _)| note_id.clone())
                .collect()
        } else {
            Vec::new()
        };
        drop(state);
        // The name is in each note's file, so a rename versions
        // every note that carries the tag.
        for note_id in &carriers {
            self.bump_for_tags(note_id);
        }
        #[cfg(target_arch = "wasm32")]
        persist::queue_tag_write(&tag);
        Ok(tag)
    }

    fn list_tags(&self) -> Result<Vec<Tag>> {
        let mut tags: Vec<Tag> = self.state.borrow().tags.values().cloned().collect();
        tags.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(tags)
    }

    fn delete_tag(&self, id: &str) -> Result<()> {
        let mut state = self.state.borrow_mut();
        if state.tags.remove(id).is_none() {
            return Err(Error::TagNotFound(id.to_string()));
        }
        // Every link row that named it is rewritten, not only the
        // copy in memory.
        let mut unlinked = Vec::new();
        for (note_id, tags) in state.note_tags.iter_mut() {
            if tags.remove(id) {
                unlinked.push((note_id.clone(), tags.iter().cloned().collect::<Vec<_>>()));
            }
        }
        drop(state);
        // The tag comes off each note's file too.
        for (note_id, _) in &unlinked {
            self.bump_for_tags(note_id);
        }

        #[cfg(target_arch = "wasm32")]
        {
            persist::queue_tag_delete(id);
            for (note_id, tags) in &unlinked {
                persist::queue_note_tags_write(note_id, tags);
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = &unlinked;
        Ok(())
    }

    fn set_note_tags(&self, note_id: &NoteId, tag_ids: &[TagId]) -> Result<()> {
        let mut state = self.state.borrow_mut();
        if !state.notes.contains_key(note_id) {
            return Err(Error::NoteNotFound(note_id.clone()));
        }
        // As SQLite's foreign key: a tag deleted meanwhile is named.
        if let Some(gone) = tag_ids.iter().find(|id| !state.tags.contains_key(*id)) {
            return Err(Error::TagNotFound(gone.clone()));
        }
        let wanted: HashSet<TagId> = tag_ids.iter().cloned().collect();
        let changed = state.note_tags.get(note_id).cloned().unwrap_or_default() != wanted;
        state.note_tags.insert(note_id.clone(), wanted);
        drop(state);
        // A tag change is a synced setting, not an edit:
        // versioned so folder sync carries it, never dated.
        if changed {
            self.bump_for_tags(note_id);
        }

        #[cfg(target_arch = "wasm32")]
        persist::queue_note_tags_write(note_id, tag_ids);
        Ok(())
    }

    fn tags_for_note(&self, note_id: &NoteId) -> Result<Vec<Tag>> {
        let state = self.state.borrow();
        let Some(ids) = state.note_tags.get(note_id) else {
            return Ok(Vec::new());
        };
        let mut tags: Vec<Tag> = ids
            .iter()
            .filter_map(|id| state.tags.get(id))
            .cloned()
            .collect();
        tags.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(tags)
    }

    fn list_note_tags(&self) -> Result<Vec<crate::model::NoteTag>> {
        let state = self.state.borrow();
        let mut links: Vec<crate::model::NoteTag> = state
            .note_tags
            .iter()
            .flat_map(|(note_id, tag_ids)| {
                tag_ids.iter().map(|tag_id| crate::model::NoteTag {
                    note_id: note_id.clone(),
                    tag_id: tag_id.clone(),
                })
            })
            .collect();
        links.sort_by(|a, b| (&a.note_id, &a.tag_id).cmp(&(&b.note_id, &b.tag_id)));
        Ok(links)
    }

    fn create_reminder(&self, note_id: &NoteId, draft: ReminderDraft) -> Result<Reminder> {
        // As SQLite's foreign key: a note deleted meanwhile is named.
        if !self.state.borrow().notes.contains_key(note_id) {
            return Err(Error::NoteNotFound(note_id.clone()));
        }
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
        self.write_reminder(&reminder);
        Ok(reminder)
    }

    fn get_reminder(&self, id: &str) -> Result<Option<Reminder>> {
        Ok(self.state.borrow().reminders.get(id).cloned())
    }

    fn list_reminders_for_note(&self, note_id: &NoteId) -> Result<Vec<Reminder>> {
        let mut out: Vec<Reminder> = self
            .state
            .borrow()
            .reminders
            .values()
            .filter(|r| &r.note_id == note_id)
            .cloned()
            .collect();
        out.sort_by_key(|r| r.effective_due_at());
        Ok(out)
    }

    fn list_upcoming_reminders(&self, limit: u32) -> Result<Vec<Reminder>> {
        let mut out: Vec<Reminder> = self
            .state
            .borrow()
            .reminders
            .values()
            .filter(|r| r.state != ReminderState::Completed || r.missed_at.is_some())
            .cloned()
            .collect();
        out.sort_by_key(|r| r.effective_due_at());
        out.truncate(limit as usize);
        Ok(out)
    }

    fn list_due_reminders(&self, now: Timestamp) -> Result<Vec<Reminder>> {
        let mut out: Vec<Reminder> = self
            .state
            .borrow()
            .reminders
            .values()
            .filter(|r| r.is_due(now))
            .cloned()
            .collect();
        out.sort_by_key(|r| r.effective_due_at());
        Ok(out)
    }

    fn next_reminder_due_at(&self) -> Result<Option<Timestamp>> {
        Ok(self
            .state
            .borrow()
            .reminders
            .values()
            .filter_map(reminder_flow::wake_at)
            .min())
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

        let mut state = self.state.borrow_mut();
        let existing = state
            .reminders
            .get(id)
            .cloned()
            .ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;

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
        state
            .reminders
            .insert(reminder.id.clone(), reminder.clone());
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_reminder_write(&reminder);
        Ok(reminder)
    }

    fn snooze_reminder(&self, id: &str, until: Timestamp) -> Result<Reminder> {
        let mut state = self.state.borrow_mut();
        let reminder = state
            .reminders
            .get_mut(id)
            .ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;
        reminder_flow::snooze_until(reminder, until);
        let out = reminder.clone();
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_reminder_write(&out);
        Ok(out)
    }

    fn complete_reminder(&self, id: &str) -> Result<Reminder> {
        let mut state = self.state.borrow_mut();
        let reminder = state
            .reminders
            .get_mut(id)
            .ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;
        reminder.state = ReminderState::Completed;
        reminder.snooze_until = None;
        reminder.ringing_since = None;
        reminder.missed_at = None;
        let out = reminder.clone();
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_reminder_write(&out);
        Ok(out)
    }

    fn delete_reminder(&self, id: &str) -> Result<()> {
        if self.state.borrow_mut().reminders.remove(id).is_none() {
            return Err(Error::ReminderNotFound(id.to_string()));
        }
        #[cfg(target_arch = "wasm32")]
        persist::queue_reminder_delete(id);
        Ok(())
    }

    fn fire_reminder(&self, id: &str, now: Timestamp) -> Result<Option<Reminder>> {
        let mut state = self.state.borrow_mut();
        let Some(reminder) = state.reminders.get_mut(id) else {
            return Ok(None);
        };

        reminder_flow::advance(reminder, now)?;
        reminder.missed_at = None;
        let out = reminder.clone();
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_reminder_write(&out);
        Ok(Some(out))
    }

    fn save_reminder(&self, reminder: &Reminder) -> Result<()> {
        self.write_reminder(reminder);
        Ok(())
    }

    fn mark_note_opened(&self, id: &str, at: Timestamp) -> Result<()> {
        let mut state = self.state.borrow_mut();
        let note = state
            .notes
            .get_mut(id)
            .ok_or_else(|| Error::NoteNotFound(id.to_string()))?;
        note.opened_at = Some(at);
        let _out = note.clone();
        drop(state);
        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(&_out);
        Ok(())
    }

    fn list_writing_days(&self, since_day: &str) -> Result<Vec<WritingDay>> {
        let mut out: Vec<WritingDay> = self
            .state
            .borrow()
            .writing_days
            .iter()
            .filter(|(day, _)| day.as_str() >= since_day)
            .map(|(day, edits)| WritingDay {
                day: day.clone(),
                edits: *edits,
            })
            .collect();
        out.sort_by(|a, b| a.day.cmp(&b.day));
        Ok(out)
    }

    fn board_layout(&self, place: &str) -> Result<Vec<BoardPosition>> {
        Ok(self
            .state
            .borrow()
            .board_layout
            .values()
            .filter(|position| position.place == place)
            .cloned()
            .collect())
    }

    fn board_places(&self) -> Result<Vec<(String, usize)>> {
        let mut places: std::collections::BTreeMap<String, usize> = Default::default();
        for position in self.state.borrow().board_layout.values() {
            *places.entry(position.place.clone()).or_default() += 1;
        }
        Ok(places.into_iter().collect())
    }

    fn set_board_position(&self, position: &BoardPosition) -> Result<()> {
        if !is_board_place(&position.place) {
            return Err(Error::Invalid(format!(
                "not a board place: {}",
                position.place
            )));
        }
        let mut state = self.state.borrow_mut();
        if !state.notes.contains_key(&position.note_id) {
            return Err(Error::NoteNotFound(position.note_id.clone()));
        }
        state.board_layout.insert(
            (position.place.clone(), position.note_id.clone()),
            position.clone(),
        );
        Ok(())
    }

    fn clear_board_position(&self, place: &str, note_id: &str) -> Result<()> {
        self.state
            .borrow_mut()
            .board_layout
            .remove(&(place.to_string(), note_id.to_string()));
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
        // Checked in full before anything is written: all or nothing.
        let mut state = self.state.borrow_mut();
        for position in positions {
            if position.place != place {
                return Err(Error::Invalid(format!(
                    "a spot for {} on {} in a layout for {place}",
                    position.note_id, position.place
                )));
            }
            if !state.notes.contains_key(&position.note_id) {
                return Err(Error::NoteNotFound(position.note_id.clone()));
            }
        }
        for position in positions {
            state.board_layout.insert(
                (place.to_string(), position.note_id.clone()),
                position.clone(),
            );
        }
        for note_id in cleared {
            state
                .board_layout
                .remove(&(place.to_string(), note_id.clone()));
        }
        Ok(())
    }

    fn get_setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self.state.borrow().settings.get(key).cloned())
    }

    fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.state
            .borrow_mut()
            .settings
            .insert(key.to_string(), value.to_string());
        #[cfg(target_arch = "wasm32")]
        persist::queue_setting_write(key, value);
        Ok(())
    }

    fn get_sync_state(&self, note_id: &NoteId) -> Result<Option<SyncState>> {
        Ok(self.state.borrow().sync_state.get(note_id).cloned())
    }

    fn set_sync_state(&self, state: &SyncState) -> Result<()> {
        self.state
            .borrow_mut()
            .sync_state
            .insert(state.note_id.clone(), state.clone());
        #[cfg(target_arch = "wasm32")]
        persist::queue_sync_state_write(state);
        Ok(())
    }

    fn delete_sync_state(&self, note_id: &NoteId) -> Result<()> {
        self.state.borrow_mut().sync_state.remove(note_id);
        #[cfg(target_arch = "wasm32")]
        persist::queue_sync_state_delete(note_id);
        Ok(())
    }

    fn list_syncable_notes(&self) -> Result<Vec<Note>> {
        Ok(self
            .state
            .borrow()
            .notes
            .values()
            .filter(|n| n.trashed_at.is_none())
            .cloned()
            .collect())
    }

    fn apply_synced_note(&self, note: Note) -> Result<Note> {
        self.state
            .borrow_mut()
            .notes
            .insert(note.id.clone(), note.clone());
        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(&note);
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
        let mut state = self.state.borrow_mut();
        state.settings.remove(store::settings::PIN_HASH);
        // With the PIN gone, a note left locked could
        // never be opened again; the current PIN has proven ownership.
        // Device-local: not dated, not versioned.
        let unlocked: Vec<Note> = state
            .notes
            .values_mut()
            .filter(|note| note.locked)
            .map(|note| {
                note.locked = false;
                note.clone()
            })
            .collect();
        drop(state);
        #[cfg(target_arch = "wasm32")]
        {
            persist::queue_setting_delete(store::settings::PIN_HASH);
            for note in &unlocked {
                persist::queue_note_write(note);
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = &unlocked;
        Ok(())
    }
}

impl IndexedDbStore {
    /// Versions a note whose tags changed, without dating it.
    fn bump_for_tags(&self, note_id: &str) {
        let mut state = self.state.borrow_mut();
        let Some(note) = state.notes.get_mut(note_id) else {
            return;
        };
        note.version_vector.bump(&self.device_id);
        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(note);
    }

    fn set_lifecycle(&self, id: &str, trashed: bool) -> Result<Note> {
        let mut state = self.state.borrow_mut();
        let note = state
            .notes
            .get_mut(id)
            .ok_or_else(|| Error::NoteNotFound(id.to_string()))?;
        note.trashed_at = if trashed { Some(now_ms()) } else { None };
        note.updated_at = now_ms();
        note.version_vector.bump(&self.device_id);
        let out = note.clone();
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(&out);
        Ok(out)
    }

    fn set_archived(&self, id: &str, archived: bool) -> Result<Note> {
        let mut state = self.state.borrow_mut();
        let note = state
            .notes
            .get_mut(id)
            .ok_or_else(|| Error::NoteNotFound(id.to_string()))?;
        note.archived_at = if archived { Some(now_ms()) } else { None };
        note.updated_at = now_ms();
        note.version_vector.bump(&self.device_id);
        let out = note.clone();
        drop(state);

        #[cfg(target_arch = "wasm32")]
        persist::queue_note_write(&out);
        Ok(out)
    }
}

/// Also used by `NoteStore::purge_expired_trash`'s default body via
/// `TRASH_RETENTION_MS` — kept as a re-export point so the constant only
/// has one name in this module.
#[allow(dead_code)]
const _: i64 = TRASH_RETENTION_MS;

/// Builds an HTML-safe excerpt around the first token match in `body`
/// (falling back to `title`), matching `SqliteStore::search`'s snippet
/// contract: escaped text with only `<mark>`/`</mark>` live.
fn build_snippet(body: &str, title: &str, tokens: &[String]) -> String {
    let haystack = if !body.trim().is_empty() { body } else { title };

    // Offsets are found in `haystack` itself, never in a lower-cased copy:
    // lower-casing can change a character's length ("İ" grows, the Kelvin
    // sign shrinks), so a copy's offsets are not the text's.
    let first_match = haystack
        .char_indices()
        .map(|(i, _)| i)
        .find(|&i| tokens.iter().any(|t| match_at(haystack, i, t).is_some()));

    const WINDOW: usize = 60;
    let (start, text) = match first_match {
        Some(idx) => {
            let start = idx.saturating_sub(WINDOW);
            let start = floor_char_boundary(haystack, start);
            let end = floor_char_boundary(haystack, (idx + WINDOW).min(haystack.len()));
            (start, &haystack[start..end])
        }
        None => (
            0,
            &haystack[..floor_char_boundary(haystack, haystack.len().min(WINDOW * 2))],
        ),
    };

    let mut out = String::with_capacity(text.len() + 16);
    if start > 0 {
        out.push('\u{2026}');
    }

    let mut i = 0;
    while i < text.len() {
        let matched_end = tokens.iter().filter_map(|t| match_at(text, i, t)).max();

        if let Some(end) = matched_end {
            out.push_str("<mark>");
            escape_into(&text[i..end], &mut out);
            out.push_str("</mark>");
            i = end;
        } else {
            let next = ceil_char_boundary(text, i + 1);
            escape_into(&text[i..next], &mut out);
            i = next;
        }
    }
    if text.len() + start < haystack.len() {
        out.push('\u{2026}');
    }
    out
}

/// Search's comparison form: lower case, then accents dropped
/// (NFD, combining marks removed), as FTS5's `unicode61` tokenizer folds on
/// the desktop: "Café" and "cafe" meet, "İstanbul" and "istanbul" too. Done a
/// character at a time, so `match_at` folds the text exactly as this does.
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        fold_char_into(c, &mut out);
    }
    out
}

fn fold_char_into(c: char, out: &mut String) {
    use unicode_normalization::char::{decompose_canonical, is_combining_mark};
    for lower in c.to_lowercase() {
        decompose_canonical(lower, |part| {
            if !is_combining_mark(part) {
                out.push(part);
            }
        });
    }
}

/// Where a folded `token` that starts at char boundary `at` in `text` ends,
/// comparing `text` folded a character at a time (`fold`). A match never
/// starts on a lone combining mark, and takes the marks that follow its last
/// letter with it. The end is always a char boundary of `text`.
fn match_at(text: &str, at: usize, token: &str) -> Option<usize> {
    let mut lowered = String::with_capacity(token.len() + 4);
    for (offset, c) in text[at..].char_indices() {
        let before = lowered.len();
        fold_char_into(c, &mut lowered);
        if offset == 0 && lowered.len() == before {
            return None;
        }
        if lowered.len() >= token.len() {
            if !lowered.starts_with(token) {
                return None;
            }
            let mut end = at + offset + c.len_utf8();
            for next in text[end..].chars() {
                let mut folded = String::new();
                fold_char_into(next, &mut folded);
                if !folded.is_empty() {
                    break;
                }
                end += next.len_utf8();
            }
            return Some(end);
        }
        if !token.starts_with(lowered.as_str()) {
            return None;
        }
    }
    None
}

fn floor_char_boundary(s: &str, mut idx: usize) -> usize {
    if idx >= s.len() {
        return s.len();
    }
    while idx > 0 && !s.is_char_boundary(idx) {
        idx -= 1;
    }
    idx
}

fn ceil_char_boundary(s: &str, mut idx: usize) -> usize {
    if idx >= s.len() {
        return s.len();
    }
    while idx < s.len() && !s.is_char_boundary(idx) {
        idx += 1;
    }
    idx
}

fn escape_into(raw: &str, out: &mut String) {
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            other => out.push(other),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> IndexedDbStore {
        IndexedDbStore::empty()
    }

    #[test]
    fn board_layouts_are_kept_per_place_and_go_with_a_deleted_note() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("Groceries", "")).unwrap();
        let spot = |place: &str, x: i32| BoardPosition {
            place: place.to_string(),
            note_id: note.id.clone(),
            x,
            y: 120,
            w: None,
            h: None,
            screen: None,
        };
        s.set_board_position(&spot("desktop", 40)).unwrap();
        s.set_board_position(&spot("app:code.exe", 600)).unwrap();
        s.set_board_position(&spot("desktop", 90)).unwrap();
        assert_eq!(
            s.board_layout("desktop").unwrap(),
            vec![spot("desktop", 90)]
        );
        assert_eq!(
            s.board_layout("app:code.exe").unwrap(),
            vec![spot("app:code.exe", 600)]
        );
        assert!(s.set_board_position(&spot("elsewhere", 0)).is_err());

        s.delete_note(&note.id).unwrap();
        assert!(s.board_layout("desktop").unwrap().is_empty());
        assert!(s.set_board_position(&spot("desktop", 0)).is_err());
    }

    #[test]
    fn a_layout_is_written_and_cleared_all_or_nothing() {
        let s = store();
        let a = s.create_note(NoteDraft::simple("A", "")).unwrap().id;
        let b = s.create_note(NoteDraft::simple("B", "")).unwrap().id;
        let spot = |id: &str, x: i32| BoardPosition {
            place: "desktop".to_string(),
            note_id: id.to_string(),
            x,
            y: 0,
            w: None,
            h: None,
            screen: None,
        };
        s.set_board_position(&spot(&b, 9)).unwrap();
        s.set_board_layout("desktop", &[spot(&a, 68)], std::slice::from_ref(&b))
            .unwrap();
        assert_eq!(s.board_layout("desktop").unwrap(), vec![spot(&a, 68)]);

        assert!(s
            .set_board_layout(
                "desktop",
                &[spot(&b, 1), spot("ghost", 2)],
                std::slice::from_ref(&a)
            )
            .is_err());
        assert_eq!(s.board_layout("desktop").unwrap(), vec![spot(&a, 68)]);

        s.clear_board_position("desktop", &a).unwrap();
        s.clear_board_position("desktop", &a).unwrap();
        assert!(s.board_layout("desktop").unwrap().is_empty());
    }

    #[test]
    fn create_then_get_round_trips() {
        let s = store();
        let note = s
            .create_note(NoteDraft::simple("Groceries", "buy milk and eggs"))
            .unwrap();
        let back = s.get_note(&note.id).unwrap().unwrap();
        assert_eq!(back.title, "Groceries");
        assert_eq!(back.device_id, s.device_id());
    }

    #[test]
    fn list_notes_excludes_trashed_by_default() {
        let s = store();
        let a = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let _b = s.create_note(NoteDraft::simple("b", "")).unwrap();
        s.trash_note(&a.id).unwrap();

        let active = s.list_notes(&NoteFilter::default()).unwrap();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].title, "b");

        let all = s
            .list_notes(&NoteFilter {
                state: NoteState::All,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(all.len(), 2);
    }

    #[test]
    fn pinned_then_updated_sorts_pins_first() {
        let s = store();
        let a = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let _b = s.create_note(NoteDraft::simple("b", "")).unwrap();
        s.update_note(NotePatch {
            pinned: Some(true),
            ..NotePatch::for_note(a.id.clone())
        })
        .unwrap();

        let notes = s.list_notes(&NoteFilter::default()).unwrap();
        assert_eq!(notes[0].id, a.id);
    }

    #[test]
    fn manual_sort_follows_sort_index_with_pinned_notes_first() {
        let s = store();
        let a = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let b = s.create_note(NoteDraft::simple("b", "")).unwrap();
        let c = s.create_note(NoteDraft::simple("c", "")).unwrap();

        let manual = |s: &IndexedDbStore| {
            s.list_notes(&NoteFilter {
                sort: NoteSort::Manual,
                ..Default::default()
            })
            .unwrap()
            .into_iter()
            .map(|n| n.id)
            .collect::<Vec<_>>()
        };

        assert_eq!(manual(&s), vec![a.id.clone(), b.id.clone(), c.id.clone()]);

        // Drag "c" to the front.
        s.update_note(NotePatch {
            sort_index: Some(-1.0),
            ..NotePatch::for_note(c.id.clone())
        })
        .unwrap();
        assert_eq!(manual(&s), vec![c.id.clone(), a.id.clone(), b.id.clone()]);

        // Pinning "b" puts it ahead of manual order regardless.
        s.update_note(NotePatch {
            pinned: Some(true),
            ..NotePatch::for_note(b.id.clone())
        })
        .unwrap();
        assert_eq!(manual(&s), vec![b.id, c.id, a.id]);
    }

    #[test]
    fn search_matches_title_and_body_case_insensitively() {
        let s = store();
        s.create_note(NoteDraft::simple("Groceries", "buy Milk and eggs"))
            .unwrap();
        s.create_note(NoteDraft::simple("Taxes", "file by April"))
            .unwrap();

        let hits = s.search("milk", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].note.title, "Groceries");
        assert!(hits[0].snippet.contains("<mark>Milk</mark>"));
    }

    #[test]
    fn search_survives_text_whose_lower_case_is_a_different_length() {
        // "İ" lowers to two characters (3 bytes from 2) and the Kelvin
        // sign "K" to one ASCII byte (from 3), so the lower-cased excerpt's
        // byte offsets are not the excerpt's. Reading one through the other
        // panicked, and a panic in the web build's store breaks every later
        // call until the tab reloads.
        let s = store();
        s.create_note(NoteDraft::simple(
            "Trip",
            "İstanbul trip, then the \u{212A}elvin museum İİİ and back",
        ))
        .unwrap();
        s.create_note(NoteDraft::simple("ẞig", "ẞtraße trip"))
            .unwrap();

        for query in ["trip", "museum", "stanbul", "back", "elvin", "traße", "ßtr"] {
            let hits = s.search(query, 10).unwrap();
            assert!(!hits.is_empty(), "{query} finds its note");
            for hit in &hits {
                assert!(hit.snippet.contains("<mark>"), "{query}: {}", hit.snippet);
            }
        }
        let hits = s.search("museum", 10).unwrap();
        assert!(
            hits[0].snippet.contains("<mark>museum</mark>"),
            "{}",
            hits[0].snippet
        );
    }

    #[test]
    fn search_requires_every_token_to_match() {
        let s = store();
        s.create_note(NoteDraft::simple("Groceries", "buy milk and eggs"))
            .unwrap();

        assert_eq!(s.search("milk bananas", 10).unwrap().len(), 0);
        assert_eq!(s.search("milk eggs", 10).unwrap().len(), 1);
    }

    #[test]
    fn trashed_notes_are_not_searchable() {
        let s = store();
        let note = s
            .create_note(NoteDraft::simple("Groceries", "buy milk"))
            .unwrap();
        s.trash_note(&note.id).unwrap();

        assert_eq!(s.search("milk", 10).unwrap().len(), 0);
    }

    #[test]
    fn set_note_tags_then_tags_for_note_round_trips() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let tag = Tag {
            id: "t1".into(),
            name: "Work".into(),
            color: "#fff".into(),
            kind: TagKind::Manual,
            ..Default::default()
        };
        s.upsert_tag(&tag).unwrap();
        s.set_note_tags(&note.id, &["t1".to_string()]).unwrap();

        let tags = s.tags_for_note(&note.id).unwrap();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].name, "Work");
    }

    #[test]
    fn pin_round_trips_and_rejects_wrong_pin() {
        let s = store();
        assert!(!s.has_pin().unwrap());
        s.set_pin("1234").unwrap();
        assert!(s.has_pin().unwrap());
        assert!(s.check_pin("1234").unwrap());
        assert!(!s.check_pin("0000").unwrap());
        assert!(s.clear_pin("1234").is_ok());
        assert!(!s.has_pin().unwrap());
    }

    #[test]
    fn bulk_apply_skips_notes_already_in_the_target_state() {
        let s = store();
        let a = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let b = s.create_note(NoteDraft::simple("b", "")).unwrap();
        s.trash_note(&a.id).unwrap();

        let changed = s
            .bulk_apply(&[a.id.clone(), b.id.clone()], BulkAction::Trash)
            .unwrap();
        assert_eq!(
            changed, 1,
            "a was already trashed and should not count again"
        );
    }

    #[test]
    fn reminder_recurrence_reuses_the_shared_rrule_engine() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let reminder = s
            .create_reminder(
                &note.id,
                ReminderDraft {
                    kind: ReminderKind::Calendar,
                    fire_at: 0,
                    rrule: Some("FREQ=DAILY".to_string()),
                    alert: None,
                },
            )
            .unwrap();

        let fired = s.fire_reminder(&reminder.id, 0).unwrap().unwrap();
        assert_eq!(
            fired.state,
            ReminderState::Pending,
            "a daily rule reschedules rather than completing"
        );
        assert!(fired.fire_at > 0);
    }

    /// The web store runs the same ring / cap / miss machine as SQLite.
    #[test]
    fn an_alarm_rings_then_goes_missed_past_the_cap() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let reminder = s
            .create_reminder(
                &note.id,
                ReminderDraft {
                    kind: ReminderKind::Clock,
                    fire_at: 1_000,
                    rrule: None,
                    alert: None,
                },
            )
            .unwrap();
        assert_eq!(reminder.alert, ReminderAlert::Alarm, "new reminders ring");

        let tick = s.tick_reminders(1_000).unwrap();
        assert_eq!(tick.started_ringing.len(), 1);
        assert_eq!(
            s.next_reminder_due_at().unwrap(),
            Some(1_000 + crate::model::RING_CAP_MS)
        );

        let tick = s.tick_reminders(1_000 + crate::model::RING_CAP_MS).unwrap();
        assert_eq!(tick.became_missed.len(), 1);
        let listed = s.list_upcoming_reminders(10).unwrap();
        assert_eq!(listed.len(), 1, "a missed reminder stays listed");
        assert_eq!(listed[0].missed_at, Some(1_000));
    }

    #[test]
    fn content_edits_log_a_writing_day_and_drags_do_not() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let today = local_day(now_ms());
        let edits = || s.list_writing_days(&today).unwrap()[0].edits;
        assert_eq!(edits(), 1);

        s.update_note(NotePatch::move_on_overlay(&note.id, 10, 10))
            .unwrap();
        assert_eq!(edits(), 1, "moving a note is not writing");

        s.update_note(NotePatch {
            body_md: Some("words".into()),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
        assert_eq!(edits(), 2);
    }

    #[test]
    fn v10_a_row_written_before_attachments_reads_unattached() {
        // An IndexedDB row is the serialized `Note`; one stored before V10
        // simply lacks the three properties.
        let s = store();
        let note = s.create_note(NoteDraft::simple("old", "")).unwrap();
        let mut row = serde_json::to_value(&note).unwrap();
        let object = row.as_object_mut().unwrap();
        for key in ["attached_platform", "attached_target", "attached_label"] {
            assert!(object.remove(key).is_some(), "{key} is part of a note row");
        }
        let read: Note = serde_json::from_value(row).unwrap();
        assert_eq!(read.attachment(), None);
        assert_eq!(read.attached_target, None);
    }

    #[test]
    fn an_attached_note_matches_the_overlay_filter_for_its_app_only() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("attached", "")).unwrap();
        s.update_note(NotePatch {
            attach: Some(Some(crate::model::Attachment {
                platform: "windows".into(),
                target: "pinlo-desktop.exe".into(),
                label: "Pinlo".into(),
            })),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();
        let filter = |app: Option<&str>| NoteFilter {
            app_target: app.map(str::to_string),
            on_desktop_or_bound: true,
            ..Default::default()
        };
        assert_eq!(
            s.list_notes(&filter(Some("pinlo-desktop.exe")))
                .unwrap()
                .len(),
            1
        );
        assert!(s.list_notes(&filter(Some("code.exe"))).unwrap().is_empty());
        assert!(s.list_notes(&filter(None)).unwrap().is_empty());

        s.update_note(NotePatch {
            attach: Some(None),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();
        assert!(s
            .list_notes(&filter(Some("pinlo-desktop.exe")))
            .unwrap()
            .is_empty());
    }

    fn app_tag(id: &str, name: &str, target: &str) -> Tag {
        let mut tag = Tag {
            id: id.into(),
            name: name.into(),
            color: "#C9A27A".into(),
            ..Default::default()
        };
        tag.set_attachment(Some(crate::model::Attachment {
            platform: "windows".into(),
            target: target.into(),
            label: crate::model::app_label(target),
        }));
        tag
    }

    /// A note floats for every app it carries an attachment
    /// tag for, and a normal tag floats it nowhere.
    #[test]
    fn attachment_tags_match_the_overlay_filter_for_their_app() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("both", "")).unwrap();
        s.upsert_tag(&app_tag("g", "pinlo", "pinlo-desktop.exe"))
            .unwrap();
        s.upsert_tag(&app_tag("c", "code", "code.exe")).unwrap();
        s.upsert_tag(&Tag {
            id: "n".into(),
            name: "plain".into(),
            color: "#fff".into(),
            ..Default::default()
        })
        .unwrap();
        s.set_note_tags(&note.id, &["g".into(), "c".into(), "n".into()])
            .unwrap();
        let count = |app: &str| {
            s.list_notes(&NoteFilter {
                app_target: Some(app.into()),
                on_desktop_or_bound: true,
                ..Default::default()
            })
            .unwrap()
            .len()
        };
        assert_eq!(count("pinlo-desktop.exe"), 1);
        assert_eq!(count("code.exe"), 1);
        assert_eq!(count("chrome.exe"), 0);
        s.delete_tag("c").unwrap();
        assert_eq!(count("code.exe"), 0);
    }

    #[test]
    fn a_tag_name_clash_is_refused_and_the_kind_follows_the_attachment() {
        let s = store();
        let saved = s.upsert_tag(&app_tag("a", "work", "code.exe")).unwrap();
        assert_eq!(saved.kind, crate::model::TagKind::App);
        assert!(s.upsert_tag(&app_tag("b", "WORK", "code.exe")).is_err());
        let mut normal = saved.clone();
        normal.set_attachment(None);
        assert_eq!(
            s.upsert_tag(&normal).unwrap().kind,
            crate::model::TagKind::Manual
        );
    }

    /// SQLite's V11 for this store: the legacy bindings split onto the tags,
    /// the notes linked to every new tag; a second pass does nothing.
    #[test]
    fn legacy_bindings_split_onto_their_tags() {
        let s = store();
        let n1 = s.create_note(NoteDraft::simple("one", "")).unwrap();
        s.upsert_tag(&Tag {
            id: "w".into(),
            name: "work".into(),
            color: "#C9A27A".into(),
            ..Default::default()
        })
        .unwrap();
        s.set_note_tags(&n1.id, &["w".into()]).unwrap();
        let legacy = |target: &str| crate::model::LegacyBinding {
            tag_id: "w".into(),
            platform: "windows".into(),
            target: target.into(),
        };
        let (written, touched) = s.split_legacy_bindings(&[
            legacy("code.exe"),
            legacy("pinlo-desktop.exe"),
            legacy("WhatsApp.exe"),
        ]);
        assert_eq!(written.len(), 3);
        assert_eq!(touched, vec![n1.id.clone()]);
        let names: Vec<String> = s.list_tags().unwrap().into_iter().map(|t| t.name).collect();
        assert_eq!(names, vec!["work", "work · Pinlo", "work · WhatsApp"]);
        assert_eq!(s.tags_for_note(&n1.id).unwrap().len(), 3);
        assert_eq!(s.note_tag_ids(&n1.id).len(), 3);
        assert_eq!(s.split_legacy_bindings(&[]), (Vec::new(), Vec::new()));
    }

    #[test]
    fn empty_trash_and_list_note_tags() {
        let s = store();
        let keep = s.create_note(NoteDraft::simple("keep", "")).unwrap();
        let gone = s.create_note(NoteDraft::simple("gone", "")).unwrap();
        s.trash_note(&gone.id).unwrap();
        assert_eq!(s.empty_trash().unwrap(), 1);
        assert!(s.get_note(&gone.id).unwrap().is_none());
        assert!(s.get_note(&keep.id).unwrap().is_some());

        s.upsert_tag(&Tag {
            id: "t1".into(),
            name: "work".into(),
            color: "#fff".into(),
            kind: crate::model::TagKind::Manual,
            ..Default::default()
        })
        .unwrap();
        s.set_note_tags(&keep.id, &["t1".into()]).unwrap();
        let links = s.list_note_tags().unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(
            (links[0].note_id.as_str(), links[0].tag_id.as_str()),
            (keep.id.as_str(), "t1")
        );
    }

    #[test]
    fn opening_a_note_is_not_an_edit() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("a", "")).unwrap();
        s.mark_note_opened(&note.id, 42).unwrap();
        let after = s.get_note(&note.id).unwrap().unwrap();
        assert_eq!(after.opened_at, Some(42));
        assert_eq!(after.updated_at, note.updated_at);
        assert_eq!(after.version_vector, note.version_vector);
    }

    #[test]
    fn a_content_edit_counts_as_opened_and_a_drag_does_not() {
        let s = store();
        let note = s.create_note(NoteDraft::simple("a", "")).unwrap();
        let dragged = s
            .update_note(NotePatch {
                overlay_x: Some(10),
                pinned: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        assert_eq!(dragged.opened_at, None);
        let edited = s
            .update_note(NotePatch {
                body_md: Some("words".into()),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        assert_eq!(edited.opened_at, Some(edited.updated_at));
    }

    #[test]
    fn taking_a_note_off_the_desktop_is_remembered_until_it_goes_back() {
        let s = store();
        let note = s
            .create_note(NoteDraft {
                on_desktop: true,
                ..NoteDraft::simple("a", "")
            })
            .unwrap();
        let toggle = |on: bool| {
            s.update_note(NotePatch {
                on_desktop: Some(on),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap()
        };
        let off = toggle(false);
        let listed = s.recently_left_desktop().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].note_id, note.id);
        assert_eq!(listed[0].at, off.updated_at);

        toggle(true);
        assert!(s.recently_left_desktop().unwrap().is_empty());
    }

    #[test]
    fn the_writing_log_backfills_once_from_note_dates() {
        let mut old = IndexedDbStore::empty()
            .create_note(NoteDraft::simple("old", ""))
            .unwrap();
        old.created_at = 20_000 * 86_400_000 + 43_200_000;
        old.updated_at = old.created_at;
        let s = IndexedDbStore::hydrate(
            vec![old.clone()],
            vec![],
            HashMap::new(),
            vec![],
            HashMap::new(),
            vec![],
            vec![],
        );
        let rows = s.backfill_writing_log_once();
        assert_eq!(
            rows,
            vec![WritingDay {
                day: local_day(old.created_at),
                edits: 1
            }]
        );
        assert!(s.backfill_writing_log_once().is_empty(), "runs once");
    }

    /// A note deleted before the fix left its reminders and tag
    /// links in IndexedDB. They are not loaded, so they never ring.
    #[test]
    fn reminders_and_tag_links_of_a_deleted_note_are_not_loaded() {
        let source = IndexedDbStore::empty();
        let kept = source.create_note(NoteDraft::simple("kept", "")).unwrap();
        let gone = source.create_note(NoteDraft::simple("gone", "")).unwrap();
        let draft = || ReminderDraft {
            kind: ReminderKind::Clock,
            fire_at: 1_000,
            rrule: None,
            alert: None,
        };
        let kept_reminder = source.create_reminder(&kept.id, draft()).unwrap();
        let orphan = source.create_reminder(&gone.id, draft()).unwrap();
        let links = HashMap::from([
            (kept.id.clone(), HashSet::from(["t1".to_string()])),
            (gone.id.clone(), HashSet::from(["t1".to_string()])),
        ]);

        let s = IndexedDbStore::hydrate(
            vec![kept.clone()],
            vec![Tag {
                id: "t1".into(),
                name: "t1".into(),
                color: "#C9A27A".into(),
                ..Default::default()
            }],
            links,
            vec![kept_reminder.clone(), orphan],
            HashMap::new(),
            vec![],
            vec![],
        );
        assert_eq!(s.list_upcoming_reminders(10).unwrap(), vec![kept_reminder]);
        let linked: Vec<String> = s
            .list_note_tags()
            .unwrap()
            .into_iter()
            .map(|l| l.note_id)
            .collect();
        assert_eq!(linked, vec![kept.id]);
    }

    /// `delete_tag` unlinked the tag in memory but left its id in
    /// the stored link rows, so after a reload `list_note_tags` named a tag
    /// that no longer exists. Such links are not loaded.
    #[test]
    fn links_to_a_deleted_tag_are_not_loaded() {
        let note = IndexedDbStore::empty()
            .create_note(NoteDraft::simple("n", ""))
            .unwrap();
        let tag = Tag {
            id: "t1".into(),
            name: "kept".into(),
            color: "#C9A27A".into(),
            ..Default::default()
        };
        let links = HashMap::from([(
            note.id.clone(),
            HashSet::from(["t1".to_string(), "gone".to_string()]),
        )]);
        let s = IndexedDbStore::hydrate(
            vec![note],
            vec![tag],
            links,
            vec![],
            HashMap::new(),
            vec![],
            vec![],
        );
        let tags: Vec<String> = s
            .list_note_tags()
            .unwrap()
            .into_iter()
            .map(|l| l.tag_id)
            .collect();
        assert_eq!(tags, vec!["t1".to_string()]);
    }

    use crate::model::TagKind;
}
