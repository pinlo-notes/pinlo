//! Every case in `cases/store_cases.rs`, the
//! SQLite store's suite, run on the IndexedDB store. Cases that need a file
//! on disk or two devices name `SqliteStore` and run on SQLite here too.
#![cfg(feature = "indexeddb")]

type TestStore = pinlo_core::IndexedDbStore;

fn store() -> TestStore {
    pinlo_core::IndexedDbStore::empty()
}

include!("cases/store_cases.rs");
