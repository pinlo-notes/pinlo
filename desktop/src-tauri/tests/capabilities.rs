//! What each window's capability grants, held to what its page calls.
//!
//! `ui/src/platform/tauri.ts` opens the folder / file / save pickers
//! through `@tauri-apps/plugin-dialog`, and no capability ever granted
//! `dialog:`, so every picker in the main window was refused by the ACL
//! (Folder sync's Choose folder…, Export…, Import…, a note's Export) and the
//! buttons did nothing. Nothing tested the capabilities against the page.

use std::path::Path;

fn permissions_for(window: &str) -> Vec<String> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut granted = Vec::new();
    for entry in std::fs::read_dir(&dir).expect("capabilities folder") {
        let path = entry.expect("entry").path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let text = std::fs::read_to_string(&path).expect("capability file");
        let json: serde_json::Value = serde_json::from_str(&text).expect("capability JSON");
        let windows = json["windows"].as_array().cloned().unwrap_or_default();
        let matches = |pattern: &str| match pattern.strip_suffix('*') {
            Some(prefix) => window.starts_with(prefix),
            None => pattern == window,
        };
        if !windows.iter().any(|w| w.as_str().is_some_and(matches)) {
            continue;
        }
        for permission in json["permissions"].as_array().cloned().unwrap_or_default() {
            if let Some(name) = permission.as_str() {
                granted.push(name.to_string());
            }
        }
    }
    granted
}

#[test]
fn the_main_window_may_open_the_pickers_its_page_uses() {
    let granted = permissions_for("main");
    for needed in ["dialog:allow-open", "dialog:allow-save"] {
        assert!(
            granted.iter().any(|g| g == needed),
            "the main window needs {needed}; it has {granted:?}"
        );
    }
}

#[test]
fn the_main_window_gets_no_more_of_the_dialog_plugin_than_that() {
    // Open and save only, not the message / ask /
    // confirm boxes `dialog:default` would add.
    let extra: Vec<String> = permissions_for("main")
        .into_iter()
        .filter(|g| {
            g.starts_with("dialog:") && g != "dialog:allow-open" && g != "dialog:allow-save"
        })
        .collect();
    assert!(extra.is_empty(), "unexpected dialog permissions: {extra:?}");
}

#[test]
fn the_new_note_and_focus_windows_may_open_the_save_dialog_their_export_uses() {
    // Export... is offered there too (the
    // Complex column, View, the card menu), and was refused the same way.
    for window in ["new-note", "focus-0", "focus-2"] {
        let granted = permissions_for(window);
        assert!(
            granted.iter().any(|g| g == "dialog:allow-save"),
            "{window} needs dialog:allow-save; it has {granted:?}"
        );
        assert!(
            !granted
                .iter()
                .any(|g| g.starts_with("dialog:") && g != "dialog:allow-save"),
            "{window} gets only the save dialog; it has {granted:?}"
        );
    }
}

#[test]
fn the_guide_may_listen_and_be_dragged_and_nothing_else() {
    let mut granted = permissions_for("guide");
    granted.sort();
    assert_eq!(
        granted,
        [
            "core:event:allow-listen",
            "core:event:allow-unlisten",
            "core:window:allow-start-dragging",
        ]
    );
}

#[test]
fn the_retired_quick_paper_is_granted_nothing() {
    // F1.8 retired the Drawer's quick paper: no window of
    // that label is built, and no capability names it any more.
    let granted = permissions_for("quick-paper");
    assert!(granted.is_empty(), "{granted:?}");
}
