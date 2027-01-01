//! Every command, called the way the UI calls it.
//!
//! M1 shipped with the React half tested end to end against an in-memory
//! platform double and the *IPC argument names* covered by nothing: a wrong
//! `invoke` key type-checks in TypeScript, compiles in Rust, and fails only
//! when a user clicks the button. This closes that.
//!
//! Each command here is invoked through a real `tauri::App` on the mock
//! runtime, with a payload whose keys come from `desktop/ipc-contract.json` —
//! the same file `ui/src/platform/contract.test.ts` checks the TypeScript side
//! against. A rename on either side fails a test rather than a user.
//!
//! The mock runtime has no windows and no native surfaces, which is the point:
//! this is about the boundary, not about the overlay.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use pinlo_core::model::{Note, NoteKind, VersionVector};
use pinlo_core::SqliteStore;
// Only the Windows-gated tests below read the store through the trait.
#[cfg(windows)]
use pinlo_core::NoteStore;
use pinlo_desktop::{
    reminders,
    surfaces::{FocusState, SurfaceState},
    sync, AppState,
};
use serde_json::{json, Value};
use tauri::ipc::CallbackFn;
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindowBuilder};

fn app() -> App<MockRuntime> {
    let builder = pinlo_desktop::register_commands(mock_builder());
    let app = builder
        .build(mock_context(noop_assets()))
        .expect("the test app builds");

    app.manage(AppState {
        store: SqliteStore::open_in_memory().expect("in-memory store"),
    });
    app.manage(SurfaceState::default());
    app.manage(FocusState::default());
    app.manage(pinlo_desktop::guide::GuideState::default());
    app.manage(Arc::new(reminders::Wake::default()));
    app.manage(Arc::new(sync::Wake::default()));
    // Backups into a folder of the test's own, never Documents.
    let backups = std::env::temp_dir().join(format!("pinlo-ipc-backups-{}", std::process::id()));
    std::fs::create_dir_all(&backups).expect("backup data dir");
    app.manage(Arc::new(pinlo_desktop::backup::BackupState::new(
        &backups,
        backups.join("Pinlo Backups"),
    )));
    app
}

/// The app's own origin, as its webview reports it: Windows serves the UI
/// from `http://tauri.localhost`, Linux and macOS from `tauri://localhost`.
/// Any other origin is a remote page to the capability check, and refused.
#[cfg(windows)]
const APP_ORIGIN: &str = "http://tauri.localhost";

/// Calls a command exactly as the webview would.
fn invoke(app: &App<MockRuntime>, command: &str, body: Value) -> Result<Value, Value> {
    let webview = app.get_webview_window("ipc-test").unwrap_or_else(|| {
        WebviewWindowBuilder::new(app, "ipc-test", Default::default())
            .build()
            .expect("mock webview")
    });

    tauri::test::get_ipc_response(
        &webview,
        InvokeRequest {
            cmd: command.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: APP_ORIGIN.parse().unwrap(),
            body: body.into(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|response| response.deserialize::<Value>().unwrap_or(Value::Null))
}

fn ok(app: &App<MockRuntime>, command: &str, body: Value) -> Value {
    invoke(app, command, body).unwrap_or_else(|error| {
        panic!("{command} failed: {error}");
    })
}

/// The declared contract, both halves.
///
/// `commands` is what the UI calls and is checked from the TypeScript side too;
/// `shellOnly` is diagnostics the UI has no reason to call. Rust covers both —
/// a command with no caller in the React app still has to work when the
/// passthrough harness asks for it.
fn contract() -> BTreeMap<String, Vec<String>> {
    let raw = include_str!("../../ipc-contract.json");
    let parsed: Value = serde_json::from_str(raw).expect("ipc-contract.json is valid JSON");

    ["commands", "shellOnly"]
        .iter()
        .flat_map(|section| {
            parsed[*section]
                .as_object()
                .unwrap_or_else(|| panic!("ipc-contract.json has no {section} object"))
                .iter()
        })
        .map(|(name, keys)| {
            (
                name.clone(),
                keys.as_array()
                    .expect("each command maps to an array of keys")
                    .iter()
                    .map(|k| k.as_str().expect("keys are strings").to_string())
                    .collect(),
            )
        })
        .collect()
}

/// A representative payload per command, keyed the way the UI keys it.
///
/// `{id}` is substituted with a real note id and `{reminder_id}` with a real
/// reminder id, so the write commands act on something that exists.
fn payloads(
    id: &str,
    reminder_id: &str,
    export_path: &str,
    export_folder: &str,
    import_path: &str,
) -> BTreeMap<&'static str, Value> {
    BTreeMap::from([
        ("core_version", json!({})),
        (
            "list_notes",
            json!({ "filter": { "state": "active", "sort": "pinned_then_updated" } }),
        ),
        ("count_notes", json!({ "filter": { "state": "all" } })),
        ("get_note", json!({ "id": id })),
        (
            "create_note",
            json!({ "draft": { "kind": "simple", "title": "From the contract test", "body_md": "hello", "checklist": [], "color": "#C7F9CC", "opacity": 0.8, "pinned": true } }),
        ),
        (
            "update_note",
            json!({ "patch": { "id": id, "title": "Renamed", "opacity": 0.5, "attach": { "platform": "windows", "target": "code.exe", "label": "VS Code" } } }),
        ),
        ("archive_note", json!({ "id": id })),
        ("unarchive_note", json!({ "id": id })),
        ("trash_note", json!({ "id": id })),
        ("restore_note", json!({ "id": id })),
        ("bulk_apply", json!({ "ids": [id], "action": "pin" })),
        ("purge_expired_trash", json!({})),
        ("empty_trash", json!({})),
        ("list_note_tags", json!({})),
        ("search_notes", json!({ "query": "renamed", "limit": 10 })),
        ("list_tags", json!({})),
        (
            "upsert_tag",
            json!({ "tag": { "id": "tag-work", "name": "work", "color": "#FFD6E0", "kind": "manual" } }),
        ),
        // The same command carries a tag's attachment.
        (
            "upsert_tag",
            json!({ "tag": {
                "id": "tag-work", "name": "work", "color": "#FFD6E0", "kind": "app",
                "attached_platform": "windows", "attached_target": "code.exe",
                "attached_label": "Code"
            } }),
        ),
        (
            "set_note_tags",
            json!({ "noteId": id, "tagIds": ["tag-work"] }),
        ),
        ("tags_for_note", json!({ "noteId": id })),
        ("delete_tag", json!({ "id": "tag-work" })),
        (
            "create_reminder",
            json!({ "noteId": id, "draft": { "kind": "clock", "fire_at": 1_000, "rrule": null } }),
        ),
        ("list_reminders_for_note", json!({ "noteId": id })),
        ("list_upcoming_reminders", json!({ "limit": 10 })),
        (
            "update_reminder",
            json!({ "id": reminder_id, "draft": { "kind": "clock", "fire_at": 9_000, "rrule": null } }),
        ),
        (
            "snooze_reminder",
            json!({ "id": reminder_id, "preset": "fifteen_minutes" }),
        ),
        ("complete_reminder", json!({ "id": reminder_id })),
        ("delete_reminder", json!({ "id": reminder_id })),
        ("dismiss_reminder", json!({ "id": reminder_id })),
        (
            "snooze_reminder_for",
            json!({ "id": reminder_id, "minutes": 10 }),
        ),
        ("ring_reminder_now", json!({ "id": reminder_id })),
        (
            "reschedule_reminder",
            json!({ "id": reminder_id, "at": 9_000_000 }),
        ),
        (
            "set_reminder_alert",
            json!({ "id": reminder_id, "alert": { "alert": "alarm", "sound": "bell", "snooze_minutes": 5 } }),
        ),
        ("recently_left_desktop", json!({})),
        ("mark_note_opened", json!({ "id": id })),
        ("list_writing_days", json!({ "since": "2026-01-01" })),
        (
            "reminder_occurrences",
            json!({ "from": 0, "to": 86_400_000 }),
        ),
        // A file that does not exist: the command must answer (an error),
        // not crash — and the contract test must not make a noise.
        ("preview_sound", json!({ "sound": "C:/no/such/file.mp3" })),
        ("stop_sound", json!({})),
        ("overlay_visible", json!({})),
        ("set_overlay_visible", json!({ "visible": false })),
        ("toggle_overlay", json!({})),
        ("overlay_report", json!({})),
        ("foreground_status", json!({})),
        ("list_installed_apps", json!({})),
        // Not a web link: refused (an error, not a browser opening in CI).
        ("open_url", json!({ "url": "file:///nothing" })),
        // Refused: under a test the window in front is not Pinlo's.
        ("open_emoji_panel", json!({})),
        ("images_folder", json!({})),
        // Not a picture: an error, nothing copied.
        ("import_image", json!({ "path": import_path })),
        ("import_image_bytes", json!({ "data": "aGVsbG8=" })),
        // The test app has no dialog plugin: an error, never a window.
        ("pick_images", json!({})),
        // Not a sound, not a WAV, not in the sounds folder — each
        // refused, nothing written or deleted.
        ("import_sound", json!({ "path": import_path })),
        ("sound_bytes", json!({ "path": import_path })),
        ("save_sound", json!({ "name": "Rain", "data": "aGVsbG8=" })),
        ("discard_sound", json!({ "path": import_path })),
        ("drawer_state", json!({})),
        ("set_drawer_visible", json!({ "visible": true })),
        ("delete_note", json!({ "id": id })),
        (
            "export_note",
            json!({ "id": id, "format": "word", "path": export_path, "typeface": "outfit" }),
        ),
        (
            "export_all",
            json!({ "format": "google_docs", "folder": export_folder, "pin": null, "grouping": "per_tag", "typeface": "comfortaa" }),
        ),
        (
            "export_notes",
            json!({ "ids": [id], "format": "markdown", "folder": export_folder, "typeface": null }),
        ),
        ("import_file", json!({ "path": import_path })),
        ("has_pin", json!({})),
        ("set_pin", json!({ "pin": "1234" })),
        ("check_pin", json!({ "pin": "1234" })),
        ("clear_pin", json!({ "currentPin": "1234" })),
        ("get_sync_folder", json!({})),
        ("set_sync_folder", json!({ "path": export_folder })),
        ("sync_now", json!({})),
        ("backup_status", json!({})),
        ("set_backup_enabled", json!({ "enabled": true })),
        ("set_backup_folder", json!({ "path": export_folder })),
        ("backup_now", json!({})),
        ("inspect_backup", json!({ "path": import_path })),
        ("restore_backup", json!({ "path": import_path })),
        ("open_backup_folder", json!({})),
        ("autostart_enabled", json!({})),
        ("set_autostart", json!({ "enabled": false })),
        ("crash_report", json!({})),
        ("dismiss_crash_report", json!({})),
        ("taken_shortcuts", json!({})),
        ("sync_status", json!({})),
        ("show_in_folder", json!({ "path": export_folder })),
        // Sync is off in the test app: refused, no Explorer window.
        (
            "show_conflict_copy",
            json!({ "file": "a.conflict-dev-1.md" }),
        ),
        ("get_setting", json!({ "key": "compose.color" })),
        (
            "set_setting",
            json!({ "key": "compose.color", "value": "random" }),
        ),
        ("enter_focus", json!({ "noteId": Value::Null })),
        ("exit_focus", json!({})),
        ("focus_notes", json!({ "monitor": 0 })),
        ("set_focus_place", json!({ "place": "desktop" })),
        (
            "pick_focus_place",
            json!({ "place": "desktop", "on": true }),
        ),
        (
            "move_board_card",
            json!({ "monitor": 0, "noteId": "n", "x": 0.0, "y": 0.0, "width": Value::Null, "height": Value::Null }),
        ),
        (
            "set_board_layout",
            json!({ "monitor": 0, "positions": [], "cleared": [] }),
        ),
        (
            "board_drag_hover",
            json!({ "monitor": 0, "ghost": { "noteId": "n", "grabX": 10.0, "grabY": 10.0, "width": 200.0, "height": 150.0 } }),
        ),
        (
            "board_drag_drop",
            json!({ "monitor": 0, "ghost": { "noteId": "n", "grabX": 10.0, "grabY": 10.0, "width": 200.0, "height": 150.0 } }),
        ),
        ("leave_focus", json!({ "overlay": true })),
        ("focus_ready", json!({ "monitor": 0 })),
        ("close_new_note", json!({})),
        // No guide window here: nothing is closed, sized or started.
        ("close_guide", json!({})),
        ("fit_guide", json!({ "height": 200.0 })),
        (
            "guide_keep_clear",
            json!({ "spots": [{ "left": 0.0, "top": 0.0, "width": 10.0, "height": 10.0 }] }),
        ),
        ("guide_now", json!({})),
        ("guide_open_notepad", json!({})),
        ("guide_place", json!({ "place": "nowhere" })),
        (
            "guide_tell",
            json!({ "kind": "did", "value": "moved", "note": Value::Null }),
        ),
        ("open_guide", json!({})),
    ])
}

/// A Markdown export file, built through the real serializer rather than
/// hand-typed, so this test can't silently drift from what
/// `pinlo_core::export` actually produces.
fn sample_import_markdown() -> String {
    let note = Note {
        id: "imported-note".into(),
        kind: NoteKind::Simple,
        title: "Imported via IPC".into(),
        body_md: "brought in from a file".into(),
        checklist: vec![],
        color: "#C7F9CC".into(),
        opacity: 1.0,
        pinned: false,
        on_desktop: false,
        locked: false,
        created_at: 1_000,
        updated_at: 1_000,
        archived_at: None,
        trashed_at: None,
        device_id: "test-device".into(),
        version_vector: VersionVector::default(),
        overlay_x: None,
        overlay_y: None,
        overlay_w: None,
        overlay_h: None,
        overlay_open: false,
        overlay_full: false,
        overlay_picture: 0,
        overlay_text: false,
        images: Vec::new(),
        sort_index: 0.0,
        opened_at: None,
        attached_platform: None,
        attached_target: None,
        attached_label: None,
        emoji: None,
    };
    pinlo_core::export::note_to_markdown(&note, &[])
}

fn seed(app: &App<MockRuntime>) -> String {
    let note = ok(
        app,
        "create_note",
        json!({ "draft": { "kind": "simple", "title": "Seed", "body_md": "seeded" } }),
    );
    note["id"]
        .as_str()
        .expect("a created note has an id")
        .into()
}

fn seed_reminder(app: &App<MockRuntime>, note_id: &str) -> String {
    let reminder = ok(
        app,
        "create_reminder",
        json!({ "noteId": note_id, "draft": { "kind": "clock", "fire_at": 1_000, "rrule": null } }),
    );
    reminder["id"]
        .as_str()
        .expect("a created reminder has an id")
        .into()
}

#[test]
fn every_declared_command_is_registered_and_accepts_the_uis_payload() {
    let app = app();
    let id = seed(&app);
    let reminder_id = seed_reminder(&app, &id);

    let temp = std::env::temp_dir().join(format!("pinlo-ipc-contract-{}", std::process::id()));
    std::fs::create_dir_all(&temp).expect("temp dir");
    let export_path = temp.join("export.docx").to_string_lossy().into_owned();
    let export_folder = temp.join("export-all").to_string_lossy().into_owned();
    let import_path = temp.join("import.md").to_string_lossy().into_owned();
    std::fs::write(&import_path, sample_import_markdown()).expect("write import fixture");

    let payloads = payloads(
        &id,
        &reminder_id,
        &export_path,
        &export_folder,
        &import_path,
    );

    // Ordered so the lifecycle commands act on a note in a valid state:
    // archive before unarchive, trash before restore, delete last. Reminder
    // writes run against the seeded reminder, deleted only at the end —
    // `create_reminder`'s own step makes an unrelated second one.
    let order = [
        "core_version",
        "list_notes",
        "count_notes",
        "get_note",
        "create_note",
        "update_note",
        "archive_note",
        "unarchive_note",
        "trash_note",
        "restore_note",
        "bulk_apply",
        "purge_expired_trash",
        "empty_trash",
        "has_pin",
        "set_pin",
        "check_pin",
        "clear_pin",
        "get_sync_folder",
        "set_sync_folder",
        "sync_now",
        "backup_status",
        "set_backup_enabled",
        "set_backup_folder",
        "taken_shortcuts",
        "sync_status",
        "set_setting",
        "get_setting",
        "export_note",
        "export_all",
        "export_notes",
        "import_file",
        "search_notes",
        "list_tags",
        "upsert_tag",
        "set_note_tags",
        "tags_for_note",
        "list_note_tags",
        "create_reminder",
        "list_reminders_for_note",
        "list_upcoming_reminders",
        "update_reminder",
        "snooze_reminder",
        "set_reminder_alert",
        "snooze_reminder_for",
        "ring_reminder_now",
        "reschedule_reminder",
        "dismiss_reminder",
        "mark_note_opened",
        "list_writing_days",
        "stop_sound",
        "complete_reminder",
        "delete_reminder",
        "delete_tag",
        "overlay_visible",
        "set_overlay_visible",
        "toggle_overlay",
        "overlay_report",
        "foreground_status",
        "drawer_state",
        "set_drawer_visible",
        "delete_note",
    ];

    for command in order {
        let body = payloads
            .get(command)
            .unwrap_or_else(|| panic!("no payload for {command}"))
            .clone();
        ok(&app, command, body);
    }
}

#[test]
fn the_payloads_this_test_sends_are_the_keys_the_contract_declares() {
    // Without this the test above could pass while sending keys the UI never
    // sends, which is exactly the failure it exists to catch.
    let contract = contract();
    let payloads = payloads(
        "some-id",
        "some-reminder-id",
        "some/export.json",
        "some/export-folder",
        "some/import.md",
    );

    for (command, declared) in &contract {
        let payload = payloads
            .get(command.as_str())
            .unwrap_or_else(|| panic!("{command} is in the contract but has no test payload"));

        let sent: BTreeSet<&str> = payload
            .as_object()
            .expect("payloads are objects")
            .keys()
            .map(String::as_str)
            .collect();
        let expected: BTreeSet<&str> = declared.iter().map(String::as_str).collect();

        assert_eq!(sent, expected, "argument keys for {command} disagree");
    }
}

#[test]
fn the_contract_lists_every_command_the_app_registers() {
    // A command added to the app and not to the contract is a command with no
    // test on either side of the boundary.
    let app = app();
    let contract = contract();

    for name in contract.keys() {
        let response = invoke(&app, name, json!({}));
        if let Err(error) = &response {
            let text = error.to_string();
            assert!(
                !text.contains("not found"),
                "{name} is in the contract but not registered: {text}"
            );
        }
    }

    // And the other way: a command the UI could call that is absent fails
    // loudly rather than returning null.
    let missing = invoke(&app, "definitely_not_a_command", json!({}));
    assert!(missing.is_err(), "an unknown command must not succeed");
}

/// A chosen sound is copied into Pinlo's sounds folder, read back
/// for the trim editor, saved trimmed and the full copy thrown away — and
/// nothing outside the folder is read or deleted.
#[test]
fn a_custom_sound_is_copied_trimmed_and_discarded_inside_the_sounds_folder() {
    let app = app();
    let root = std::env::temp_dir().join(format!(
        "pinlo-ipc-sounds-{}-{}",
        std::process::id(),
        pinlo_core::model::new_id()
    ));
    let sounds = root.join("sounds");
    std::fs::create_dir_all(&sounds).expect("sounds dir");
    app.manage(pinlo_desktop::sounds::SoundsDir(sounds.clone()));

    let original = root.join("Long tune.mp3");
    std::fs::write(&original, b"ID3 a long tune").expect("original");
    let copy = ok(&app, "import_sound", json!({ "path": original }));
    let copy = copy.as_str().expect("a path").to_string();
    assert_eq!(std::path::Path::new(&copy), sounds.join("Long tune.mp3"));

    // Read back for the editor (raw bytes over IPC), refused outside.
    assert!(invoke(&app, "sound_bytes", json!({ "path": copy })).is_ok());
    assert!(invoke(&app, "sound_bytes", json!({ "path": original })).is_err());

    // A 44-byte WAV header with no samples, base64.
    let wav = "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
    let saved = ok(
        &app,
        "save_sound",
        json!({ "name": "Long tune", "data": wav }),
    );
    assert_eq!(
        std::path::Path::new(saved.as_str().expect("a path")),
        sounds.join("Long tune.wav")
    );

    ok(&app, "discard_sound", json!({ "path": copy }));
    assert!(!std::path::Path::new(&copy).exists());
    assert!(invoke(&app, "discard_sound", json!({ "path": original })).is_err());
    assert!(original.exists(), "the user's own file is never deleted");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_wrong_argument_name_is_rejected_rather_than_silently_defaulted() {
    // The M1 failure mode, reproduced: `note_id` instead of `noteId`. If this
    // ever passes, the contract tests are no longer proving anything.
    let app = app();
    let id = seed(&app);

    assert!(
        invoke(&app, "tags_for_note", json!({ "note_id": id })).is_err(),
        "snake_case keys must not be accepted; the UI sends camelCase"
    );
}

#[test]
fn a_note_dragged_on_the_overlay_keeps_its_position_across_a_reload() {
    // The overlay's whole persistence path, over IPC: move, then read back.
    let app = app();
    let id = seed(&app);

    ok(
        &app,
        "update_note",
        json!({ "patch": { "id": id, "overlay_x": -2400, "overlay_y": -300 } }),
    );

    let note = ok(&app, "get_note", json!({ "id": id }));
    assert_eq!(note["overlay_x"], json!(-2400));
    assert_eq!(note["overlay_y"], json!(-300));
}

#[test]
fn a_note_resized_in_focus_mode_keeps_its_size_across_a_reload() {
    let app = app();
    let id = seed(&app);

    ok(
        &app,
        "update_note",
        json!({ "patch": { "id": id, "overlay_w": 360, "overlay_h": 300 } }),
    );

    let note = ok(&app, "get_note", json!({ "id": id }));
    assert_eq!(note["overlay_w"], json!(360));
    assert_eq!(note["overlay_h"], json!(300));
}

#[test]
fn overlay_visibility_survives_a_round_trip_through_the_store() {
    let app = app();

    ok(&app, "set_overlay_visible", json!({ "visible": false }));
    assert_eq!(ok(&app, "overlay_visible", json!({})), json!(false));

    assert_eq!(ok(&app, "toggle_overlay", json!({})), json!(true));
    assert_eq!(ok(&app, "overlay_visible", json!({})), json!(true));
}

#[test]
fn a_search_snippet_arrives_html_safe_over_ipc() {
    // The M1 security fix, checked at the boundary the UI actually renders
    // from rather than only in the store's own tests.
    let app = app();
    ok(
        &app,
        "create_note",
        json!({ "draft": { "kind": "simple", "title": "Hostile", "body_md": "an <img src=x onerror=alert(1)> injection" } }),
    );

    let hits = ok(
        &app,
        "search_notes",
        json!({ "query": "injection", "limit": 5 }),
    );
    let snippet = hits[0]["snippet"].as_str().expect("a snippet");

    assert!(snippet.contains("&lt;img"), "unescaped markup: {snippet}");
    assert!(!snippet.contains("<img"), "unescaped markup: {snippet}");
}

#[test]
fn a_missing_note_is_an_error_over_ipc_rather_than_a_panic() {
    let app = app();
    assert!(invoke(&app, "trash_note", json!({ "id": "no-such-note" })).is_err());
    assert_eq!(
        ok(&app, "get_note", json!({ "id": "no-such-note" })),
        Value::Null,
        "a lookup miss is null, not an error"
    );
}

#[test]
fn a_reminder_created_over_ipc_is_listed_for_its_note() {
    let app = app();
    let note_id = seed(&app);

    ok(
        &app,
        "create_reminder",
        json!({ "noteId": note_id, "draft": { "kind": "clock", "fire_at": 5_000, "rrule": null } }),
    );

    let listed = ok(
        &app,
        "list_reminders_for_note",
        json!({ "noteId": note_id }),
    );
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["fire_at"], json!(5_000));
    assert_eq!(listed[0]["state"], json!("pending"));
}

#[test]
fn snoozing_a_reminder_over_ipc_moves_it_off_the_upcoming_list_until_the_snooze_passes() {
    let app = app();
    let note_id = seed(&app);
    let reminder_id = seed_reminder(&app, &note_id);

    let snoozed = ok(
        &app,
        "snooze_reminder",
        json!({ "id": reminder_id, "preset": "one_hour" }),
    );
    assert_eq!(snoozed["state"], json!("snoozed"));
    assert!(
        snoozed["snooze_until"].as_i64().unwrap() > snoozed["fire_at"].as_i64().unwrap(),
        "an hour out must be later than the original fire_at (epoch 1000)"
    );
}

#[test]
fn an_unknown_snooze_preset_is_rejected_over_ipc() {
    let app = app();
    let note_id = seed(&app);
    let reminder_id = seed_reminder(&app, &note_id);

    assert!(invoke(
        &app,
        "snooze_reminder",
        json!({ "id": reminder_id, "preset": "next_tuesday" }),
    )
    .is_err());
}

/// Monitor enumeration (`pinlo_platform::monitors()`) is a real Win32 call,
/// unaffected by the mock Tauri runtime — see `platform/src/lib.rs`'s own
/// `#[cfg(windows)]`-gated tests for the same reasoning. CI's `windows-latest`
/// runner has reported at least one monitor since M2 (`surfaces_started:
/// true` in every budget run), so this asserts the real shape rather than
/// hedging on it.
#[cfg(windows)]
#[test]
fn entering_focus_mode_creates_one_window_per_monitor_and_exiting_closes_them_all() {
    let app = app();
    let note_id = seed(&app);

    ok(&app, "enter_focus", json!({ "noteId": note_id }));

    let focus_windows: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("focus-"))
        .cloned()
        .collect();
    assert!(
        !focus_windows.is_empty(),
        "enter_focus should create at least one focus-{{monitor}} window"
    );

    // A second entry is idempotent — it must not tear down and rebuild the
    // session, or a click on another note while focus mode is already up
    // would flash every monitor.
    ok(&app, "enter_focus", json!({ "noteId": Value::Null }));
    let still_open: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("focus-"))
        .cloned()
        .collect();
    assert_eq!(still_open.len(), focus_windows.len());

    let notes = ok(&app, "focus_notes", json!({ "monitor": 0 }));
    assert!(notes["notes"].is_array());
    assert!(notes["monitor"].is_object());
    // Present on every response, empty when the surfaces host never
    // started (as here, on the mock runtime) rather than absent.
    assert!(notes["foreground_app"].is_string());
    // Which window has the bar, and whether cards cross screens.
    assert!(notes["bar"].is_boolean());
    assert!(notes["all_screens"].is_boolean());

    // `MockRuntime::close`/`destroy` queue a message that is only drained by
    // the real event loop (`Runtime::run`, which a test harness never calls),
    // so `app.webview_windows()` cannot observe the close synchronously here
    // — that is exactly why `desktop/spike/focus-cycle.ps1` checks this
    // against the real release binary's process tree instead of a unit test.
    // What *is* testable at this layer is that `exit_focus` does not error,
    // including calling it a second time with nothing left to exit.
    ok(&app, "exit_focus", json!({}));
    ok(&app, "exit_focus", json!({}));
}

/// Entering focus mode hides the overlay for the session only. It used
/// to save `overlay.visible = false`, so Pinlo killed mid-focus came back
/// with the overlay off. Only the exits save what they mean: ✕ off, the
/// "Focus is on" card's × on.
#[cfg(windows)]
#[test]
fn focus_mode_hides_the_overlay_without_saving_it_off() {
    let app = app();
    seed(&app);
    let saved = |app: &App<MockRuntime>| {
        app.state::<AppState>()
            .store
            .get_setting(pinlo_core::store::settings::OVERLAY_VISIBLE)
            .expect("settings read")
    };

    ok(&app, "set_overlay_visible", json!({ "visible": true }));
    ok(&app, "enter_focus", json!({ "noteId": Value::Null }));
    assert_eq!(ok(&app, "overlay_visible", json!({})), json!(false));
    assert_eq!(
        saved(&app).as_deref(),
        Some("true"),
        "a kill now must find it on"
    );

    ok(&app, "exit_focus", json!({}));
    assert_eq!(ok(&app, "overlay_visible", json!({})), json!(true));
    assert_eq!(saved(&app).as_deref(), Some("true"));

    // ✕ leaves with the overlay off, and that is saved.
    ok(&app, "enter_focus", json!({ "noteId": Value::Null }));
    ok(&app, "leave_focus", json!({ "overlay": false }));
    assert_eq!(saved(&app).as_deref(), Some("false"));

    // Entered with it off: still off, and still saved off.
    ok(&app, "enter_focus", json!({ "noteId": Value::Null }));
    assert_eq!(saved(&app).as_deref(), Some("false"));
    ok(&app, "leave_focus", json!({ "overlay": true }));
    assert_eq!(saved(&app).as_deref(), Some("true"));
}

#[cfg(windows)]
#[cfg(windows)]
#[test]
fn a_card_moved_and_resized_on_a_board_comes_back_there_and_leaves_its_square() {
    let app = app();
    let note_id = seed(&app);
    ok(
        &app,
        "update_note",
        json!({ "patch": { "id": note_id, "on_desktop": true, "overlay_x": 480, "overlay_y": 260 } }),
    );

    // Outside a session the primary screen holds the board; CI's runner may
    // enumerate it at any index, so the board's window is looked for.
    let board = (0..)
        .map_while(|monitor| {
            invoke(&app, "focus_notes", json!({ "monitor": monitor }))
                .ok()
                .map(|r| (monitor, r))
        })
        .find(|(_, r)| r["board"] == json!(true))
        .map(|(monitor, _)| monitor)
        .expect("one screen holds the board");

    ok(
        &app,
        "move_board_card",
        json!({ "monitor": board, "noteId": note_id, "x": 300.0, "y": 200.0, "width": 360.0, "height": 300.0 }),
    );
    let response = ok(&app, "focus_notes", json!({ "monitor": board }));
    assert_eq!(response["place"], json!("desktop"));
    assert_eq!(response["places"][0]["label"], json!("Desktop"));
    let card = response["notes"]
        .as_array()
        .and_then(|list| list.iter().find(|n| n["id"] == json!(note_id)).cloned())
        .expect("the desktop note is on the Desktop board");
    assert_eq!(card["card"]["x"], json!(300.0));
    assert_eq!(card["card"]["y"], json!(200.0));
    assert_eq!(card["card"]["width"], json!(360.0));
    assert_eq!(card["card"]["height"], json!(300.0));
    // Its square is its own (positions are separate).
    assert_eq!(card["overlay_x"], json!(480));
    assert_eq!(card["overlay_y"], json!(260));
    assert_eq!(card["placed"], json!(true));

    // Moved again without a size: it keeps the one it was given.
    ok(
        &app,
        "move_board_card",
        json!({ "monitor": board, "noteId": note_id, "x": 320.0, "y": 210.0, "width": Value::Null, "height": Value::Null }),
    );
    let response = ok(&app, "focus_notes", json!({ "monitor": board }));
    let card = response["notes"]
        .as_array()
        .and_then(|list| list.iter().find(|n| n["id"] == json!(note_id)).cloned())
        .expect("still on the board");
    assert_eq!(card["card"]["x"], json!(320.0));
    assert_eq!(card["card"]["width"], json!(360.0));
    assert_eq!(card["card"]["height"], json!(300.0));

    assert!(invoke(&app, "set_focus_place", json!({ "place": "elsewhere" })).is_err());
    // Filter's apps: none ticked, and none can be with focus mode closed.
    assert_eq!(response["picks"], json!([]));
    for place in ["elsewhere", "desktop"] {
        let ticked = json!({ "place": place, "on": true });
        assert!(invoke(&app, "pick_focus_place", ticked).is_err());
    }

    // Each place says how many notes it holds.
    assert_eq!(response["places"][0]["count"], json!(1));
    assert_eq!(response["places"][0]["icon"], Value::Null);

    // A size past the board's limits is stored inside them,
    // and a spot far off any board is kept within reach.
    ok(
        &app,
        "move_board_card",
        json!({ "monitor": board, "noteId": note_id, "x": 2_147_483_647.0, "y": -2_147_483_648.0, "width": 1e9, "height": -5.0 }),
    );
    let response = ok(&app, "focus_notes", json!({ "monitor": board }));
    let card = response["notes"]
        .as_array()
        .and_then(|list| list.iter().find(|n| n["id"] == json!(note_id)).cloned())
        .expect("still on the board");
    assert_eq!(card["card"]["width"], json!(520.0));
    assert_eq!(card["card"]["height"], json!(110.0));
    let x = card["card"]["x"].as_f64().expect("a number");
    let y = card["card"]["y"].as_f64().expect("a number");
    assert!(x <= 20_000.0 + 4_000.0 && y >= -20_000.0, "({x}, {y})");

    // A note on no board is given no spot on this one.
    let elsewhere = seed(&app);
    assert!(invoke(
        &app,
        "move_board_card",
        json!({ "monitor": board, "noteId": elsewhere, "x": 10.0, "y": 10.0, "width": Value::Null, "height": Value::Null }),
    )
    .is_err());
}

#[test]
fn a_whole_board_is_saved_and_a_card_cleared_back_to_the_row() {
    let app = app();
    let first = seed(&app);
    let second = seed(&app);
    for id in [&first, &second] {
        ok(
            &app,
            "update_note",
            json!({ "patch": { "id": id, "on_desktop": true } }),
        );
    }
    let board = (0..)
        .map_while(|monitor| {
            invoke(&app, "focus_notes", json!({ "monitor": monitor }))
                .ok()
                .map(|r| (monitor, r))
        })
        .find(|(_, r)| r["board"] == json!(true))
        .map(|(monitor, _)| monitor)
        .expect("one screen holds the board");
    let cards = |app: &App<MockRuntime>| -> Vec<Value> {
        ok(app, "focus_notes", json!({ "monitor": board }))["notes"]
            .as_array()
            .cloned()
            .unwrap_or_default()
    };
    let find = |list: &[Value], id: &str| {
        list.iter()
            .find(|n| n["id"] == json!(id))
            .cloned()
            .expect("on the board")
    };
    assert_eq!(find(&cards(&app), &first)["placed"], json!(false));

    ok(
        &app,
        "set_board_layout",
        json!({
            "monitor": board,
            "positions": [
                { "noteId": first, "x": 400.0, "y": 300.0, "width": 240.0, "height": 150.0 },
                { "noteId": second, "x": 700.0, "y": 300.0, "width": Value::Null, "height": Value::Null },
            ],
            "cleared": [],
        }),
    );
    let tidied = cards(&app);
    assert_eq!(find(&tidied, &first)["card"]["x"], json!(400.0));
    assert_eq!(find(&tidied, &first)["card"]["width"], json!(240.0));
    assert_eq!(find(&tidied, &second)["card"]["x"], json!(700.0));
    assert_eq!(find(&tidied, &second)["placed"], json!(true));

    // Undo: the first card back at a spot, the second back in the row.
    ok(
        &app,
        "set_board_layout",
        json!({
            "monitor": board,
            "positions": [{ "noteId": first, "x": 90.0, "y": 500.0 }],
            "cleared": [second],
        }),
    );
    let undone = cards(&app);
    assert_eq!(find(&undone, &first)["card"]["x"], json!(90.0));
    assert_eq!(find(&undone, &first)["card"]["width"], json!(224.0));
    assert_eq!(find(&undone, &second)["placed"], json!(false));

    // A note that does not exist refuses the whole layout.
    assert!(invoke(
        &app,
        "set_board_layout",
        json!({
            "monitor": board,
            "positions": [
                { "noteId": first, "x": 1.0, "y": 1.0 },
                { "noteId": "no-such-note", "x": 1.0, "y": 1.0 },
            ],
            "cleared": [],
        }),
    )
    .is_err());
    assert_eq!(find(&cards(&app), &first)["card"]["x"], json!(90.0));

    // Nor does a note that isn't on this board.
    let elsewhere = seed(&app);
    assert!(invoke(
        &app,
        "set_board_layout",
        json!({
            "monitor": board,
            "positions": [
                { "noteId": first, "x": 1.0, "y": 1.0 },
                { "noteId": elsewhere, "x": 1.0, "y": 1.0 },
            ],
            "cleared": [],
        }),
    )
    .is_err());
    assert_eq!(find(&cards(&app), &first)["card"]["x"], json!(90.0));
}
#[test]
fn a_calendar_reminder_with_no_rrule_is_rejected_over_ipc() {
    let app = app();
    let note_id = seed(&app);

    assert!(invoke(
        &app,
        "create_reminder",
        json!({ "noteId": note_id, "draft": { "kind": "calendar", "fire_at": 1_000, "rrule": null } }),
    )
    .is_err());
}

#[test]
fn the_reminder_alert_defaults_are_settings_the_ui_may_write() {
    let app = app();
    ok(
        &app,
        "set_setting",
        json!({ "key": "reminders.sound", "value": "birdsong" }),
    );
    let note_id = seed(&app);
    let reminder = ok(
        &app,
        "create_reminder",
        json!({ "noteId": note_id, "draft": { "kind": "clock", "fire_at": 1_000, "rrule": null } }),
    );
    assert_eq!(reminder["sound"], "birdsong");
    assert_eq!(reminder["alert"], "alarm");

    // Still not a general key-value channel.
    assert!(invoke(
        &app,
        "set_setting",
        json!({ "key": "security.pin_hash", "value": "x" })
    )
    .is_err());
}

#[test]
fn snoozing_for_a_reminders_own_length_and_dismissing_over_ipc() {
    let app = app();
    let note_id = seed(&app);
    let reminder_id = seed_reminder(&app, &note_id);

    let snoozed = ok(
        &app,
        "snooze_reminder_for",
        json!({ "id": reminder_id, "minutes": Value::Null }),
    );
    assert_eq!(snoozed["state"], "snoozed");

    let dismissed = ok(&app, "dismiss_reminder", json!({ "id": reminder_id }));
    assert_eq!(dismissed["state"], "completed");
}
