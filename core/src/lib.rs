//! # pinlo-core
//!
//! The engine every Pinlo shell shares: the note model, the storage boundary,
//! and full-text search. Nothing here knows about windows, webviews, or an OS —
//! that is `pinlo-platform`'s job — so note behaviour is identical on desktop,
//! web and mobile and only the shell changes.

pub mod error;
pub mod export;
pub mod image_size;
pub mod model;
pub mod recurrence;
pub mod reminder_flow;
pub mod snooze;
pub mod store;
pub mod sync;

#[cfg(feature = "sqlite")]
pub mod sqlite;

#[cfg(feature = "backup")]
pub mod backup;

#[cfg(feature = "docx")]
pub mod destinations;

#[cfg(any(feature = "docx", feature = "pdf"))]
pub(crate) mod fonts;

#[cfg(feature = "pdf")]
pub mod pdf;

#[cfg(feature = "indexeddb")]
pub mod indexeddb;

pub use error::{Error, Result};
pub use model::{
    AlertSettings, Attachment, BoardPosition, BulkAction, ChecklistItem, LeftDesktop, Note,
    NoteDraft, NoteFilter, NoteId, NoteKind, NotePatch, NoteSort, NoteState, NoteTag, Reminder,
    ReminderAlert, ReminderDraft, ReminderId, ReminderKind, ReminderOccurrence, ReminderState,
    SearchHit, SyncState, Tag, TagId, TagKind, Timestamp, VersionOrder, VersionVector, WritingDay,
};
pub use reminder_flow::ReminderTick;
pub use snooze::SnoozePreset;
pub use store::NoteStore;

#[cfg(feature = "sqlite")]
pub use sqlite::SqliteStore;

#[cfg(feature = "indexeddb")]
pub use indexeddb::IndexedDbStore;

/// Version of the core engine, surfaced in the UI's about box and in the
/// smoke-test command the desktop shell exposes.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
