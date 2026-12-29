//! The only part of the IndexedDB store that touches `web-sys`: hydrating
//! [`IndexedDbStore`] from IndexedDB once at boot, and writing each mutation
//! back in the background afterwards. See the module doc comment on
//! `indexeddb::mod` for why this is split from `memory.rs` the way it is.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use wasm_bindgen::JsValue;
use web_sys::IdbDatabase;

use crate::error::{Error, Result};
use crate::indexeddb::idb::{
    self, APP_BINDINGS, NOTES, NOTE_TAGS, REMINDERS, SETTINGS, SYNC_STATE, TAGS, WRITING_DAYS,
};
use crate::indexeddb::memory::IndexedDbStore;
use crate::model::{LegacyBinding, Note, NoteId, Reminder, SyncState, Tag, TagId, WritingDay};

thread_local! {
    /// The one open connection, stashed here so every `queue_*` write can
    /// reach it without the synchronous `NoteStore` methods having to thread
    /// a handle through `IndexedDbStore` itself (which stays plain data —
    /// see `memory.rs`).
    static DB: RefCell<Option<IdbDatabase>> = const { RefCell::new(None) };
}

/// `note_tags` rows hold every tag of one note. `app_bindings` (retired by
/// F1.6's split) had a synthetic `key` alongside the real columns;
/// boot reads it once and clears it.
#[derive(Serialize, Deserialize)]
struct NoteTagsRow {
    note_id: NoteId,
    tag_ids: Vec<TagId>,
}

#[derive(Serialize, Deserialize)]
struct AppBindingRow {
    key: String,
    tag_id: TagId,
    platform: String,
    target: String,
}

#[derive(Serialize, Deserialize)]
struct SettingRow {
    key: String,
    value: String,
}

fn decode<T: for<'de> Deserialize<'de>>(value: JsValue) -> Result<T> {
    serde_wasm_bindgen::from_value(value)
        .map_err(|e| Error::Storage(format!("decoding IndexedDB row: {e}")))
}

fn encode<T: Serialize>(value: &T) -> JsValue {
    // `json_compatible()` — see `core-wasm/src/lib.rs`'s `encode` for why
    // the plain serializer's `undefined`/`Map` output is the wrong shape
    // here too: a `None` field or a `VersionVector` written one way must
    // read back the same way after `decode`, and JSON-shaped is what every
    // other boundary in this app already agrees on.
    //
    // Rows are our own well-formed structs — a serialization failure here
    // would be a bug in this module, not bad user input, so it is logged
    // rather than threaded back through `NoteStore`'s already-synchronous
    // return value.
    value
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .unwrap_or(JsValue::NULL)
}

/// Opens IndexedDB, reads every store, and returns a fully hydrated
/// [`IndexedDbStore`]. Call once before the store is handed to the UI —
/// `core-wasm`'s `init()` is that call site.
pub async fn boot() -> Result<IndexedDbStore> {
    let db = idb::open().await?;

    // F1.2's V8, the IndexedDB way: a row written before "keep on desktop"
    // split from "pinned" has no `on_desktop` property, and serde would read
    // it as `false` — taking every pinned note off the desktop. Such rows are
    // noted here and backfilled from `pinned` below, exactly as SQLite's V8
    // does, then written back so the sweep runs once.
    let mut backfill_on_desktop: Vec<bool> = Vec::new();
    let mut notes: Vec<Note> = idb::get_all(&db, NOTES)
        .await?
        .into_iter()
        .map(|value| {
            let has =
                js_sys::Reflect::has(&value, &JsValue::from_str("on_desktop")).unwrap_or(true);
            backfill_on_desktop.push(!has);
            decode::<Note>(value)
        })
        .collect::<Result<_>>()?;
    let mut needs_write: Vec<Note> = Vec::new();
    for (note, missing) in notes.iter_mut().zip(backfill_on_desktop) {
        if missing {
            note.on_desktop = note.pinned;
            needs_write.push(note.clone());
        }
    }

    // F1.1's colour migration, which SQLite does as schema `V7`. IndexedDB
    // has no migration list to hang it off, so it runs here, at boot, over
    // the rows that were just read: remap in memory, then write the changed
    // ones back once the connection is stashed below. Idempotent — a second
    // boot finds nothing left to remap — and it deliberately does not touch
    // `updated_at` or the version vector, because this is not an edit the
    // user made and it must not win a sync race against another device.
    let mut remapped: Vec<Note> = Vec::new();
    for note in &mut notes {
        if let Some(paper) = crate::model::migrated_paper(&note.color) {
            note.color = paper.to_string();
            remapped.push(note.clone());
        }
    }
    let tags: Vec<Tag> = idb::get_all(&db, TAGS)
        .await?
        .into_iter()
        .map(decode)
        .collect::<Result<_>>()?;
    let note_tags: HashMap<NoteId, HashSet<TagId>> = idb::get_all(&db, NOTE_TAGS)
        .await?
        .into_iter()
        .map(|v| decode::<NoteTagsRow>(v).map(|r| (r.note_id, r.tag_ids.into_iter().collect())))
        .collect::<Result<_>>()?;
    // Read only to be split onto their tags below (SQLite's V11), then
    // cleared. `get_all` returns them in key order — tag, then target —
    // which is the order Settings listed them in; IndexedDB kept no record of
    // which came first.
    let legacy_rows: Vec<AppBindingRow> = idb::get_all(&db, APP_BINDINGS)
        .await?
        .into_iter()
        .map(decode)
        .collect::<Result<_>>()?;
    let legacy: Vec<LegacyBinding> = legacy_rows
        .iter()
        .map(|r| LegacyBinding {
            tag_id: r.tag_id.clone(),
            platform: r.platform.clone(),
            target: r.target.clone(),
        })
        .collect();
    let reminders: Vec<Reminder> = idb::get_all(&db, REMINDERS)
        .await?
        .into_iter()
        .map(decode)
        .collect::<Result<_>>()?;
    let settings: HashMap<String, String> = idb::get_all(&db, SETTINGS)
        .await?
        .into_iter()
        .map(|v| decode::<SettingRow>(v).map(|r| (r.key, r.value)))
        .collect::<Result<_>>()?;
    let sync_state: Vec<SyncState> = idb::get_all(&db, SYNC_STATE)
        .await?
        .into_iter()
        .map(decode)
        .collect::<Result<_>>()?;
    let writing_days: Vec<WritingDay> = idb::get_all(&db, WRITING_DAYS)
        .await?
        .into_iter()
        .map(decode)
        .collect::<Result<_>>()?;

    // Everything either sweep changed, written back once, in its final state
    // (a row can need both: an old pastel that was also pinned).
    let mut to_write: Vec<Note> = Vec::new();
    for note in &notes {
        let changed =
            needs_write.iter().any(|n| n.id == note.id) || remapped.iter().any(|n| n.id == note.id);
        if changed {
            to_write.push(note.clone());
        }
    }

    let store = IndexedDbStore::hydrate(
        notes,
        tags,
        note_tags,
        reminders,
        settings,
        sync_state,
        writing_days,
    );
    // SQLite's V9 backfill of the writing log, once — see
    // `IndexedDbStore::backfill_writing_log_once`.
    let backfilled = store.backfill_writing_log_once();
    let (split_tags, split_notes) = store.split_legacy_bindings(&legacy);

    DB.with(|cell| *cell.borrow_mut() = Some(db));
    for note in &to_write {
        queue_note_write(note);
    }
    for tag in &split_tags {
        queue_tag_write(tag);
    }
    for note_id in &split_notes {
        queue_note_tags_write(note_id, &store.note_tag_ids(note_id));
    }
    for row in &legacy_rows {
        with_db(|db| idb::delete(db, APP_BINDINGS, JsValue::from_str(&row.key)));
    }
    if !backfilled.is_empty() {
        for row in &backfilled {
            queue_writing_day_write(row);
        }
        queue_setting_write(crate::indexeddb::memory::WRITING_BACKFILLED_KEY, "true");
    }
    Ok(store)
}

fn with_db(f: impl FnOnce(&IdbDatabase)) {
    DB.with(|cell| {
        if let Some(db) = cell.borrow().as_ref() {
            f(db);
        } else {
            web_sys::console::error_1(&JsValue::from_str(
                "pinlo: wrote to the store before persist::boot() finished — this write is lost",
            ));
        }
    });
}

pub fn queue_note_write(note: &Note) {
    with_db(|db| idb::put(db, NOTES, encode(note)));
}

pub fn queue_note_delete(id: &str) {
    with_db(|db| idb::delete(db, NOTES, JsValue::from_str(id)));
}

pub fn queue_tag_write(tag: &Tag) {
    with_db(|db| idb::put(db, TAGS, encode(tag)));
}

pub fn queue_tag_delete(id: &str) {
    with_db(|db| idb::delete(db, TAGS, JsValue::from_str(id)));
}

pub fn queue_note_tags_write(note_id: &NoteId, tag_ids: &[TagId]) {
    let row = NoteTagsRow {
        note_id: note_id.clone(),
        tag_ids: tag_ids.to_vec(),
    };
    with_db(|db| idb::put(db, NOTE_TAGS, encode(&row)));
}

pub fn queue_note_tags_delete(note_id: &str) {
    with_db(|db| idb::delete(db, NOTE_TAGS, JsValue::from_str(note_id)));
}

pub fn queue_writing_day_write(row: &WritingDay) {
    with_db(|db| idb::put(db, WRITING_DAYS, encode(row)));
}

pub fn queue_reminder_write(reminder: &Reminder) {
    with_db(|db| idb::put(db, REMINDERS, encode(reminder)));
}

pub fn queue_reminder_delete(id: &str) {
    with_db(|db| idb::delete(db, REMINDERS, JsValue::from_str(id)));
}

pub fn queue_setting_write(key: &str, value: &str) {
    let row = SettingRow {
        key: key.to_string(),
        value: value.to_string(),
    };
    with_db(|db| idb::put(db, SETTINGS, encode(&row)));
}

pub fn queue_setting_delete(key: &str) {
    with_db(|db| idb::delete(db, SETTINGS, JsValue::from_str(key)));
}

pub fn queue_sync_state_write(state: &SyncState) {
    with_db(|db| idb::put(db, SYNC_STATE, encode(state)));
}

pub fn queue_sync_state_delete(note_id: &str) {
    with_db(|db| idb::delete(db, SYNC_STATE, JsValue::from_str(note_id)));
}
