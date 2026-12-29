//! The web `NoteStore`: an in-memory cache backed by IndexedDB.
//!
//! [`memory`] holds the whole store as plain Rust data structures and
//! implements [`crate::store::NoteStore`] synchronously against them — no
//! `web-sys`, no `wasm-bindgen`, testable on any target. [`persist`] is the
//! only part that talks to IndexedDB: it hydrates the cache once at boot
//! (async, run before the store is handed to the UI) and, after every
//! mutation, fires a background write to IndexedDB without making the caller
//! wait for it.
//!
//! This is the sync-over-async shim ADR 0005 chose over an async `NoteStore`
//! trait: `rusqlite`'s calls are already synchronous, so keeping the trait
//! synchronous means `SqliteStore`, the desktop `#[tauri::command]`s and any
//! future mobile FFI stay untouched — only a new implementor of the trait was
//! needed, exactly as the trait's own doc comment promises. The cost is a
//! narrow window (a write queued just before the tab closes) where IndexedDB
//! has not yet caught up with the in-memory cache; acceptable for a
//! marketing demo, not a guarantee this store makes for data users depend on
//! — see ADR 0005.

pub mod memory;

#[cfg(target_arch = "wasm32")]
mod idb;
#[cfg(target_arch = "wasm32")]
pub mod persist;

pub use memory::IndexedDbStore;
