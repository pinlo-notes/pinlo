//! The same scenarios on both stores (the IndexedDB
//! store is the web build's copy of the SQLite one). Each scenario is one
//! function over `&dyn NoteStore` that returns what came out wrong; it runs
//! on SQLite always and on IndexedDB under `--features indexeddb`.

use pinlo_core::model::ChecklistItem;
use pinlo_core::{
    Attachment, BulkAction, NoteDraft, NoteFilter, NotePatch, NoteState, NoteStore, SqliteStore,
    Tag,
};

fn stores() -> Vec<(&'static str, Box<dyn NoteStore>)> {
    #[allow(unused_mut)]
    let mut out: Vec<(&'static str, Box<dyn NoteStore>)> =
        vec![("sqlite", Box::new(SqliteStore::open_in_memory().unwrap()))];
    #[cfg(feature = "indexeddb")]
    out.push(("indexeddb", Box::new(pinlo_core::IndexedDbStore::empty())));
    out
}

fn on_both(scenario: fn(&dyn NoteStore) -> Vec<String>) {
    let mut wrong = Vec::new();
    for (name, store) in stores() {
        wrong.extend(
            scenario(store.as_ref())
                .into_iter()
                .map(|w| format!("{name}: {w}")),
        );
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

fn files(dir: &std::path::Path) -> usize {
    std::fs::read_dir(dir).unwrap().count()
}

/// Every way of deleting a note for good leaves a tombstone, and the
/// next sync pass neither brings the note back nor keeps its file.
fn deleting_for_good_sticks_with_sync(store: &dyn NoteStore) -> Vec<String> {
    let mut wrong = Vec::new();
    let dir = tempfile::tempdir().unwrap();
    let ids: Vec<String> = (0..4)
        .map(|i| {
            store
                .create_note(NoteDraft::simple(format!("Note {i}"), "words"))
                .unwrap()
                .id
        })
        .collect();
    pinlo_core::sync::sync_folder(store, dir.path()).unwrap();
    for id in &ids[..3] {
        store.trash_note(id).unwrap();
    }
    store.delete_note(&ids[0]).unwrap();
    store
        .bulk_apply(&[ids[1].clone()], BulkAction::Delete)
        .unwrap();
    store.empty_trash().unwrap();
    if store.sync_tombstones().unwrap().len() != 3 {
        wrong.push(format!("tombstones: {:?}", store.sync_tombstones()));
    }
    let report = pinlo_core::sync::sync_folder(store, dir.path()).unwrap();
    if report.imported_new != 0 {
        wrong.push(format!("came back: {report:?}"));
    }
    if files(dir.path()) != 1 {
        wrong.push(format!("{} files left, not 1", files(dir.path())));
    }
    wrong
}

#[test]
fn deleting_for_good_sticks_with_sync_on_both_stores() {
    on_both(deleting_for_good_sticks_with_sync);
}

fn floating_for(store: &dyn NoteStore, app: &str) -> Vec<String> {
    let mut titles: Vec<String> = store
        .list_notes(&NoteFilter {
            state: NoteState::Active,
            app_target: Some(app.to_string()),
            on_desktop_or_bound: true,
            ..Default::default()
        })
        .unwrap()
        .into_iter()
        .map(|n| n.title)
        .collect();
    titles.sort();
    titles
}

/// Windows does not care how an .exe name is cased, and foreground
/// detection reports it as the file is named on disk (`Code.exe`), while a
/// typed attachment keeps what was typed (`code.exe`). A note floats for its
/// app either way, through its own attachment or an attachment tag.
fn app_targets_match_without_regard_to_case(store: &dyn NoteStore) -> Vec<String> {
    let mut wrong = Vec::new();
    let direct = store.create_note(NoteDraft::simple("Direct", "")).unwrap();
    store
        .update_note(NotePatch {
            attach: Some(Some(Attachment {
                platform: "windows".into(),
                target: "code.exe".into(),
                label: "Code".into(),
            })),
            ..NotePatch::for_note(&direct.id)
        })
        .unwrap();
    let tagged = store.create_note(NoteDraft::simple("Tagged", "")).unwrap();
    let mut tag = Tag {
        id: "t1".into(),
        name: "work".into(),
        color: "#C9A27A".into(),
        ..Default::default()
    };
    tag.set_attachment(Some(Attachment {
        platform: "windows".into(),
        target: "CODE.EXE".into(),
        label: "Code".into(),
    }));
    store.upsert_tag(&tag).unwrap();
    store
        .set_note_tags(&tagged.id, &["t1".to_string()])
        .unwrap();
    store
        .create_note(NoteDraft::simple("Elsewhere", ""))
        .unwrap();

    for app in ["Code.exe", "code.exe", "CODE.EXE"] {
        let got = floating_for(store, app);
        if got != ["Direct", "Tagged"] {
            wrong.push(format!("{app}: {got:?}"));
        }
    }
    if !floating_for(store, "Codex.exe").is_empty() {
        wrong.push("another app matched".into());
    }
    wrong
}

#[test]
fn app_targets_match_without_regard_to_case_on_both_stores() {
    on_both(app_targets_match_without_regard_to_case);
}

/// A locked note matches on its title only —
/// never its body, checklist or tags — and its snippet shows nothing of the
/// body, since the card hides it. An unlocked note matches as before.
fn a_locked_note_matches_on_its_title_only(store: &dyn NoteStore) -> Vec<String> {
    let mut wrong = Vec::new();
    let mut draft = NoteDraft::simple("Bank details", "secret account 4821 hunter");
    draft.checklist = vec![ChecklistItem {
        id: "c1".into(),
        text: "hidden errand".into(),
        done: false,
        depth: 0,
    }];
    let locked = store.create_note(draft).unwrap();
    store
        .update_note(NotePatch {
            locked: Some(true),
            ..NotePatch::for_note(&locked.id)
        })
        .unwrap();
    let tag = store
        .upsert_tag(&Tag {
            id: "t1".into(),
            name: "private".into(),
            color: "#C9A27A".into(),
            ..Default::default()
        })
        .unwrap();
    store.set_note_tags(&locked.id, &[tag.id]).unwrap();
    store
        .create_note(NoteDraft::simple("Shopping", "secret santa gift"))
        .unwrap();

    let titles = |query: &str| -> Vec<(String, String)> {
        store
            .search(query, 20)
            .unwrap()
            .into_iter()
            .map(|hit| (hit.note.title, hit.snippet))
            .collect()
    };
    for query in [
        "4821",
        "hunter",
        "account",
        "hidden errand",
        "private",
        "bank 4821",
    ] {
        let got = titles(query);
        if !got.is_empty() {
            wrong.push(format!("{query:?} matched {got:?}"));
        }
    }
    match titles("secret").as_slice() {
        [(title, _)] if title == "Shopping" => {}
        other => wrong.push(format!("\"secret\" gave {other:?}")),
    }
    for query in ["bank", "Bank det", "details"] {
        match titles(query).as_slice() {
            [(title, snippet)] if title == "Bank details" => {
                if snippet.contains("4821") || snippet.contains("secret") {
                    wrong.push(format!("{query:?}: snippet shows the body: {snippet}"));
                }
            }
            other => wrong.push(format!("{query:?} gave {other:?}")),
        }
    }
    wrong
}

#[test]
fn a_locked_note_matches_on_its_title_only_on_both_stores() {
    on_both(a_locked_note_matches_on_its_title_only);
}

/// Only the current PIN removes protection, so `set_pin`
/// never replaces a PIN that is set (that would remove it without the PIN),
/// and an empty PIN is refused. Settings only ever sets a PIN when none is.
fn a_pin_is_set_once_and_never_empty(store: &dyn NoteStore) -> Vec<String> {
    let mut wrong = Vec::new();
    if store.set_pin("").is_ok() {
        wrong.push("an empty PIN was accepted".into());
    }
    if store.has_pin().unwrap() {
        wrong.push("a PIN is set after refusing it".into());
    }
    store.set_pin("1234").unwrap();
    if store.set_pin("9999").is_ok() {
        wrong.push("a set PIN was replaced without the current one".into());
    }
    if !store.check_pin("1234").unwrap() {
        wrong.push("the first PIN no longer works".into());
    }
    store.clear_pin("1234").unwrap();
    store.set_pin("5678").unwrap();
    if !store.check_pin("5678").unwrap() {
        wrong.push("a new PIN after removing the old one does not work".into());
    }
    wrong
}

#[test]
fn a_pin_is_set_once_and_never_empty_on_both_stores() {
    on_both(a_pin_is_set_once_and_never_empty);
}
