//! Minimal generic IndexedDB plumbing: open the database (creating the
//! object stores on first run), and turn any `IdbRequest` into an awaitable
//! `Future`. Everything domain-specific (which stores exist, what gets read
//! at boot, what gets written after a mutation) lives in `persist.rs` — this
//! file only knows about IndexedDB, not about `Note`.

use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;
use web_sys::{IdbDatabase, IdbObjectStore, IdbRequest, IdbTransactionMode};

use crate::error::{Error, Result};

pub const DB_NAME: &str = "pinlo-notes";
/// 2 since F1.3: adds the `writing_days` store. The upgrade handler only
/// creates stores that are missing, so an existing v1 database keeps its rows.
///
/// 3 since F1.5 — SQLite's V10, the note-level app attachment.
/// Notes are stored as whole serialized rows, so the three new fields need no
/// new store: a row written before them has no such properties and reads back
/// unattached (`#[serde(default)]` on `Note`). The bump records the schema
/// step so both stores carry the same history.
///
/// 4 since F1.6 — SQLite's V11. Tags are whole rows too, so the
/// attachment needs no new store; `persist::boot` moves the legacy
/// `app_bindings` rows onto their tags (split one tag per app) and clears
/// that store, which stays only so an older database can still be read.
pub const DB_VERSION: u32 = 4;

pub const NOTES: &str = "notes";
pub const TAGS: &str = "tags";
pub const NOTE_TAGS: &str = "note_tags";
pub const APP_BINDINGS: &str = "app_bindings";
pub const REMINDERS: &str = "reminders";
pub const SETTINGS: &str = "settings";
pub const SYNC_STATE: &str = "sync_state";
pub const WRITING_DAYS: &str = "writing_days";

/// Every object store this database has, and the field each row is keyed on.
/// A `(store, key_path)` pair rather than a bare list, since a store with the
/// wrong key path silently accepts writes and then can't be read back by id.
const STORES: &[(&str, &str)] = &[
    (NOTES, "id"),
    (TAGS, "id"),
    (NOTE_TAGS, "note_id"),
    (APP_BINDINGS, "key"),
    (REMINDERS, "id"),
    (SETTINGS, "key"),
    (SYNC_STATE, "note_id"),
    (WRITING_DAYS, "day"),
];

fn js_err(e: JsValue) -> Error {
    Error::Storage(format!("IndexedDB error: {e:?}"))
}

/// Wraps an `IdbRequest`'s `onsuccess`/`onerror` pair in a `Promise`, so the
/// caller can just `.await` it via `JsFuture`. The closures are one-shot —
/// `Closure::once_into_js` frees them the moment they fire, so a hot path
/// like a per-note write never leaks.
fn request_promise(request: &IdbRequest) -> js_sys::Promise {
    let request = request.clone();
    js_sys::Promise::new(&mut |resolve, reject| {
        let req_ok = request.clone();
        let on_success = Closure::once_into_js(move |_: web_sys::Event| {
            let _ = resolve.call1(
                &JsValue::UNDEFINED,
                &req_ok.result().unwrap_or(JsValue::NULL),
            );
        });
        let req_err = request.clone();
        let on_error = Closure::once_into_js(move |_: web_sys::Event| {
            let _ = reject.call1(&JsValue::UNDEFINED, &req_err.error().ok().into());
        });
        request.set_onsuccess(Some(on_success.unchecked_ref()));
        request.set_onerror(Some(on_error.unchecked_ref()));
    })
}

/// Opens (creating on first run) the one database this store uses.
pub async fn open() -> Result<IdbDatabase> {
    let window = web_sys::window().ok_or_else(|| Error::Storage("no window".to_string()))?;
    let idb = window
        .indexed_db()
        .map_err(js_err)?
        .ok_or_else(|| Error::Storage("IndexedDB not available in this browser".to_string()))?;

    let open_req = idb.open_with_u32(DB_NAME, DB_VERSION).map_err(js_err)?;

    let promise = js_sys::Promise::new(&mut |resolve, reject| {
        let upgrade_req = open_req.clone();
        let on_upgrade = Closure::once_into_js(move |_: web_sys::Event| {
            if let Ok(result) = upgrade_req.result() {
                let db: IdbDatabase = result.unchecked_into();
                for (name, key_path) in STORES {
                    if !db.object_store_names().contains(name) {
                        let params = web_sys::IdbObjectStoreParameters::new();
                        params.set_key_path(&JsValue::from_str(key_path));
                        let _ = db.create_object_store_with_optional_parameters(name, &params);
                    }
                }
            }
        });
        open_req.set_onupgradeneeded(Some(on_upgrade.unchecked_ref()));

        let ok_req = open_req.clone();
        let on_success = Closure::once_into_js(move |_: web_sys::Event| {
            let _ = resolve.call1(
                &JsValue::UNDEFINED,
                &ok_req.result().unwrap_or(JsValue::NULL),
            );
        });
        open_req.set_onsuccess(Some(on_success.unchecked_ref()));

        let err_req = open_req.clone();
        let on_error = Closure::once_into_js(move |_: web_sys::Event| {
            let _ = reject.call1(&JsValue::UNDEFINED, &err_req.error().ok().into());
        });
        open_req.set_onerror(Some(on_error.unchecked_ref()));
    });

    let result = JsFuture::from(promise).await.map_err(js_err)?;
    Ok(result.unchecked_into())
}

fn store(db: &IdbDatabase, name: &str, mode: IdbTransactionMode) -> Result<IdbObjectStore> {
    let tx = db
        .transaction_with_str_and_mode(name, mode)
        .map_err(js_err)?;
    tx.object_store(name).map_err(js_err)
}

/// Every row currently in `store_name`, undecoded — the caller knows the
/// shape and turns each `JsValue` back into a domain type.
pub async fn get_all(db: &IdbDatabase, store_name: &str) -> Result<Vec<JsValue>> {
    let os = store(db, store_name, IdbTransactionMode::Readonly)?;
    let req = os.get_all().map_err(js_err)?;
    let result = JsFuture::from(request_promise(&req))
        .await
        .map_err(js_err)?;
    Ok(js_sys::Array::from(&result).to_vec())
}

/// Fire-and-forget upsert. Errors are logged to the console rather than
/// propagated — the caller already returned the mutation's result to the UI
/// synchronously against the in-memory cache; there is no one left to hand a
/// persistence failure to except the browser console.
pub fn put(db: &IdbDatabase, store_name: &str, value: JsValue) {
    let db = db.clone();
    let store_name = store_name.to_string();
    wasm_bindgen_futures::spawn_local(async move {
        let result = (|| -> Result<IdbRequest> {
            let os = store(&db, &store_name, IdbTransactionMode::Readwrite)?;
            os.put(&value).map_err(js_err)
        })();
        match result {
            Ok(req) => {
                if let Err(e) = JsFuture::from(request_promise(&req)).await {
                    web_sys::console::error_2(
                        &JsValue::from_str("pinlo: IndexedDB write failed"),
                        &e,
                    );
                }
            }
            Err(e) => web_sys::console::error_1(&JsValue::from_str(&format!("pinlo: {e}"))),
        }
    });
}

/// Fire-and-forget delete by key. See [`put`] for why failures only reach
/// the console.
pub fn delete(db: &IdbDatabase, store_name: &str, key: JsValue) {
    let db = db.clone();
    let store_name = store_name.to_string();
    wasm_bindgen_futures::spawn_local(async move {
        let result = (|| -> Result<IdbRequest> {
            let os = store(&db, &store_name, IdbTransactionMode::Readwrite)?;
            os.delete(&key).map_err(js_err)
        })();
        match result {
            Ok(req) => {
                if let Err(e) = JsFuture::from(request_promise(&req)).await {
                    web_sys::console::error_2(
                        &JsValue::from_str("pinlo: IndexedDB delete failed"),
                        &e,
                    );
                }
            }
            Err(e) => web_sys::console::error_1(&JsValue::from_str(&format!("pinlo: {e}"))),
        }
    });
}
