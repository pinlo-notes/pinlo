//! Store behaviour against a real SQLite database — the FTS5 index in
//! particular is not something a unit test with a fake can tell you anything
//! useful about. The cases live in `cases/store_cases.rs`;
//! `store_indexeddb.rs` runs the same ones on the IndexedDB store.

type TestStore = pinlo_core::SqliteStore;

fn store() -> TestStore {
    pinlo_core::SqliteStore::open_in_memory().expect("in-memory store opens")
}

include!("cases/store_cases.rs");
