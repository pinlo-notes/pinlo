// The store cases, shared by `store.rs` (SQLite) and `store_indexeddb.rs`
// (the IndexedDB store, ADR 0005 parity). The including file defines
// `store()` and `TestStore`. Cases that need a file on disk or two devices
// name `SqliteStore` themselves and run on SQLite in both.

use pinlo_core::model::{ChecklistItem, NoteState, ReminderState, TagKind, TRASH_RETENTION_MS};
use pinlo_core::{
    Attachment, BulkAction, Note, NoteDraft, NoteFilter, NoteKind, NotePatch, NoteSort, NoteStore,
    ReminderDraft, ReminderKind, SqliteStore, Tag, VersionOrder,
};

fn tag(name: &str) -> Tag {
    Tag {
        id: format!("tag-{name}"),
        name: name.to_string(),
        color: "#c7f9cc".to_string(),
        kind: TagKind::Manual,
        ..Default::default()
    }
}

fn titles(notes: &[Note]) -> Vec<&str> {
    notes.iter().map(|n| n.title.as_str()).collect()
}

fn clock_draft(fire_at: i64) -> ReminderDraft {
    ReminderDraft {
        kind: ReminderKind::Clock,
        fire_at,
        rrule: None,
        alert: None,
    }
}

fn calendar_draft(dtstart: i64, rrule: &str) -> ReminderDraft {
    ReminderDraft {
        kind: ReminderKind::Calendar,
        fire_at: dtstart,
        rrule: Some(rrule.to_string()),
        alert: None,
    }
}

#[test]
fn a_created_note_round_trips() {
    let store = store();
    let created = store
        .create_note(NoteDraft::simple("Groceries", "milk, eggs"))
        .unwrap();

    let loaded = store.get_note(&created.id).unwrap().expect("note exists");
    assert_eq!(loaded, created);
    assert_eq!(loaded.title, "Groceries");
    assert!(loaded.is_active());
    assert_eq!(loaded.device_id, store.device_id());
}

#[test]
fn defaults_fill_in_what_a_draft_leaves_unset() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("t", "b")).unwrap();

    assert_eq!(note.color, pinlo_core::model::DEFAULT_NOTE_COLOR);
    assert_eq!(note.opacity, 1.0);
    assert!(!note.pinned);
    assert!(!note.locked);
}

#[test]
fn missing_notes_read_as_none_not_an_error() {
    assert!(store().get_note("nope").unwrap().is_none());
}

#[test]
fn a_checklist_survives_the_json_column() {
    let store = store();
    let mut draft = NoteDraft::simple("Packing", "");
    draft.checklist = vec![
        ChecklistItem::new("passport"),
        ChecklistItem {
            id: "fixed".into(),
            text: "charger".into(),
            done: true,
            depth: 1,
        },
    ];

    let created = store.create_note(draft).unwrap();
    let loaded = store.get_note(&created.id).unwrap().unwrap();

    assert_eq!(loaded.checklist.len(), 2);
    assert_eq!(loaded.checklist[0].text, "passport");
    assert!(!loaded.checklist[0].done);
    assert_eq!(loaded.checklist[1].id, "fixed");
    assert!(loaded.checklist[1].done);
    assert_eq!(loaded.checklist[1].depth, 1, "nesting survives the store");
}

#[test]
fn an_update_advances_the_version_vector() {
    let store = store();
    let created = store.create_note(NoteDraft::simple("before", "")).unwrap();

    let mut patch = NotePatch::for_note(&created.id);
    patch.title = Some("after".into());
    let updated = store.update_note(patch).unwrap();

    assert_eq!(updated.title, "after");
    assert_eq!(
        updated.version_vector.compare(&created.version_vector),
        VersionOrder::Ahead
    );
    assert_eq!(
        updated.created_at, created.created_at,
        "created_at is immutable"
    );
}

#[test]
fn updating_a_missing_note_is_an_error() {
    let store = store();
    assert!(store.update_note(NotePatch::for_note("ghost")).is_err());
}

#[test]
fn listing_puts_pinned_notes_first() {
    let store = store();
    store.create_note(NoteDraft::simple("plain", "")).unwrap();

    let mut pinned = NoteDraft::simple("pinned", "");
    pinned.pinned = true;
    store.create_note(pinned).unwrap();

    let notes = store.list_notes(&NoteFilter::default()).unwrap();
    assert_eq!(titles(&notes), vec!["pinned", "plain"]);
}

#[test]
fn filters_separate_active_archived_and_trashed() {
    let store = store();
    let active = store.create_note(NoteDraft::simple("active", "")).unwrap();
    let archived = store
        .create_note(NoteDraft::simple("archived", ""))
        .unwrap();
    let trashed = store.create_note(NoteDraft::simple("trashed", "")).unwrap();

    store.archive_note(&archived.id).unwrap();
    store.trash_note(&trashed.id).unwrap();

    let listed = |state| {
        let filter = NoteFilter {
            state,
            ..Default::default()
        };
        store
            .list_notes(&filter)
            .unwrap()
            .into_iter()
            .map(|n| n.title)
            .collect::<Vec<_>>()
    };

    assert_eq!(listed(NoteState::Active), vec!["active"]);
    assert_eq!(listed(NoteState::Archived), vec!["archived"]);
    assert_eq!(listed(NoteState::Trashed), vec!["trashed"]);
    assert_eq!(listed(NoteState::All).len(), 3);
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 1);

    // Restoring returns it to the active list.
    store.restore_note(&trashed.id).unwrap();
    store.unarchive_note(&archived.id).unwrap();
    assert_eq!(listed(NoteState::Active).len(), 3);
    assert_eq!(active.title, "active");
}

#[test]
fn limit_and_offset_page_through_results() {
    let store = store();
    for index in 0..5 {
        store
            .create_note(NoteDraft::simple(format!("note {index}"), ""))
            .unwrap();
    }

    let page = NoteFilter {
        limit: Some(2),
        offset: Some(1),
        ..Default::default()
    };
    assert_eq!(store.list_notes(&page).unwrap().len(), 2);

    // No limit means no limit, not zero results.
    assert_eq!(store.list_notes(&NoteFilter::default()).unwrap().len(), 5);
}

#[test]
fn search_finds_a_note_by_body_and_ranks_it() {
    let store = store();
    store
        .create_note(NoteDraft::simple("Shopping", "remember the oat milk"))
        .unwrap();
    store
        .create_note(NoteDraft::simple("Unrelated", "car service booking"))
        .unwrap();

    let hits = store.search("milk", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].note.title, "Shopping");
    assert!(
        hits[0].snippet.contains("<mark>"),
        "snippet should highlight the match, got: {}",
        hits[0].snippet
    );
}

#[test]
fn search_covers_title_checklist_and_tags_too() {
    let store = store();

    let mut draft = NoteDraft::complex("Trip planning", "flights booked");
    draft.checklist = vec![ChecklistItem::new("renew passport")];
    let note = store.create_note(draft).unwrap();

    store.upsert_tag(&tag("travel")).unwrap();
    store
        .set_note_tags(&note.id, &["tag-travel".to_string()])
        .unwrap();

    for query in ["Trip", "passport", "travel"] {
        assert_eq!(
            store.search(query, 10).unwrap().len(),
            1,
            "expected a hit for {query}"
        );
    }
}

/// Accents fold the way FTS5's `unicode61` tokenizer folds them, on
/// both stores: "cafe" finds "Café", "istanbul" finds "İstanbul", and the
/// accented spelling still finds itself. The snippet marks the text as written.
#[test]
fn search_folds_accents_both_ways() {
    let store = store();
    store
        .create_note(NoteDraft::simple(
            "Café crème naïve",
            "Un café crème, s'il vous plaît",
        ))
        .unwrap();
    store
        .create_note(NoteDraft::simple("İstanbul trip", "the itinerary"))
        .unwrap();

    for query in ["cafe", "creme", "naive", "Café", "crème", "CAFÉ"] {
        assert_eq!(
            store.search(query, 10).unwrap().len(),
            1,
            "expected Café crème for {query}"
        );
    }
    for query in ["istanbul", "İstanbul", "ISTANBUL"] {
        let hits = store.search(query, 10).unwrap();
        assert_eq!(hits.len(), 1, "expected İstanbul for {query}");
        assert_eq!(hits[0].note.title, "İstanbul trip");
    }
    let hits = store.search("creme", 10).unwrap();
    assert!(
        hits[0].snippet.contains("<mark>crème</mark>"),
        "the snippet marks the word as written, got: {}",
        hits[0].snippet
    );
}

#[test]
fn search_matches_a_prefix_as_you_type() {
    let store = store();
    store
        .create_note(NoteDraft::simple("Presentation", "quarterly deck"))
        .unwrap();

    assert_eq!(store.search("quar", 10).unwrap().len(), 1);
    assert_eq!(store.search("quarterly", 10).unwrap().len(), 1);
    assert_eq!(store.search("zzz", 10).unwrap().len(), 0);
}

#[test]
fn search_reflects_edits_and_ignores_trash() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Draft", "original wording"))
        .unwrap();

    let mut patch = NotePatch::for_note(&note.id);
    patch.body_md = Some("replacement wording".into());
    store.update_note(patch).unwrap();

    assert_eq!(store.search("original", 10).unwrap().len(), 0);
    assert_eq!(store.search("replacement", 10).unwrap().len(), 1);

    store.trash_note(&note.id).unwrap();
    assert_eq!(store.search("replacement", 10).unwrap().len(), 0);
}

#[test]
fn hostile_query_text_does_not_blow_up_fts() {
    let store = store();
    store
        .create_note(NoteDraft::simple("Notes", "text"))
        .unwrap();

    // Every one of these is an FTS5 syntax error if passed through raw.
    for query in ["\"", "*", "AND", "foo OR", "a-b-c", "NEAR(", ")"] {
        assert!(
            store.search(query, 10).is_ok(),
            "query {query:?} should be handled, not error"
        );
    }
}

#[test]
fn deleting_a_note_removes_it_from_search() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Ephemeral", "vanishing text"))
        .unwrap();

    store.delete_note(&note.id).unwrap();

    assert!(store.get_note(&note.id).unwrap().is_none());
    assert_eq!(store.search("vanishing", 10).unwrap().len(), 0);
    assert!(store.delete_note(&note.id).is_err(), "second delete errors");
}

#[test]
fn the_purge_job_only_takes_notes_past_the_retention_window() {
    let store = store();
    let live = store.create_note(NoteDraft::simple("live", "")).unwrap();
    let doomed = store.create_note(NoteDraft::simple("doomed", "")).unwrap();
    let doomed = store.trash_note(&doomed.id).unwrap();
    let trashed_at = doomed.trashed_at.expect("trashing stamps trashed_at");

    // Still inside the retention window: nothing goes.
    assert_eq!(store.purge_trashed_before(trashed_at).unwrap(), 0);
    assert!(store.get_note(&doomed.id).unwrap().is_some());

    // Past it: the trashed note goes and the live one stays, even though the
    // cutoff is a full retention period beyond both of their timestamps.
    let cutoff = trashed_at + TRASH_RETENTION_MS;
    assert_eq!(store.purge_trashed_before(cutoff).unwrap(), 1);
    assert!(store.get_note(&doomed.id).unwrap().is_none());
    assert!(store.get_note(&live.id).unwrap().is_some());
    assert_eq!(store.search("doomed", 10).unwrap().len(), 0);
}

#[test]
fn tags_attach_list_and_detach() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("Tagged", "")).unwrap();
    store.upsert_tag(&tag("work")).unwrap();
    store.upsert_tag(&tag("urgent")).unwrap();

    store
        .set_note_tags(&note.id, &["tag-work".into(), "tag-urgent".into()])
        .unwrap();
    let mut names: Vec<String> = store
        .tags_for_note(&note.id)
        .unwrap()
        .into_iter()
        .map(|t| t.name)
        .collect();
    names.sort();
    assert_eq!(names, vec!["urgent", "work"]);

    // set_note_tags replaces rather than appends.
    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();
    assert_eq!(store.tags_for_note(&note.id).unwrap().len(), 1);

    assert_eq!(store.list_tags().unwrap().len(), 2);
}

#[test]
fn a_missing_tag_or_note_is_named_not_a_storage_error() {
    // A tag deleted while a note's picker was open, or a reminder
    // for a note deleted meanwhile, came back as SQLite's "FOREIGN KEY
    // constraint failed" (and the IndexedDB store took them silently).
    use pinlo_core::Error;
    let store = store();
    let note = store.create_note(NoteDraft::simple("Tagged", "")).unwrap();
    store.upsert_tag(&tag("work")).unwrap();
    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();

    let gone = store.set_note_tags(&note.id, &["tag-work".into(), "tag-gone".into()]);
    assert!(
        matches!(gone, Err(Error::TagNotFound(ref id)) if id == "tag-gone"),
        "{gone:?}"
    );
    // Nothing changed: the note keeps the tag it had.
    assert_eq!(store.tags_for_note(&note.id).unwrap().len(), 1);

    let orphan = store.create_reminder(&"ghost".to_string(), clock_draft(4_102_444_800_000));
    assert!(
        matches!(orphan, Err(Error::NoteNotFound(ref id)) if id == "ghost"),
        "{orphan:?}"
    );
}

#[test]
fn upsert_updates_an_existing_tag_rather_than_duplicating_it() {
    let store = store();
    store.upsert_tag(&tag("work")).unwrap();

    let mut renamed = tag("work");
    renamed.name = "deep work".into();
    renamed.color = "#ffadad".into();
    store.upsert_tag(&renamed).unwrap();

    let tags = store.list_tags().unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].name, "deep work");
    assert_eq!(tags[0].color, "#ffadad");
}

#[test]
fn filtering_by_tag_narrows_the_list() {
    let store = store();
    let tagged = store.create_note(NoteDraft::simple("tagged", "")).unwrap();
    store
        .create_note(NoteDraft::simple("untagged", ""))
        .unwrap();

    store.upsert_tag(&tag("work")).unwrap();
    store
        .set_note_tags(&tagged.id, &["tag-work".into()])
        .unwrap();

    let filter = NoteFilter {
        tag_id: Some("tag-work".into()),
        ..Default::default()
    };
    assert_eq!(titles(&store.list_notes(&filter).unwrap()), vec!["tagged"]);
    assert_eq!(store.count_notes(&filter).unwrap(), 1);
}

#[test]
fn deleting_a_tag_drops_it_from_notes_and_from_search() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("Tagged", "")).unwrap();
    store.upsert_tag(&tag("archery")).unwrap();
    store
        .set_note_tags(&note.id, &["tag-archery".into()])
        .unwrap();
    assert_eq!(store.search("archery", 10).unwrap().len(), 1);

    store.delete_tag("tag-archery").unwrap();

    assert!(store.tags_for_note(&note.id).unwrap().is_empty());
    assert_eq!(store.search("archery", 10).unwrap().len(), 0);
    assert!(store.delete_tag("tag-archery").is_err());
}

#[test]
fn a_database_file_survives_being_reopened() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("pinlo.db");

    let device_id = {
        let store = SqliteStore::open(&path).unwrap();
        store
            .create_note(NoteDraft::simple("Persisted", "still here"))
            .unwrap();
        store.device_id().to_string()
    };

    let reopened = SqliteStore::open(&path).unwrap();
    assert_eq!(
        reopened.device_id(),
        device_id,
        "device identity must be stable across restarts"
    );
    assert_eq!(
        reopened.list_notes(&NoteFilter::default()).unwrap().len(),
        1
    );
    assert_eq!(reopened.search("still", 10).unwrap().len(), 1);
}

#[test]
fn migrations_are_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("pinlo.db");

    for _ in 0..3 {
        SqliteStore::open(&path).expect("reopening re-runs migrate() harmlessly");
    }

    let store = SqliteStore::open(&path).unwrap();
    store.create_note(NoteDraft::simple("ok", "")).unwrap();
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 1);
}

#[test]
fn two_devices_editing_the_same_note_record_a_conflict() {
    let dir = tempfile::tempdir().unwrap();
    let desktop_path = dir.path().join("desktop.db");
    let laptop_path = dir.path().join("laptop.db");

    let desktop = SqliteStore::open_with_device(&desktop_path, "desktop").unwrap();
    let laptop = SqliteStore::open_with_device(&laptop_path, "laptop").unwrap();

    // Same logical note, edited independently on each machine.
    let base = desktop
        .create_note(NoteDraft::simple("Shared", "base"))
        .unwrap();
    let mut mirrored = NoteDraft::simple("Shared", "base");
    mirrored.color = Some(base.color.clone());
    let mirrored = laptop.create_note(mirrored).unwrap();

    let mut patch = NotePatch::for_note(&base.id);
    patch.body_md = Some("desktop wording".into());
    let desktop_version = desktop.update_note(patch).unwrap();

    let mut patch = NotePatch::for_note(&mirrored.id);
    patch.body_md = Some("laptop wording".into());
    let laptop_version = laptop.update_note(patch).unwrap();

    assert_eq!(
        desktop_version
            .version_vector
            .compare(&laptop_version.version_vector),
        VersionOrder::Concurrent,
        "independent edits must surface as a conflict, not a silent overwrite"
    );
}

// ---------------------------------------------------------------------------
// Search snippets, sorting, kind filtering, bulk actions, the purge job
// ---------------------------------------------------------------------------

#[test]
fn a_search_snippet_escapes_the_note_and_only_the_marks_are_live_html() {
    let store = store();
    store
        .create_note(NoteDraft::simple(
            "Shopping",
            "<script>alert(1)</script> & oat milk",
        ))
        .unwrap();

    let hits = store.search("milk", 10).unwrap();
    let snippet = &hits[0].snippet;

    // The match is still highlighted...
    assert!(
        snippet.contains("<mark>milk</mark>"),
        "expected a highlighted match, got: {snippet}"
    );
    // ...but nothing the user wrote survives as markup. Note bodies are
    // user-authored and the UI renders this string as HTML, so an unescaped
    // excerpt is script injection into every shell at once.
    assert!(
        !snippet.contains("<script>"),
        "note markup leaked into the snippet: {snippet}"
    );
    assert!(snippet.contains("&lt;script&gt;"), "got: {snippet}");
    assert!(snippet.contains("&amp;"), "got: {snippet}");
}

#[test]
fn a_snippet_with_no_markup_in_it_is_left_readable() {
    let store = store();
    store
        .create_note(NoteDraft::simple("Shopping", "remember the oat milk"))
        .unwrap();

    let hits = store.search("milk", 10).unwrap();
    assert!(hits[0].snippet.contains("remember the oat"), "over-escaped");
}

#[test]
fn sorting_by_title_is_case_insensitive_and_puts_untitled_last() {
    let store = store();
    for title in ["banana", "Apple", "", "cherry"] {
        store.create_note(NoteDraft::simple(title, "")).unwrap();
    }

    let sorted = |sort| {
        let filter = NoteFilter {
            sort,
            ..Default::default()
        };
        store
            .list_notes(&filter)
            .unwrap()
            .into_iter()
            .map(|n| n.title)
            .collect::<Vec<_>>()
    };

    // Case-insensitive, or "Apple" lands after "cherry" on ASCII ordering.
    assert_eq!(
        sorted(NoteSort::TitleAsc),
        vec!["Apple", "banana", "cherry", ""]
    );
    // Untitled stays last in both directions - a block of blanks at the top of
    // a Z-A list is no more useful than at the top of an A-Z one.
    assert_eq!(
        sorted(NoteSort::TitleDesc),
        vec!["cherry", "banana", "Apple", ""]
    );
}

#[test]
fn sorting_by_time_runs_both_ways_and_ignores_pinning() {
    let store = store();
    let mut created = Vec::new();
    for title in ["first", "second", "third"] {
        // Distinct timestamps: the model's resolution is milliseconds, and a
        // tight loop would otherwise put all three in the same one.
        std::thread::sleep(std::time::Duration::from_millis(2));
        created.push(store.create_note(NoteDraft::simple(title, "")).unwrap());
    }

    // Pin the oldest, and edit it last
    // (a pin alone no longer dates a note). Only the default sort should care about the pin.
    std::thread::sleep(std::time::Duration::from_millis(2));
    let mut patch = NotePatch::for_note(&created[0].id);
    patch.pinned = Some(true);
    patch.body_md = Some("touched".into());
    store.update_note(patch).unwrap();

    let sorted = |sort| {
        let filter = NoteFilter {
            sort,
            ..Default::default()
        };
        store
            .list_notes(&filter)
            .unwrap()
            .into_iter()
            .map(|n| n.title)
            .collect::<Vec<_>>()
    };

    assert_eq!(
        sorted(NoteSort::CreatedAsc),
        vec!["first", "second", "third"]
    );
    assert_eq!(
        sorted(NoteSort::CreatedDesc),
        vec!["third", "second", "first"]
    );
    // "first" was updated last, so it leads on updated_at regardless of pin.
    assert_eq!(
        sorted(NoteSort::UpdatedDesc),
        vec!["first", "third", "second"]
    );
    assert_eq!(
        sorted(NoteSort::UpdatedAsc),
        vec!["second", "third", "first"]
    );
    // The default leads with the pinned note, which is the whole reason it is
    // a different order from UpdatedDesc.
    assert_eq!(sorted(NoteSort::PinnedThenUpdated)[0], "first");
}

#[test]
fn manual_sort_follows_sort_index_with_pinned_notes_first() {
    let store = store();
    let mut created = Vec::new();
    for title in ["first", "second", "third"] {
        created.push(store.create_note(NoteDraft::simple(title, "")).unwrap());
    }

    let sorted = |store: &TestStore| {
        let filter = NoteFilter {
            sort: NoteSort::Manual,
            ..Default::default()
        };
        store
            .list_notes(&filter)
            .unwrap()
            .into_iter()
            .map(|n| n.title)
            .collect::<Vec<_>>()
    };

    // Creation order is manual order, until a drag says otherwise.
    assert_eq!(sorted(&store), vec!["first", "second", "third"]);

    // Drag "third" to the front: a lower sort_index than everything else.
    let mut patch = NotePatch::for_note(&created[2].id);
    patch.sort_index = Some(-1.0);
    store.update_note(patch).unwrap();
    assert_eq!(sorted(&store), vec!["third", "first", "second"]);

    // Pinning "second" puts it ahead of the drag order regardless — pinned
    // notes always lead, sort_index only orders within that.
    let mut patch = NotePatch::for_note(&created[1].id);
    patch.pinned = Some(true);
    store.update_note(patch).unwrap();
    assert_eq!(sorted(&store), vec!["second", "third", "first"]);
}

#[test]
fn a_new_note_always_sorts_after_existing_ones_in_manual_order() {
    let store = store();
    // No pause between them: two notes in the same millisecond must not tie.
    let first = store.create_note(NoteDraft::simple("first", "")).unwrap();
    let second = store.create_note(NoteDraft::simple("second", "")).unwrap();

    assert!(
        second.sort_index > first.sort_index,
        "a freshly created note must sort after everything that already existed"
    );
}

#[test]
fn filtering_by_kind_separates_simple_from_complex() {
    let store = store();
    store.create_note(NoteDraft::simple("plain", "")).unwrap();
    store
        .create_note(NoteDraft::complex("rich", "# heading"))
        .unwrap();

    let of_kind = |kind| {
        let filter = NoteFilter {
            kind: Some(kind),
            ..Default::default()
        };
        (
            store
                .list_notes(&filter)
                .unwrap()
                .into_iter()
                .map(|n| n.title)
                .collect::<Vec<_>>(),
            store.count_notes(&filter).unwrap(),
        )
    };

    assert_eq!(of_kind(NoteKind::Simple), (vec!["plain".to_string()], 1));
    assert_eq!(of_kind(NoteKind::Complex), (vec!["rich".to_string()], 1));
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 2);
}

// ---------------------------------------------------------------------------
// Attachment tags and the overlay auto-filter (reshaped by F1.6)
// ---------------------------------------------------------------------------

/// An attachment tag for one app, id `tag-<name>`.
fn app_tag(name: &str, target: &str) -> Tag {
    let mut t = tag(name);
    t.set_attachment(Some(Attachment {
        platform: "windows".into(),
        target: target.into(),
        label: pinlo_core::model::app_label(target),
    }));
    t
}

#[test]
fn a_tag_carries_one_attachment_and_its_kind_follows_it() {
    let store = store();
    let saved = store.upsert_tag(&app_tag("work", "code.exe")).unwrap();
    assert_eq!(saved.kind, TagKind::App);
    assert_eq!(saved.attached_target.as_deref(), Some("code.exe"));
    assert_eq!(saved.attached_label.as_deref(), Some("Code"));
    assert_eq!(store.list_tags().unwrap(), vec![saved.clone()]);

    // Converting back to a normal tag clears all three and the kind.
    let mut normal = saved.clone();
    normal.set_attachment(None);
    let saved = store.upsert_tag(&normal).unwrap();
    assert_eq!(saved.kind, TagKind::Manual);
    assert_eq!(saved.attachment(), None);

    // A stale kind with no attachment is written as a normal tag; a half-set
    // attachment is no attachment.
    let mut odd = tag("odd");
    odd.kind = TagKind::App;
    odd.attached_target = Some("code.exe".into());
    let saved = store.upsert_tag(&odd).unwrap();
    assert_eq!(saved.kind, TagKind::Manual);
    assert_eq!(saved.attached_target, None);
}

#[test]
fn a_tag_name_already_taken_is_refused_whatever_its_case() {
    let store = store();
    store.upsert_tag(&tag("work")).unwrap();
    let mut clash = tag("other");
    clash.name = " Work ".into();
    let err = store.upsert_tag(&clash).unwrap_err().to_string();
    assert!(err.contains("already exists"), "{err}");
    // Renaming a tag to its own name, or recolouring it, is not a clash.
    let mut same = tag("work");
    same.color = "#000000".into();
    store.upsert_tag(&same).unwrap();
    assert!(store.upsert_tag(&tag("  ")).is_err());
}

#[test]
fn renaming_a_tag_reaches_search() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("plain", "")).unwrap();
    store.upsert_tag(&tag("work")).unwrap();
    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();
    let mut renamed = tag("work");
    renamed.name = "errands".into();
    store.upsert_tag(&renamed).unwrap();
    assert_eq!(store.search("errands", 10).unwrap().len(), 1);
}

#[test]
fn a_note_with_two_attachment_tags_floats_for_both_apps() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("both", "")).unwrap();
    store
        .upsert_tag(&app_tag("pinlo", "pinlo-desktop.exe"))
        .unwrap();
    store.upsert_tag(&app_tag("code", "code.exe")).unwrap();
    store
        .set_note_tags(&note.id, &["tag-pinlo".into(), "tag-code".into()])
        .unwrap();

    let floats_for = |app: &str| {
        titles(
            &store
                .list_notes(&NoteFilter {
                    app_target: Some(app.into()),
                    on_desktop_or_bound: true,
                    ..Default::default()
                })
                .unwrap(),
        )
        .len()
    };
    assert_eq!(floats_for("pinlo-desktop.exe"), 1);
    assert_eq!(floats_for("code.exe"), 1);
    assert_eq!(floats_for("chrome.exe"), 0);

    // Deleting one tag takes it off that app only.
    store.delete_tag("tag-code").unwrap();
    assert_eq!(floats_for("code.exe"), 0);
    assert_eq!(floats_for("pinlo-desktop.exe"), 1);
}

#[test]
fn a_normal_tag_floats_nowhere() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("plain", "")).unwrap();
    store.upsert_tag(&tag("work")).unwrap();
    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();
    let filter = NoteFilter {
        app_target: Some("code.exe".into()),
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert!(store.list_notes(&filter).unwrap().is_empty());
}

#[test]
fn an_untagged_unpinned_note_does_not_match_on_desktop_or_bound() {
    // O2's actual fix: the M3 "untagged notes always show" clause is gone.
    // A note now has to earn its place on the read-only layer by being
    // pinned or by riding a tag bound to the foreground app — having no tags
    // at all no longer earns it one for free.
    let store = store();
    store
        .create_note(NoteDraft::simple("untagged", ""))
        .unwrap();

    let filter = NoteFilter {
        app_target: Some("code.exe".into()),
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert!(store.list_notes(&filter).unwrap().is_empty());
    assert_eq!(store.count_notes(&filter).unwrap(), 0);
}

#[test]
fn a_kept_on_desktop_note_matches_on_desktop_or_bound_regardless_of_tags() {
    let store = store();
    store
        .create_note(NoteDraft::simple("untagged on desktop", ""))
        .unwrap();
    let kept = store
        .list_notes(&NoteFilter::default())
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    store
        .update_note(NotePatch {
            on_desktop: Some(true),
            ..NotePatch::for_note(kept.id)
        })
        .unwrap();

    let filter = NoteFilter {
        // No foreground app known at all — a kept-on-desktop note still matches.
        app_target: None,
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert_eq!(
        titles(&store.list_notes(&filter).unwrap()),
        vec!["untagged on desktop"]
    );
}

fn attach_to(app: &str, label: &str) -> Option<Option<Attachment>> {
    Some(Some(Attachment {
        platform: "windows".into(),
        target: app.into(),
        label: label.into(),
    }))
}

/// A note attached straight to the app in front shows on
/// the overlay, with no tag involved — and not while another app is in
/// front, nor when no app is known.
#[test]
fn a_note_attached_to_the_foreground_app_matches_on_desktop_or_bound() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("attached", ""))
        .unwrap();
    let attached = store
        .update_note(NotePatch {
            attach: attach_to("pinlo-desktop.exe", "Pinlo"),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();
    assert_eq!(
        attached.attached_target.as_deref(),
        Some("pinlo-desktop.exe")
    );
    assert_eq!(attached.attached_label.as_deref(), Some("Pinlo"));

    let filter = |app: Option<&str>| NoteFilter {
        app_target: app.map(str::to_string),
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert_eq!(
        titles(
            &store
                .list_notes(&filter(Some("pinlo-desktop.exe")))
                .unwrap()
        ),
        vec!["attached"]
    );
    assert_eq!(
        store
            .count_notes(&filter(Some("pinlo-desktop.exe")))
            .unwrap(),
        1
    );
    assert!(store
        .list_notes(&filter(Some("code.exe")))
        .unwrap()
        .is_empty());
    assert!(store.list_notes(&filter(None)).unwrap().is_empty());
}

/// Detaching clears all three fields; a blank target detaches too; a patch
/// that does not mention the attachment leaves it alone.
#[test]
fn attaching_detaching_and_leaving_the_attachment_alone() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("n", "")).unwrap();
    store
        .update_note(NotePatch {
            attach: attach_to("code.exe", "VS Code"),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();

    let renamed = store
        .update_note(NotePatch {
            title: Some("renamed".into()),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();
    assert_eq!(renamed.attached_target.as_deref(), Some("code.exe"));

    let detached = store
        .update_note(NotePatch {
            attach: Some(None),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();
    assert_eq!(
        (
            detached.attached_platform,
            detached.attached_target,
            detached.attached_label
        ),
        (None, None, None)
    );

    let blank = store
        .update_note(NotePatch {
            attach: attach_to("  ", "nothing"),
            ..NotePatch::for_note(note.id.clone())
        })
        .unwrap();
    assert_eq!(blank.attached_target, None);
}

/// On the wire: a missing `attach` leaves the note alone, `null` detaches.
#[test]
fn a_patchs_attach_field_reads_missing_null_and_set_apart() {
    let missing: NotePatch = serde_json::from_str(r#"{"id":"n"}"#).unwrap();
    assert_eq!(missing.attach, None);
    let null: NotePatch = serde_json::from_str(r#"{"id":"n","attach":null}"#).unwrap();
    assert_eq!(null.attach, Some(None));
    let set: NotePatch = serde_json::from_str(
        r#"{"id":"n","attach":{"platform":"windows","target":"a.exe","label":"A"}}"#,
    )
    .unwrap();
    assert_eq!(set.attach, attach_to("a.exe", "A"));
}

#[test]
fn empty_trash_deletes_every_trashed_note_and_nothing_else() {
    let store = store();
    let keep = store.create_note(NoteDraft::simple("keep", "")).unwrap();
    let archived = store
        .create_note(NoteDraft::simple("archived", ""))
        .unwrap();
    store.archive_note(&archived.id).unwrap();
    for title in ["old", "just now"] {
        let note = store.create_note(NoteDraft::simple(title, "")).unwrap();
        store.trash_note(&note.id).unwrap();
    }

    assert_eq!(store.empty_trash().unwrap(), 2);
    let all = NoteFilter {
        state: NoteState::All,
        sort: NoteSort::TitleAsc,
        ..Default::default()
    };
    assert_eq!(
        titles(&store.list_notes(&all).unwrap()),
        vec!["archived", "keep"]
    );
    assert!(store.search("just", 10).unwrap().is_empty());
    assert_eq!(store.empty_trash().unwrap(), 0);
    let _ = keep;
}

#[test]
fn list_note_tags_returns_every_link_in_one_read() {
    let store = store();
    let a = store.create_note(NoteDraft::simple("a", "")).unwrap();
    let b = store.create_note(NoteDraft::simple("b", "")).unwrap();
    store
        .create_note(NoteDraft::simple("untagged", ""))
        .unwrap();
    store.upsert_tag(&tag("work")).unwrap();
    store.upsert_tag(&tag("home")).unwrap();
    store
        .set_note_tags(&a.id, &["tag-work".into(), "tag-home".into()])
        .unwrap();
    store.set_note_tags(&b.id, &["tag-home".into()]).unwrap();

    let mut links: Vec<(String, String)> = store
        .list_note_tags()
        .unwrap()
        .into_iter()
        .map(|l| (l.note_id, l.tag_id))
        .collect();
    links.sort();
    let mut expected = vec![
        (a.id.clone(), "tag-home".to_string()),
        (a.id.clone(), "tag-work".to_string()),
        (b.id.clone(), "tag-home".to_string()),
    ];
    expected.sort();
    assert_eq!(links, expected);
}

/// F1.2 split "pinned" from "keep on desktop". Pinning alone now only orders
/// a note; it must not put it on the desktop.
#[test]
fn a_pinned_note_is_not_on_the_desktop_unless_kept_there() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("pinned only", ""))
        .unwrap();
    store
        .update_note(NotePatch {
            pinned: Some(true),
            ..NotePatch::for_note(note.id)
        })
        .unwrap();

    let filter = NoteFilter {
        app_target: None,
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert!(store.list_notes(&filter).unwrap().is_empty());
}

#[test]
fn a_note_tagged_and_bound_to_the_foreground_app_matches_on_desktop_or_bound() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("editor note", ""))
        .unwrap();
    store.upsert_tag(&tag("work")).unwrap();
    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();
    store.upsert_tag(&app_tag("work", "code.exe")).unwrap();

    let filter = NoteFilter {
        app_target: Some("code.exe".into()),
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert_eq!(
        titles(&store.list_notes(&filter).unwrap()),
        vec!["editor note"]
    );
}

#[test]
fn a_note_tagged_but_not_bound_to_the_foreground_app_is_excluded_from_on_desktop_or_bound() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("browser note", ""))
        .unwrap();
    store.upsert_tag(&tag("browsing")).unwrap();
    store
        .set_note_tags(&note.id, &["tag-browsing".into()])
        .unwrap();
    // Bound to a different app entirely, and not pinned.
    store
        .upsert_tag(&app_tag("browsing", "chrome.exe"))
        .unwrap();

    let filter = NoteFilter {
        app_target: Some("code.exe".into()),
        on_desktop_or_bound: true,
        ..Default::default()
    };
    assert!(store.list_notes(&filter).unwrap().is_empty());
    assert_eq!(store.count_notes(&filter).unwrap(), 0);
}

#[test]
fn on_desktop_or_bound_false_applies_no_filtering_even_with_an_app_target_set() {
    // `on_desktop_or_bound` is what turns the rule on; `app_target` alone (its
    // old M3 meaning) no longer filters anything by itself.
    let store = store();
    let tagged = store.create_note(NoteDraft::simple("tagged", "")).unwrap();
    store
        .create_note(NoteDraft::simple("untagged", ""))
        .unwrap();
    store.upsert_tag(&tag("browsing")).unwrap();
    store
        .set_note_tags(&tagged.id, &["tag-browsing".into()])
        .unwrap();
    store
        .upsert_tag(&app_tag("browsing", "chrome.exe"))
        .unwrap();

    let filter = NoteFilter {
        app_target: Some("code.exe".into()),
        on_desktop_or_bound: false,
        ..Default::default()
    };
    let notes = store.list_notes(&filter).unwrap();
    let mut titles_seen = titles(&notes);
    titles_seen.sort();
    assert_eq!(titles_seen, vec!["tagged", "untagged"]);
}

#[test]
fn a_bulk_action_moves_every_selected_note_at_once() {
    let store = store();
    let ids: Vec<String> = ["a", "b", "c"]
        .iter()
        .map(|t| store.create_note(NoteDraft::simple(*t, "")).unwrap().id)
        .collect();

    assert_eq!(store.bulk_apply(&ids, BulkAction::Archive).unwrap(), 3);

    let archived = NoteFilter {
        state: NoteState::Archived,
        ..Default::default()
    };
    assert_eq!(store.count_notes(&archived).unwrap(), 3);
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 0);

    assert_eq!(store.bulk_apply(&ids, BulkAction::Unarchive).unwrap(), 3);
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 3);
}

#[test]
fn a_bulk_action_counts_only_the_notes_it_actually_changed() {
    let store = store();
    let already = store.create_note(NoteDraft::simple("already", "")).unwrap();
    let fresh = store.create_note(NoteDraft::simple("fresh", "")).unwrap();
    let archived = store.archive_note(&already.id).unwrap();

    // "Archive all" over a half-archived selection is the normal case, not an
    // edge one. The ghost id is a selection that went stale between the user
    // ticking the row and pressing the button.
    let ids = vec![already.id.clone(), fresh.id.clone(), "ghost".to_string()];
    assert_eq!(store.bulk_apply(&ids, BulkAction::Archive).unwrap(), 1);

    // The already-archived note must come out untouched: rewriting it would
    // bump its version vector for no change, manufacturing a sync conflict out
    // of nothing.
    let reread = store.get_note(&already.id).unwrap().unwrap();
    assert_eq!(reread.version_vector, archived.version_vector);
    assert_eq!(reread.updated_at, archived.updated_at);
}

#[test]
fn bulk_pinning_and_trashing_work_the_same_way_as_the_single_note_calls() {
    let store = store();
    let ids: Vec<String> = ["a", "b"]
        .iter()
        .map(|t| store.create_note(NoteDraft::simple(*t, "")).unwrap().id)
        .collect();

    assert_eq!(store.bulk_apply(&ids, BulkAction::Pin).unwrap(), 2);
    let pinned_only = NoteFilter {
        pinned_only: true,
        ..Default::default()
    };
    assert_eq!(store.count_notes(&pinned_only).unwrap(), 2);

    assert_eq!(store.bulk_apply(&ids, BulkAction::Unpin).unwrap(), 2);
    assert_eq!(store.count_notes(&pinned_only).unwrap(), 0);

    assert_eq!(store.bulk_apply(&ids, BulkAction::Trash).unwrap(), 2);
    assert_eq!(store.bulk_apply(&ids, BulkAction::Restore).unwrap(), 2);
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 2);
}

#[test]
fn a_bulk_delete_is_final_and_clears_the_search_index() {
    let store = store();
    let doomed = store
        .create_note(NoteDraft::simple("Ephemeral", "vanishing text"))
        .unwrap();
    let kept = store
        .create_note(NoteDraft::simple("Kept", "staying"))
        .unwrap();

    assert_eq!(
        store
            .bulk_apply(&[doomed.id.clone(), "ghost".into()], BulkAction::Delete)
            .unwrap(),
        1,
        "a stale id in the selection must not fail the batch"
    );

    assert!(store.get_note(&doomed.id).unwrap().is_none());
    assert!(store.get_note(&kept.id).unwrap().is_some());
    assert_eq!(store.search("vanishing", 10).unwrap().len(), 0);
    assert_eq!(store.search("staying", 10).unwrap().len(), 1);
}

#[test]
fn an_empty_bulk_selection_is_a_no_op_rather_than_an_error() {
    let store = store();
    store.create_note(NoteDraft::simple("safe", "")).unwrap();

    assert_eq!(store.bulk_apply(&[], BulkAction::Delete).unwrap(), 0);
    assert_eq!(store.count_notes(&NoteFilter::default()).unwrap(), 1);
}

#[test]
fn the_scheduled_purge_applies_the_retention_window_rather_than_purging_now() {
    let store = store();
    let note = store.create_note(NoteDraft::simple("recent", "")).unwrap();
    store.trash_note(&note.id).unwrap();

    // A purge using `now` as its cutoff would empty the trash the instant
    // anything landed in it. That is the failure this guards against.
    assert_eq!(store.purge_expired_trash().unwrap(), 0);
    assert!(store.get_note(&note.id).unwrap().is_some());
}

// ---------------------------------------------------------------------------
// Overlay position and device-local settings
// ---------------------------------------------------------------------------

#[test]
fn a_new_note_has_no_overlay_position_until_it_is_moved() {
    // "Never placed" and "placed at the origin" have to be distinguishable, or
    // the overlay cannot tell a note it should auto-tile from one the user
    // deliberately dragged to the top-left corner.
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();

    assert_eq!(note.overlay_x, None);
    assert_eq!(note.overlay_y, None);
}

#[test]
fn an_overlay_position_survives_a_reopen_of_the_database() {
    let dir = std::env::temp_dir().join(format!("pinlo-overlay-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pinlo.db");
    let _ = std::fs::remove_file(&path);

    let id = {
        let store = SqliteStore::open(&path).unwrap();
        let note = store.create_note(NoteDraft::simple("Pinned", "")).unwrap();
        // Negative coordinates: a monitor to the left of the primary, which is
        // the arrangement the M0 spike was measured on.
        store
            .update_note(NotePatch::move_on_overlay(&note.id, -2400, -300))
            .unwrap();
        note.id
    };

    let reopened = SqliteStore::open(&path).unwrap();
    let note = reopened.get_note(&id).unwrap().expect("note survives");
    assert_eq!((note.overlay_x, note.overlay_y), (Some(-2400), Some(-300)));

    let _ = std::fs::remove_file(&path);
}

#[test]
fn moving_a_note_on_the_overlay_does_not_touch_its_content() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", "milk"))
        .unwrap();

    let moved = store
        .update_note(NotePatch::move_on_overlay(&note.id, 480, 260))
        .unwrap();

    assert_eq!(moved.title, "Groceries");
    assert_eq!(moved.body_md, "milk");
    assert_eq!((moved.overlay_x, moved.overlay_y), (Some(480), Some(260)));
}

#[test]
fn editing_a_note_leaves_where_it_sits_on_the_overlay_alone() {
    // The editor sends a patch with no position in it on every keystroke. If
    // an absent position meant "unplaced", typing would throw the note back
    // into the auto-tiled grid mid-sentence.
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    store
        .update_note(NotePatch::move_on_overlay(&note.id, 480, 260))
        .unwrap();

    let mut patch = NotePatch::for_note(&note.id);
    patch.body_md = Some("milk".into());
    let edited = store.update_note(patch).unwrap();

    assert_eq!((edited.overlay_x, edited.overlay_y), (Some(480), Some(260)));
}

#[test]
fn a_fresh_note_has_no_overlay_size_until_resized() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    assert_eq!((note.overlay_w, note.overlay_h), (None, None));
}

#[test]
fn resizing_a_note_in_focus_mode_does_not_touch_its_content_or_position() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", "milk"))
        .unwrap();
    store
        .update_note(NotePatch::move_on_overlay(&note.id, 480, 260))
        .unwrap();

    let resized = store
        .update_note(NotePatch::resize_on_overlay(&note.id, 360, 300))
        .unwrap();

    assert_eq!(resized.title, "Groceries");
    assert_eq!(resized.body_md, "milk");
    assert_eq!(
        (resized.overlay_x, resized.overlay_y),
        (Some(480), Some(260))
    );
    assert_eq!(
        (resized.overlay_w, resized.overlay_h),
        (Some(360), Some(300))
    );
}

#[test]
fn an_overlay_size_survives_a_reopen_of_the_database() {
    let dir = std::env::temp_dir().join(format!("pinlo-overlay-size-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pinlo.db");
    let _ = std::fs::remove_file(&path);

    let id = {
        let store = SqliteStore::open(&path).unwrap();
        let note = store.create_note(NoteDraft::simple("Resized", "")).unwrap();
        store
            .update_note(NotePatch::resize_on_overlay(&note.id, 400, 320))
            .unwrap();
        note.id
    };

    let reopened = SqliteStore::open(&path).unwrap();
    let note = reopened.get_note(&id).unwrap().expect("note survives");
    assert_eq!((note.overlay_w, note.overlay_h), (Some(400), Some(320)));

    let _ = std::fs::remove_file(&path);
}

/// F1.9 (migration V17): which picture an open card shows,
/// and whether it shows the text instead. The first picture and the pictures
/// until set; another edit leaves both as they were.
#[test]
fn an_open_card_remembers_its_picture_and_whether_it_shows_text() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Mood board", ""))
        .unwrap();
    assert_eq!(note.overlay_picture, 0, "the first picture");
    assert!(!note.overlay_text, "pictures, not text");

    let set = store
        .update_note(NotePatch {
            overlay_picture: Some(2),
            overlay_text: Some(true),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
    assert_eq!((set.overlay_picture, set.overlay_text), (2, true));
    let read = store.get_note(&note.id).unwrap().unwrap();
    assert_eq!((read.overlay_picture, read.overlay_text), (2, true));
    let mut patch = NotePatch::for_note(&note.id);
    patch.title = Some("Mood board 2".into());
    let edited = store.update_note(patch).unwrap();
    assert_eq!((edited.overlay_picture, edited.overlay_text), (2, true));
    // Never below the first picture.
    let floored = store
        .update_note(NotePatch {
            overlay_picture: Some(-3),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
    assert_eq!(floored.overlay_picture, 0);
}

/// F1.8 (migration V16): an open card can stay at full
/// strength while the user types. Off for every note until set; another edit
/// leaves it as it was.
#[test]
fn an_open_card_can_stay_at_full_strength() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Recipe", "flour, eggs"))
        .unwrap();
    assert!(!note.overlay_full, "a new note fades with the rest");

    let full = store
        .update_note(NotePatch {
            overlay_full: Some(true),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
    assert!(full.overlay_full);
    assert!(store.get_note(&note.id).unwrap().unwrap().overlay_full);
    let mut patch = NotePatch::for_note(&note.id);
    patch.body_md = Some("flour, eggs, milk".into());
    assert!(store.update_note(patch).unwrap().overlay_full);

    let faded = store
        .update_note(NotePatch {
            overlay_full: Some(false),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
    assert!(!faded.overlay_full);
}

#[test]
fn a_note_kept_open_on_the_desktop_stays_open_until_shrunk() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", "milk"))
        .unwrap();
    assert!(!note.overlay_open, "a new note is a square");

    let open = store
        .update_note(NotePatch {
            overlay_open: Some(true),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
    assert!(open.overlay_open);
    assert!(store.get_note(&note.id).unwrap().unwrap().overlay_open);
    // Another edit leaves it open.
    let mut patch = NotePatch::for_note(&note.id);
    patch.body_md = Some("milk, eggs".into());
    assert!(store.update_note(patch).unwrap().overlay_open);

    let shrunk = store
        .update_note(NotePatch {
            overlay_open: Some(false),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
    assert!(!shrunk.overlay_open);
}

#[test]
fn a_setting_round_trips_and_overwrites_rather_than_duplicating() {
    let store = store();
    assert_eq!(store.get_setting("drawer.anchors").unwrap(), None);

    store.set_setting("drawer.anchors", "{}").unwrap();
    store
        .set_setting("drawer.anchors", r#"{"DISPLAY1":"left"}"#)
        .unwrap();

    assert_eq!(
        store.get_setting("drawer.anchors").unwrap().as_deref(),
        Some(r#"{"DISPLAY1":"left"}"#)
    );
}

#[test]
fn an_unset_setting_reads_as_none_rather_than_an_error() {
    // Every surface falls back to a default on None; an error here would mean
    // a first run has to be special-cased in each of them.
    assert_eq!(store().get_setting("never.written").unwrap(), None);
}

#[test]
fn settings_survive_a_reopen_and_are_not_sync_meta() {
    let dir = std::env::temp_dir().join(format!("pinlo-settings-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pinlo.db");
    let _ = std::fs::remove_file(&path);

    {
        let store = SqliteStore::open(&path).unwrap();
        store
            .set_setting(pinlo_core::store::settings::OVERLAY_VISIBLE, "false")
            .unwrap();
    }

    let reopened = SqliteStore::open(&path).unwrap();
    assert_eq!(
        reopened
            .get_setting(pinlo_core::store::settings::OVERLAY_VISIBLE)
            .unwrap()
            .as_deref(),
        Some("false")
    );

    let _ = std::fs::remove_file(&path);
}

#[test]
fn a_v1_database_gains_the_m2_columns_without_losing_its_notes() {
    // The migration list is append-only and this is the first time it has had
    // a second entry, so the upgrade path itself is worth a test.
    let dir = std::env::temp_dir().join(format!("pinlo-migrate-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pinlo.db");
    let _ = std::fs::remove_file(&path);

    let id = {
        let store = SqliteStore::open(&path).unwrap();
        store
            .create_note(NoteDraft::simple("Older note", "written before M2"))
            .unwrap()
            .id
    };

    // Reopening runs migrate() again; it must be a no-op rather than a second
    // ALTER TABLE, which SQLite would reject.
    let reopened = SqliteStore::open(&path).unwrap();
    let note = reopened.get_note(&id).unwrap().expect("note survives");
    assert_eq!(note.body_md, "written before M2");
    assert_eq!(note.overlay_x, None, "existing notes are simply unplaced");

    let _ = std::fs::remove_file(&path);
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

fn note(store: &TestStore) -> Note {
    store
        .create_note(NoteDraft::simple("Reminded", ""))
        .unwrap()
}

#[test]
fn a_clock_reminder_round_trips() {
    let store = store();
    let n = note(&store);

    let created = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    let loaded = store
        .get_reminder(&created.id)
        .unwrap()
        .expect("reminder exists");

    assert_eq!(loaded, created);
    assert_eq!(loaded.note_id, n.id);
    assert_eq!(loaded.fire_at, 1_000);
    assert_eq!(loaded.dtstart, 1_000, "dtstart mirrors fire_at at creation");
    assert_eq!(loaded.rrule, None);
    assert_eq!(loaded.snooze_until, None);
    assert_eq!(loaded.state, ReminderState::Pending);
}

#[test]
fn a_calendar_reminder_needs_an_rrule() {
    let store = store();
    let n = note(&store);

    let draft = ReminderDraft {
        kind: ReminderKind::Calendar,
        fire_at: 1_000,
        rrule: None,
        alert: None,
    };
    assert!(store.create_reminder(&n.id, draft).is_err());
}

#[test]
fn an_invalid_rrule_is_rejected_at_creation_rather_than_at_the_next_fire() {
    let store = store();
    let n = note(&store);

    let draft = calendar_draft(1_000, "FREQ=NOT_A_FREQUENCY");
    assert!(store.create_reminder(&n.id, draft).is_err());
}

#[test]
fn missing_reminders_read_as_none_not_an_error() {
    assert!(store().get_reminder("nope").unwrap().is_none());
}

#[test]
fn list_reminders_for_note_only_returns_that_notes_reminders() {
    let store = store();
    let a = note(&store);
    let b = note(&store);

    store.create_reminder(&a.id, clock_draft(1_000)).unwrap();
    store.create_reminder(&a.id, clock_draft(2_000)).unwrap();
    store.create_reminder(&b.id, clock_draft(3_000)).unwrap();

    let for_a = store.list_reminders_for_note(&a.id).unwrap();
    assert_eq!(for_a.len(), 2);
    assert!(for_a.iter().all(|r| r.note_id == a.id));
}

#[test]
fn list_reminders_for_note_orders_by_effective_due_time() {
    let store = store();
    let n = note(&store);

    let later = store.create_reminder(&n.id, clock_draft(5_000)).unwrap();
    let sooner = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    let list = store.list_reminders_for_note(&n.id).unwrap();
    assert_eq!(list, vec![sooner, later]);
}

#[test]
fn list_due_reminders_only_returns_what_has_passed() {
    let store = store();
    let n = note(&store);

    let due = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.create_reminder(&n.id, clock_draft(9_000)).unwrap();

    let result = store.list_due_reminders(5_000).unwrap();
    assert_eq!(result, vec![due]);
}

#[test]
fn list_due_reminders_excludes_completed_ones() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    store.complete_reminder(&r.id).unwrap();

    assert!(store.list_due_reminders(5_000).unwrap().is_empty());
}

#[test]
fn a_snoozed_reminder_becomes_due_at_the_snooze_time_not_the_original() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    // Already past fire_at, but snoozed forward — must not be due yet.
    let snoozed = store.snooze_reminder(&r.id, 10_000).unwrap();
    assert_eq!(snoozed.state, ReminderState::Snoozed);
    assert_eq!(snoozed.snooze_until, Some(10_000));
    assert!(store.list_due_reminders(5_000).unwrap().is_empty());

    let due = store.list_due_reminders(10_000).unwrap();
    assert_eq!(due, vec![snoozed]);
}

#[test]
fn next_reminder_due_at_is_the_soonest_not_completed_reminder() {
    let store = store();
    let n = note(&store);

    assert_eq!(store.next_reminder_due_at().unwrap(), None);

    store.create_reminder(&n.id, clock_draft(5_000)).unwrap();
    let sooner = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    assert_eq!(store.next_reminder_due_at().unwrap(), Some(1_000));

    // A snooze on the soonest one moves the sleep target, not just its own field.
    store.snooze_reminder(&sooner.id, 2_000).unwrap();
    assert_eq!(store.next_reminder_due_at().unwrap(), Some(2_000));
}

#[test]
fn next_reminder_due_at_ignores_completed_reminders() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.complete_reminder(&r.id).unwrap();

    assert_eq!(store.next_reminder_due_at().unwrap(), None);
}

#[test]
fn firing_a_clock_reminder_completes_it() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    let fired = store.fire_reminder(&r.id, 1_000).unwrap().unwrap();
    assert_eq!(fired.state, ReminderState::Completed);
    assert_eq!(
        fired.fire_at, 1_000,
        "a one-shot reminder does not get a new fire time"
    );
}

#[test]
fn firing_a_recurring_reminder_reschedules_it_and_clears_any_snooze() {
    let store = store();
    let n = note(&store);
    let dtstart = 1_735_707_600_000; // an arbitrary anchor
    let r = store
        .create_reminder(&n.id, calendar_draft(dtstart, "FREQ=DAILY"))
        .unwrap();
    store.snooze_reminder(&r.id, dtstart + 500).unwrap();

    let fired = store.fire_reminder(&r.id, dtstart).unwrap().unwrap();

    assert_eq!(fired.state, ReminderState::Pending);
    assert_eq!(fired.snooze_until, None);
    assert!(
        fired.fire_at > dtstart,
        "the next occurrence must move forward"
    );
    assert_eq!(fired.dtstart, dtstart, "the anchor itself never moves");
}

#[test]
fn firing_a_recurring_reminder_whose_rule_has_run_out_completes_it() {
    let store = store();
    let n = note(&store);
    let dtstart = 1_735_707_600_000;
    let r = store
        .create_reminder(&n.id, calendar_draft(dtstart, "FREQ=DAILY;COUNT=1"))
        .unwrap();

    let fired = store.fire_reminder(&r.id, dtstart).unwrap().unwrap();
    assert_eq!(fired.state, ReminderState::Completed);
}

#[test]
fn firing_a_reminder_that_was_deleted_in_the_meantime_is_not_an_error() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.delete_reminder(&r.id).unwrap();

    assert_eq!(store.fire_reminder(&r.id, 1_000).unwrap(), None);
}

#[test]
fn updating_a_reminder_replaces_it_and_resets_snooze_and_state() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.snooze_reminder(&r.id, 5_000).unwrap();

    let updated = store.update_reminder(&r.id, clock_draft(9_000)).unwrap();

    assert_eq!(updated.fire_at, 9_000);
    assert_eq!(updated.snooze_until, None);
    assert_eq!(updated.state, ReminderState::Pending);
}

#[test]
fn updating_a_missing_reminder_is_an_error() {
    assert!(store().update_reminder("nope", clock_draft(1_000)).is_err());
}

#[test]
fn completing_a_reminder_clears_an_active_snooze_too() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.snooze_reminder(&r.id, 5_000).unwrap();

    let completed = store.complete_reminder(&r.id).unwrap();
    assert_eq!(completed.state, ReminderState::Completed);
    assert_eq!(completed.snooze_until, None);
}

#[test]
fn deleting_a_reminder_removes_it() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    store.delete_reminder(&r.id).unwrap();
    assert!(store.get_reminder(&r.id).unwrap().is_none());
}

#[test]
fn deleting_a_missing_reminder_is_an_error() {
    assert!(store().delete_reminder("nope").is_err());
}

#[test]
fn deleting_a_note_cascades_onto_its_reminders() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    store.delete_note(&n.id).unwrap();
    assert!(store.get_reminder(&r.id).unwrap().is_none());
}

/// Every way of deleting a note for good takes its reminders and
/// tag links with it — the IndexedDB store kept them, so a deleted note's
/// reminders still listed and rang in the web build.
#[test]
fn every_delete_path_takes_the_notes_reminders_and_tag_links() {
    let store = store();
    let t = store.upsert_tag(&tag("errands")).unwrap();
    let mut doomed = Vec::new();
    for _ in 0..3 {
        let n = note(&store);
        let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
        store
            .set_note_tags(&n.id, std::slice::from_ref(&t.id))
            .unwrap();
        store.trash_note(&n.id).unwrap();
        doomed.push((n.id, r.id));
    }
    let kept = note(&store);
    let kept_reminder = store.create_reminder(&kept.id, clock_draft(2_000)).unwrap();
    store
        .set_note_tags(&kept.id, std::slice::from_ref(&t.id))
        .unwrap();

    store.delete_note(&doomed[0].0).unwrap();
    store
        .bulk_apply(&[doomed[1].0.clone()], BulkAction::Delete)
        .unwrap();
    store.empty_trash().unwrap();

    for (note_id, reminder_id) in &doomed {
        assert!(store.get_reminder(reminder_id).unwrap().is_none());
        assert!(store.list_reminders_for_note(note_id).unwrap().is_empty());
    }
    assert_eq!(
        store.list_upcoming_reminders(10).unwrap(),
        vec![kept_reminder]
    );
    let links: Vec<String> = store
        .list_note_tags()
        .unwrap()
        .into_iter()
        .map(|link| link.note_id)
        .collect();
    assert_eq!(links, vec![kept.id]);
}

#[test]
fn list_upcoming_reminders_excludes_completed_and_respects_the_limit() {
    let store = store();
    let n = note(&store);

    let a = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    let b = store.create_reminder(&n.id, clock_draft(2_000)).unwrap();
    let c = store.create_reminder(&n.id, clock_draft(3_000)).unwrap();
    store.complete_reminder(&c.id).unwrap();

    let upcoming = store.list_upcoming_reminders(10).unwrap();
    assert_eq!(upcoming, vec![a.clone(), b.clone()]);

    let limited = store.list_upcoming_reminders(1).unwrap();
    assert_eq!(limited, vec![a]);
}

// ---------------------------------------------------------------------------
// PIN note lock
// ---------------------------------------------------------------------------

#[test]
fn no_pin_is_set_on_a_fresh_store() {
    let store = store();
    assert!(!store.has_pin().unwrap());
}

#[test]
fn a_set_pin_can_be_checked_and_reports_has_pin() {
    let store = store();
    store.set_pin("1234").unwrap();

    assert!(store.has_pin().unwrap());
    assert!(store.check_pin("1234").unwrap());
    assert!(!store.check_pin("0000").unwrap());
}

#[test]
fn checking_a_pin_that_was_never_set_is_an_error_not_a_false() {
    // Distinct from "wrong PIN" on purpose: a caller that folded the two
    // together could turn "nothing configured" into an accidental unlock.
    let store = store();
    assert!(matches!(
        store.check_pin("anything"),
        Err(pinlo_core::Error::NoPinSet)
    ));
}

/// Setting a PIN again used to replace the old one with
/// no check of it, which removed its protection without the current PIN.
/// It is refused; changing a PIN is clear-with-the-current-one, then set.
#[test]
fn setting_a_pin_again_is_refused_and_keeps_the_old_one() {
    let store = store();
    store.set_pin("1111").unwrap();
    assert!(matches!(
        store.set_pin("2222"),
        Err(pinlo_core::Error::Invalid(_))
    ));

    assert!(store.check_pin("1111").unwrap());
    assert!(!store.check_pin("2222").unwrap());

    store.clear_pin("1111").unwrap();
    store.set_pin("2222").unwrap();
    assert!(store.check_pin("2222").unwrap());
}

#[test]
fn clearing_a_pin_requires_the_current_pin() {
    let store = store();
    store.set_pin("1234").unwrap();

    assert!(matches!(
        store.clear_pin("0000"),
        Err(pinlo_core::Error::WrongPin)
    ));
    assert!(
        store.has_pin().unwrap(),
        "a failed clear must not remove it"
    );

    store.clear_pin("1234").unwrap();
    assert!(!store.has_pin().unwrap());
}

/// Remove PIN used to leave every locked note flagged,
/// and with no PIN to check against, none of them could be opened again until
/// a new PIN was set. The current PIN proves ownership, so removing it
/// unlocks them. `locked` is device-local: no note is dated or
/// versioned by it.
#[test]
fn removing_the_pin_unlocks_every_locked_note_without_dating_it() {
    let store = store();
    let bank = store
        .create_note(NoteDraft::simple("Bank", "12-34-56"))
        .unwrap();
    let diary = store
        .create_note(NoteDraft::simple("Diary", "dear"))
        .unwrap();
    store.set_pin("1234").unwrap();
    for id in [&bank.id, &diary.id] {
        store
            .update_note(NotePatch {
                locked: Some(true),
                ..NotePatch::for_note(id)
            })
            .unwrap();
    }
    store.archive_note(&diary.id).unwrap();
    let before = store.get_note(&bank.id).unwrap().unwrap();

    assert!(matches!(
        store.clear_pin("0000"),
        Err(pinlo_core::Error::WrongPin)
    ));
    assert!(
        store.get_note(&bank.id).unwrap().unwrap().locked,
        "a wrong PIN unlocks nothing"
    );

    store.clear_pin("1234").unwrap();
    let after = store.get_note(&bank.id).unwrap().unwrap();
    assert!(!after.locked);
    assert_eq!(after.updated_at, before.updated_at, "not dated");
    assert_eq!(after.version_vector, before.version_vector, "not versioned");
    assert!(
        !store.get_note(&diary.id).unwrap().unwrap().locked,
        "an archived note too"
    );
}

/// A note can still be flagged locked with no PIN in the store (a
/// database from before the fix). Opening the store unlocks it, since there
/// is no PIN left that could ever open it. With a PIN set, it stays locked.
#[test]
fn a_note_locked_with_no_pin_is_unlocked_when_the_store_opens() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("pinlo.db");
    let stranded = {
        let s = SqliteStore::open(&path).unwrap();
        let note = s.create_note(NoteDraft::simple("Old", "x")).unwrap();
        s.update_note(NotePatch {
            locked: Some(true),
            ..NotePatch::for_note(&note.id)
        })
        .unwrap();
        note.id
    };
    let s = SqliteStore::open(&path).unwrap();
    assert!(!s.get_note(&stranded).unwrap().unwrap().locked);

    s.set_pin("1234").unwrap();
    s.update_note(NotePatch {
        locked: Some(true),
        ..NotePatch::for_note(&stranded)
    })
    .unwrap();
    drop(s);
    let s = SqliteStore::open(&path).unwrap();
    assert!(
        s.get_note(&stranded).unwrap().unwrap().locked,
        "with a PIN set it stays locked"
    );
}

/// A tag change alone neither dated nor
/// versioned a note, so folder sync never carried it to a peer. It is a
/// synced setting that is not an edit: versioned, not dated. The same tags
/// again change nothing.
#[test]
fn a_tag_change_is_versioned_but_not_dated() {
    let store = store();
    store.upsert_tag(&tag("work")).unwrap();
    let note = store.create_note(NoteDraft::simple("Plan", "x")).unwrap();
    let before = store.get_note(&note.id).unwrap().unwrap();

    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();
    let tagged = store.get_note(&note.id).unwrap().unwrap();
    assert_eq!(
        tagged.version_vector.compare(&before.version_vector),
        VersionOrder::Ahead
    );
    assert_eq!(tagged.updated_at, before.updated_at, "not dated");

    store.set_note_tags(&note.id, &["tag-work".into()]).unwrap();
    let again = store.get_note(&note.id).unwrap().unwrap();
    assert_eq!(
        again.version_vector, tagged.version_vector,
        "no change, no bump"
    );
}

/// Renaming a tag changes the name every note's file carries, and
/// deleting one takes it off its notes, so both version the notes that carry
/// it. A note without the tag is left alone.
#[test]
fn renaming_or_deleting_a_tag_versions_the_notes_that_carry_it() {
    let store = store();
    store.upsert_tag(&tag("work")).unwrap();
    let tagged = store.create_note(NoteDraft::simple("Tagged", "x")).unwrap();
    let plain = store.create_note(NoteDraft::simple("Plain", "x")).unwrap();
    store
        .set_note_tags(&tagged.id, &["tag-work".into()])
        .unwrap();
    let v0 = store.get_note(&tagged.id).unwrap().unwrap().version_vector;
    let p0 = store.get_note(&plain.id).unwrap().unwrap();

    let mut renamed = tag("work");
    renamed.name = "office".into();
    store.upsert_tag(&renamed).unwrap();
    let v1 = store.get_note(&tagged.id).unwrap().unwrap().version_vector;
    assert_eq!(v1.compare(&v0), VersionOrder::Ahead, "a rename versions it");

    let mut recoloured = renamed.clone();
    recoloured.color = "#000000".into();
    store.upsert_tag(&recoloured).unwrap();
    let v2 = store.get_note(&tagged.id).unwrap().unwrap().version_vector;
    assert_eq!(v2, v1, "a colour isn't in the file: no bump");

    store.delete_tag("tag-work").unwrap();
    let after = store.get_note(&tagged.id).unwrap().unwrap();
    assert_eq!(after.version_vector.compare(&v2), VersionOrder::Ahead);
    assert_eq!(after.updated_at, tagged.updated_at, "not dated");
    assert_eq!(
        store.get_note(&plain.id).unwrap().unwrap().version_vector,
        p0.version_vector
    );
}

#[test]
fn two_stores_hash_the_same_pin_differently() {
    // Argon2 salts each hash independently — this is what stops two users
    // (or a shared example database) with the same PIN from having
    // identical rows an attacker could recognise at a glance.
    let a = store();
    let b = store();
    a.set_pin("1234").unwrap();
    b.set_pin("1234").unwrap();

    let hash_a = a
        .get_setting(pinlo_core::store::settings::PIN_HASH)
        .unwrap();
    let hash_b = b
        .get_setting(pinlo_core::store::settings::PIN_HASH)
        .unwrap();
    assert_ne!(hash_a, hash_b);
}

// ---------------------------------------------------------------------------
// Sync state
// ---------------------------------------------------------------------------

#[test]
fn sync_state_is_absent_until_set() {
    let store = store();
    let n = note(&store);
    assert!(store.get_sync_state(&n.id).unwrap().is_none());
}

#[test]
fn sync_state_round_trips_and_overwrites_rather_than_duplicating() {
    let store = store();
    let n = note(&store);

    let mut vector = pinlo_core::VersionVector::default();
    vector.bump(store.device_id());

    store
        .set_sync_state(&pinlo_core::model::SyncState {
            note_id: n.id.clone(),
            file_name: "reminded-abc12345.md".to_string(),
            synced_vector: vector.clone(),
        })
        .unwrap();

    let read_back = store.get_sync_state(&n.id).unwrap().unwrap();
    assert_eq!(read_back.file_name, "reminded-abc12345.md");
    assert_eq!(read_back.synced_vector, vector);

    // Renaming re-sets the same row rather than adding a second one.
    store
        .set_sync_state(&pinlo_core::model::SyncState {
            note_id: n.id.clone(),
            file_name: "renamed-abc12345.md".to_string(),
            synced_vector: vector,
        })
        .unwrap();
    assert_eq!(
        store.get_sync_state(&n.id).unwrap().unwrap().file_name,
        "renamed-abc12345.md"
    );
}

#[test]
fn deleting_sync_state_removes_it() {
    let store = store();
    let n = note(&store);
    store
        .set_sync_state(&pinlo_core::model::SyncState {
            note_id: n.id.clone(),
            file_name: "reminded-abc12345.md".to_string(),
            synced_vector: Default::default(),
        })
        .unwrap();

    store.delete_sync_state(&n.id).unwrap();
    assert!(store.get_sync_state(&n.id).unwrap().is_none());
}

#[test]
fn deleting_a_note_cascades_onto_its_sync_state() {
    let store = store();
    let n = note(&store);
    store
        .set_sync_state(&pinlo_core::model::SyncState {
            note_id: n.id.clone(),
            file_name: "reminded-abc12345.md".to_string(),
            synced_vector: Default::default(),
        })
        .unwrap();

    store.delete_note(&n.id).unwrap();
    assert!(store.get_sync_state(&n.id).unwrap().is_none());
}

#[test]
fn list_syncable_notes_excludes_trash_but_keeps_archived() {
    let store = store();
    let active = note(&store);
    let archived = note(&store);
    let trashed = note(&store);
    store.archive_note(&archived.id).unwrap();
    store.trash_note(&trashed.id).unwrap();

    let ids: Vec<_> = store
        .list_syncable_notes()
        .unwrap()
        .into_iter()
        .map(|n| n.id)
        .collect();
    assert!(ids.contains(&active.id));
    assert!(ids.contains(&archived.id));
    assert!(!ids.contains(&trashed.id));
}

#[test]
fn apply_synced_note_writes_the_note_exactly_as_given_without_bumping_the_vector() {
    let store = store();
    let n = note(&store);

    let mut incoming = n.clone();
    incoming.title = "From a peer".to_string();
    let mut their_vector = pinlo_core::VersionVector::default();
    their_vector.bump("their-device");
    their_vector.bump("their-device");
    incoming.version_vector = their_vector.clone();

    store.apply_synced_note(incoming).unwrap();

    let reloaded = store.get_note(&n.id).unwrap().unwrap();
    assert_eq!(reloaded.title, "From a peer");
    assert_eq!(
        reloaded.version_vector, their_vector,
        "apply_synced_note must not bump this device's own counter"
    );
}

// ---------------------------------------------------------------------------
// Alerts, ringing, missed, the writing log, opened_at
// ---------------------------------------------------------------------------

use pinlo_core::model::{local_day, now_ms, AlertSettings, ReminderAlert, RING_CAP_MS};
use pinlo_core::store::settings as keys;

#[test]
fn a_new_reminder_rings_with_chime_and_a_ten_minute_snooze_by_default() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    assert_eq!(r.alert, ReminderAlert::Alarm);
    assert_eq!(r.sound, "chime");
    assert_eq!(r.snooze_minutes, 10);
}

#[test]
fn saved_defaults_apply_to_the_next_reminder() {
    let store = store();
    let n = note(&store);
    store
        .set_setting(keys::REMINDER_ALERT, "notification")
        .unwrap();
    store.set_setting(keys::REMINDER_SOUND, "birdsong").unwrap();
    store
        .set_setting(keys::REMINDER_SNOOZE_MINUTES, "5")
        .unwrap();

    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    assert_eq!(r.alert, ReminderAlert::Notification);
    assert_eq!(r.sound, "birdsong");
    assert_eq!(r.snooze_minutes, 5);
}

#[test]
fn a_garbled_default_falls_back_rather_than_failing_the_create() {
    let store = store();
    let n = note(&store);
    store
        .set_setting(keys::REMINDER_SNOOZE_MINUTES, "lots")
        .unwrap();
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    assert_eq!(r.snooze_minutes, 10);
}

#[test]
fn editing_a_reminders_time_keeps_its_alert() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store
        .set_reminder_alert(
            &r.id,
            AlertSettings {
                alert: ReminderAlert::Alarm,
                sound: "bell".into(),
                snooze_minutes: 30,
            },
        )
        .unwrap();

    let edited = store.update_reminder(&r.id, clock_draft(5_000)).unwrap();
    assert_eq!(edited.fire_at, 5_000);
    assert_eq!(edited.sound, "bell");
    assert_eq!(edited.snooze_minutes, 30);
}

#[test]
fn an_alarm_rings_is_snoozed_by_its_own_length_and_rings_again() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    let tick = store.tick_reminders(1_000).unwrap();
    assert_eq!(tick.started_ringing.len(), 1);
    assert_eq!(tick.ringing.len(), 1);
    assert!(
        store.list_due_reminders(2_000).unwrap().is_empty(),
        "a ringing alarm is not due again"
    );
    assert_eq!(
        store.next_reminder_due_at().unwrap(),
        Some(1_000 + RING_CAP_MS),
        "the scheduler wakes when the ring cap runs out"
    );

    let snoozed = store.snooze_reminder_for(&r.id, None, 2_000).unwrap();
    assert_eq!(snoozed.ringing_since, None);
    assert_eq!(snoozed.effective_due_at(), 2_000 + 10 * 60_000);

    let rang_again = store.tick_reminders(2_000 + 10 * 60_000).unwrap();
    assert_eq!(rang_again.started_ringing.len(), 1);

    let dismissed = store.dismiss_reminder(&r.id, 2_000 + 11 * 60_000).unwrap();
    assert_eq!(dismissed.state, ReminderState::Completed);
    assert!(store.list_upcoming_reminders(10).unwrap().is_empty());
}

#[test]
fn an_alarm_left_ringing_past_the_cap_is_listed_as_missed_until_dismissed() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.tick_reminders(1_000).unwrap();
    let tick = store.tick_reminders(1_000 + RING_CAP_MS).unwrap();
    assert_eq!(tick.became_missed.len(), 1);
    assert!(tick.ringing.is_empty());

    let listed = store.list_upcoming_reminders(10).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].missed_at, Some(1_000));
    assert_eq!(store.next_reminder_due_at().unwrap(), None);

    store
        .dismiss_reminder(&r.id, 1_000 + RING_CAP_MS + 1)
        .unwrap();
    assert!(store.list_upcoming_reminders(10).unwrap().is_empty());
}

#[test]
fn a_notification_reminder_still_just_fires() {
    let store = store();
    let n = note(&store);
    store
        .set_setting(keys::REMINDER_ALERT, "notification")
        .unwrap();
    store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    let tick = store.tick_reminders(1_000).unwrap();
    assert_eq!(tick.notified.len(), 1);
    assert!(tick.started_ringing.is_empty());
    assert!(store.list_upcoming_reminders(10).unwrap().is_empty());
}

#[test]
fn at_launch_what_came_due_while_closed_is_missed_not_rung() {
    let store = store();
    let n = note(&store);
    store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.create_reminder(&n.id, clock_draft(90_000)).unwrap();

    let missed = store.miss_overdue_reminders(50_000).unwrap();
    assert_eq!(missed.len(), 1);
    assert_eq!(missed[0].missed_at, Some(1_000));
    let tick = store.tick_reminders(50_000).unwrap();
    assert!(!tick.changed(), "nothing left to ring late");
}

#[test]
fn a_missed_daily_reminder_still_rings_tomorrow() {
    let store = store();
    let n = note(&store);
    const DAY: i64 = 86_400_000;
    let r = store
        .create_reminder(&n.id, calendar_draft(20_000 * DAY, "FREQ=DAILY"))
        .unwrap();
    store.miss_overdue_reminders(20_000 * DAY + 60_000).unwrap();

    let after = store.get_reminder(&r.id).unwrap().unwrap();
    assert_eq!(after.missed_at, Some(20_000 * DAY));
    assert_eq!(after.state, ReminderState::Pending);
    assert!(after.fire_at > 20_000 * DAY);
    assert_eq!(store.next_reminder_due_at().unwrap(), Some(after.fire_at));
}

#[test]
fn a_new_note_keeps_only_a_colour_the_overlay_can_paint() {
    // Import passes a file's colour straight in.
    let store = store();
    let made = |color: &str| {
        store
            .create_note(NoteDraft {
                color: Some(color.to_string()),
                ..NoteDraft::simple("Coloured", "")
            })
            .unwrap()
            .color
    };
    assert_eq!(made("#9FB5C4"), "#9FB5C4");
    assert_eq!(made("#abc"), "#abc");
    for bad in ["yellow", "", "url(https://example.com/x)"] {
        assert_eq!(made(bad), pinlo_core::model::DEFAULT_NOTE_COLOR, "{bad:?}");
    }
}

#[test]
fn an_edit_ignores_a_colour_or_card_size_no_form_writes() {
    let store = store();
    let n = store
        .create_note(NoteDraft::simple("Coloured", ""))
        .unwrap();
    store
        .update_note(NotePatch {
            color: Some("javascript:alert(1)".into()),
            ..NotePatch::for_note(n.id.clone())
        })
        .unwrap();
    store
        .update_note(NotePatch::resize_on_overlay(n.id.clone(), -40, 300))
        .unwrap();
    let got = store.get_note(&n.id).unwrap().unwrap();
    assert_eq!(got.color, n.color);
    assert_eq!((got.overlay_w, got.overlay_h), (None, None));
}

#[test]
fn a_rule_denser_than_hourly_is_refused_at_creation_and_on_edit() {
    // No form writes one, and evaluating one far from its anchor
    // walked every second in between.
    let store = store();
    let n = note(&store);
    for rule in [
        "FREQ=SECONDLY",
        "FREQ=MINUTELY;INTERVAL=1",
        "FREQ=HOURLY;BYMINUTE=0,30",
    ] {
        assert!(
            store
                .create_reminder(&n.id, calendar_draft(1_000, rule))
                .is_err(),
            "{rule}"
        );
    }
    let r = store
        .create_reminder(&n.id, calendar_draft(1_000, "FREQ=HOURLY"))
        .unwrap();
    assert!(store
        .update_reminder(&r.id, calendar_draft(1_000, "FREQ=SECONDLY"))
        .is_err());
    assert_eq!(
        store.get_reminder(&r.id).unwrap().unwrap().rrule.as_deref(),
        Some("FREQ=HOURLY")
    );
}

/// A reminder whose stored rule is `rule`, written past `create_reminder`'s
/// check, as an older Pinlo or a hand-edited file could have left it.
fn stored_with_rule(store: &TestStore, note_id: &str, rule: &str) -> String {
    let created = store
        .create_reminder(&note_id.to_string(), calendar_draft(1_000, "FREQ=DAILY"))
        .unwrap();
    let mut stored = created.clone();
    stored.rrule = Some(rule.to_string());
    store.save_reminder(&stored).unwrap();
    created.id
}

#[test]
fn a_stored_rule_that_cannot_be_worked_out_ends_its_series_and_the_rest_still_fire() {
    // It failed the scheduler's whole pass, every pass, so nothing
    // else fired and the scheduler retried without sleeping.
    let store = store();
    let n = note(&store);
    store
        .set_setting(keys::REMINDER_ALERT, "notification")
        .unwrap();
    let invalid = stored_with_rule(&store, &n.id, "FREQ=NOT_A_FREQUENCY");
    let dense = stored_with_rule(&store, &n.id, "FREQ=SECONDLY");
    store.create_reminder(&n.id, clock_draft(1_000)).unwrap();

    let tick = store.tick_reminders(2_000).unwrap();
    assert_eq!(tick.notified.len(), 3, "all three fired");
    for id in [&invalid, &dense] {
        assert_eq!(
            store.get_reminder(id).unwrap().unwrap().state,
            ReminderState::Completed
        );
    }
    assert!(store.list_upcoming_reminders(10).unwrap().is_empty());
}

#[test]
fn at_launch_a_stored_rule_that_cannot_be_worked_out_is_missed_and_ends() {
    let store = store();
    let n = note(&store);
    let id = stored_with_rule(&store, &n.id, "FREQ=NOT_A_FREQUENCY");

    let missed = store.miss_overdue_reminders(50_000).unwrap();
    assert_eq!(missed.len(), 1);
    assert_eq!(missed[0].id, id);
    assert_eq!(missed[0].state, ReminderState::Completed);
}

#[test]
fn ring_now_makes_a_snoozed_reminder_ring_on_the_next_pass() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.snooze_reminder_for(&r.id, Some(30), 1_000).unwrap();
    store.ring_reminder_now(&r.id, 5_000).unwrap();
    assert_eq!(store.next_reminder_due_at().unwrap(), Some(5_000));
    assert_eq!(
        store.tick_reminders(5_000).unwrap().started_ringing.len(),
        1
    );
}

#[test]
fn rescheduling_a_missed_reminder_brings_it_back_as_pending() {
    let store = store();
    let n = note(&store);
    let r = store.create_reminder(&n.id, clock_draft(1_000)).unwrap();
    store.miss_overdue_reminders(2_000).unwrap();
    let back = store.reschedule_reminder(&r.id, 9_000_000).unwrap();
    assert_eq!(back.state, ReminderState::Pending);
    assert_eq!(back.fire_at, 9_000_000);
    assert_eq!(back.missed_at, None);
}

#[test]
fn creating_and_editing_words_logs_today_but_moving_a_note_does_not() {
    let store = store();
    let today = local_day(now_ms());
    let edits = |s: &TestStore| s.list_writing_days(&today).unwrap()[0].edits;

    let n = store.create_note(NoteDraft::simple("a", "")).unwrap();
    assert_eq!(edits(&store), 1);

    store
        .update_note(NotePatch::move_on_overlay(&n.id, 5, 5))
        .unwrap();
    store
        .update_note(NotePatch {
            pinned: Some(true),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(edits(&store), 1);

    store
        .update_note(NotePatch {
            title: Some("b".into()),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(edits(&store), 2);
}

#[test]
fn opening_a_note_records_when_without_counting_as_an_edit() {
    let store = store();
    let n = note(&store);
    store.mark_note_opened(&n.id, 1_234).unwrap();
    let after = store.get_note(&n.id).unwrap().unwrap();
    assert_eq!(after.opened_at, Some(1_234));
    assert_eq!(after.updated_at, n.updated_at);
    assert_eq!(after.version_vector, n.version_vector);
    assert!(store.mark_note_opened("nope", 1).is_err());
}

#[test]
fn a_content_edit_counts_as_opened_and_a_drag_does_not() {
    let store = store();
    let n = note(&store);
    let dragged = store
        .update_note(NotePatch {
            overlay_x: Some(10),
            pinned: Some(true),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(dragged.opened_at, None);
    let edited = store
        .update_note(NotePatch {
            title: Some("edited from the drawer".into()),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(edited.opened_at, Some(edited.updated_at));
    let reread = store.get_note(&n.id).unwrap().unwrap();
    assert_eq!(reread.opened_at, Some(edited.updated_at));
}

// -- `updated_at` means "last edited" ---------------------------------

/// Long enough that a stamp taken after it is a later millisecond.
fn tick() {
    std::thread::sleep(std::time::Duration::from_millis(3));
}

#[test]
fn arranging_a_note_neither_dates_nor_versions_it() {
    let store = store();
    let n = note(&store);
    tick();
    let arranged = store
        .update_note(NotePatch {
            overlay_x: Some(40),
            overlay_y: Some(60),
            overlay_w: Some(300),
            overlay_h: Some(200),
            overlay_open: Some(true),
            overlay_full: Some(true),
            overlay_picture: Some(1),
            overlay_text: Some(true),
            sort_index: Some(-5.0),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(
        arranged.overlay_x,
        Some(40),
        "the patch itself still applies"
    );
    assert_eq!(
        arranged.updated_at, n.updated_at,
        "moving a square is not an edit"
    );
    assert_eq!(
        arranged.version_vector, n.version_vector,
        "device-local: nothing to sync"
    );
    let reread = store.get_note(&n.id).unwrap().unwrap();
    assert_eq!(reread.updated_at, n.updated_at);
}

#[test]
fn pinning_or_showing_on_the_desktop_versions_a_note_but_does_not_date_it() {
    let store = store();
    let n = note(&store);
    tick();
    let shown = store
        .update_note(NotePatch {
            pinned: Some(true),
            on_desktop: Some(true),
            opacity: Some(0.8),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(shown.updated_at, n.updated_at, "pinning is not an edit");
    assert_eq!(
        shown.version_vector.compare(&n.version_vector),
        VersionOrder::Ahead,
        "but a synced field changed, so a peer must hear of it"
    );
}

#[test]
fn an_edit_dates_and_versions_a_note() {
    let store = store();
    let n = note(&store);
    let edits: Vec<NotePatch> = vec![
        NotePatch {
            title: Some("new title".into()),
            ..NotePatch::for_note(&n.id)
        },
        NotePatch {
            body_md: Some("new words".into()),
            ..NotePatch::for_note(&n.id)
        },
        NotePatch {
            color: Some("#9FB5C4".into()),
            ..NotePatch::for_note(&n.id)
        },
        NotePatch {
            emoji: Some(Some("🌷".into())),
            ..NotePatch::for_note(&n.id)
        },
        NotePatch {
            kind: Some(NoteKind::Complex),
            ..NotePatch::for_note(&n.id)
        },
    ];
    let mut last = n;
    for patch in edits {
        tick();
        let edited = store.update_note(patch).unwrap();
        assert!(edited.updated_at > last.updated_at, "an edit is dated");
        assert_eq!(
            edited.version_vector.compare(&last.version_vector),
            VersionOrder::Ahead
        );
        last = edited;
    }
}

#[test]
fn a_patch_that_changes_nothing_leaves_the_note_alone() {
    let store = store();
    let n = note(&store);
    tick();
    let same = store
        .update_note(NotePatch {
            title: Some(n.title.clone()),
            pinned: Some(n.pinned),
            ..NotePatch::for_note(&n.id)
        })
        .unwrap();
    assert_eq!(same.updated_at, n.updated_at);
    assert_eq!(same.version_vector, n.version_vector);
}

#[test]
fn recent_order_is_last_edited_not_last_arranged() {
    let store = store();
    let older = store.create_note(NoteDraft::simple("older", "")).unwrap();
    tick();
    let newer = store.create_note(NoteDraft::simple("newer", "")).unwrap();
    tick();
    store
        .update_note(NotePatch::move_on_overlay(&older.id, 700, 400))
        .unwrap();
    store
        .bulk_apply(std::slice::from_ref(&older.id), BulkAction::Pin)
        .unwrap();
    let listed = store
        .list_notes(&NoteFilter {
            sort: NoteSort::UpdatedDesc,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(titles(&listed), ["newer", "older"]);
    assert_eq!(listed[0].id, newer.id);
    assert!(listed[1].pinned, "the bulk pin applied");
}

// -- the week strip ------------------------------------------

fn local(y: i32, mo: u32, d: u32, h: u32) -> i64 {
    use chrono::TimeZone;
    chrono::Local
        .with_ymd_and_hms(y, mo, d, h, 0, 0)
        .single()
        .expect("an unambiguous local time")
        .timestamp_millis()
}

#[test]
fn reminder_occurrences_lists_each_day_of_a_recurring_rule_in_the_window() {
    let store = store();
    let n = note(&store);
    let daily = store
        .create_reminder(&n.id, calendar_draft(local(2026, 10, 1, 9), "FREQ=DAILY"))
        .unwrap();
    let once = store
        .create_reminder(&n.id, clock_draft(local(2026, 10, 3, 18)))
        .unwrap();
    store
        .create_reminder(&n.id, clock_draft(local(2026, 10, 20, 9)))
        .unwrap();

    let from = local(2026, 10, 1, 0);
    let to = local(2026, 10, 8, 0);
    let found = store.reminder_occurrences(from, to).unwrap();

    let daily_days: Vec<i64> = found
        .iter()
        .filter(|o| o.reminder_id == daily.id)
        .map(|o| o.at)
        .collect();
    assert_eq!(
        daily_days,
        (1..=7).map(|d| local(2026, 10, d, 9)).collect::<Vec<_>>()
    );
    assert_eq!(
        found
            .iter()
            .filter(|o| o.reminder_id == once.id)
            .map(|o| o.at)
            .collect::<Vec<_>>(),
        vec![local(2026, 10, 3, 18)]
    );
    assert_eq!(found.len(), 8, "the one on the 20th is outside the week");
    assert!(
        found.windows(2).all(|w| w[0].at <= w[1].at),
        "soonest first"
    );
    assert!(found.iter().all(|o| o.note_id == n.id));
}

#[test]
fn a_missed_recurring_reminder_shows_its_miss_and_its_next_occurrences() {
    let store = store();
    let n = note(&store);
    let start = local(2026, 10, 1, 9);
    let r = store
        .create_reminder(&n.id, calendar_draft(start, "FREQ=DAILY;COUNT=3"))
        .unwrap();
    store.miss_overdue_reminders(start + 60_000).unwrap();

    let found: Vec<i64> = store
        .reminder_occurrences(local(2026, 10, 1, 0), local(2026, 10, 8, 0))
        .unwrap()
        .into_iter()
        .filter(|o| o.reminder_id == r.id)
        .map(|o| o.at)
        .collect();
    assert_eq!(
        found,
        vec![start, local(2026, 10, 2, 9), local(2026, 10, 3, 9)],
        "the miss on the 1st, then the rule's two left (COUNT=3)"
    );
}

// -- On the desktop: notes recently taken off ----------------

#[test]
fn notes_taken_off_the_desktop_are_listed_newest_first_and_capped() {
    use pinlo_core::model::MAX_LEFT_DESKTOP;

    let store = store();
    let ids: Vec<String> = (0..MAX_LEFT_DESKTOP + 2)
        .map(|i| {
            store
                .create_note(NoteDraft {
                    on_desktop: true,
                    ..NoteDraft::simple(format!("n{i}"), "")
                })
                .unwrap()
                .id
        })
        .collect();
    assert!(store.recently_left_desktop().unwrap().is_empty());

    for id in &ids {
        store
            .update_note(NotePatch {
                on_desktop: Some(false),
                ..NotePatch::for_note(id)
            })
            .unwrap();
    }
    let listed: Vec<String> = store
        .recently_left_desktop()
        .unwrap()
        .into_iter()
        .map(|entry| entry.note_id)
        .collect();
    let expected: Vec<String> = ids.iter().rev().take(MAX_LEFT_DESKTOP).cloned().collect();
    assert_eq!(listed, expected, "newest first, at most {MAX_LEFT_DESKTOP}");

    // An edit that does not touch on_desktop leaves the list alone; putting a
    // note back on drops it.
    store
        .update_note(NotePatch {
            title: Some("renamed".into()),
            ..NotePatch::for_note(&ids[ids.len() - 1])
        })
        .unwrap();
    assert_eq!(
        store.recently_left_desktop().unwrap().len(),
        MAX_LEFT_DESKTOP
    );
    store
        .update_note(NotePatch {
            on_desktop: Some(true),
            ..NotePatch::for_note(&ids[ids.len() - 1])
        })
        .unwrap();
    let after = store.recently_left_desktop().unwrap();
    assert_eq!(after.len(), MAX_LEFT_DESKTOP - 1);
    assert!(after
        .iter()
        .all(|entry| entry.note_id != ids[ids.len() - 1]));
}

// -- focus-mode board layouts (V12) --------------------------------

fn board_spot(place: &str, note_id: &str, x: i32, y: i32) -> pinlo_core::BoardPosition {
    pinlo_core::BoardPosition {
        place: place.to_string(),
        note_id: note_id.to_string(),
        x,
        y,
        w: None,
        h: None,
        screen: None,
    }
}

#[test]
fn each_board_place_keeps_its_own_card_positions() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    store
        .set_board_position(&board_spot("desktop", &note.id, 40, 120))
        .unwrap();
    store
        .set_board_position(&board_spot("app:code.exe", &note.id, 600, 300))
        .unwrap();

    let desktop = store.board_layout("desktop").unwrap();
    let app = store.board_layout("app:code.exe").unwrap();
    assert_eq!(desktop, vec![board_spot("desktop", &note.id, 40, 120)]);
    assert_eq!(app, vec![board_spot("app:code.exe", &note.id, 600, 300)]);
    assert!(store.board_layout("app:other.exe").unwrap().is_empty());
}

/// An app's board is one board whatever the case of its .exe name.
/// Entered over Code the place is `app:Code.exe` (detection's spelling);
/// picked from the chip it was `app:code.exe` (an attachment's): two layouts
/// for one app. A place takes the spelling already saved for its app.
#[test]
fn an_apps_board_is_found_whatever_the_case_of_its_name() {
    let store = store();
    let a = store.create_note(NoteDraft::simple("A", "")).unwrap();
    let b = store.create_note(NoteDraft::simple("B", "")).unwrap();
    store
        .set_board_position(&board_spot("app:Code.exe", &a.id, 10, 10))
        .unwrap();

    assert_eq!(
        store.board_place_for("app:code.exe").unwrap(),
        "app:Code.exe"
    );
    assert_eq!(
        store.board_place_for("app:CODE.EXE").unwrap(),
        "app:Code.exe"
    );
    assert_eq!(
        store.board_place_for("app:Code.exe").unwrap(),
        "app:Code.exe"
    );
    // Nothing saved for it: as given.
    assert_eq!(
        store.board_place_for("app:Paint.exe").unwrap(),
        "app:Paint.exe"
    );
    assert_eq!(store.board_place_for("desktop").unwrap(), "desktop");

    // Split before this fix: the fuller layout wins.
    store
        .set_board_position(&board_spot("app:code.exe", &a.id, 20, 20))
        .unwrap();
    store
        .set_board_position(&board_spot("app:code.exe", &b.id, 30, 30))
        .unwrap();
    assert_eq!(
        store.board_place_for("app:CODE.exe").unwrap(),
        "app:code.exe"
    );

    // Nothing stored is rewritten.
    assert_eq!(store.board_layout("app:Code.exe").unwrap().len(), 1);
    assert_eq!(store.board_layout("app:code.exe").unwrap().len(), 2);
}

#[test]
fn moving_a_card_replaces_its_spot_and_keeps_a_size() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    store
        .set_board_position(&board_spot("desktop", &note.id, 40, 120))
        .unwrap();
    let resized = pinlo_core::BoardPosition {
        w: Some(320),
        h: Some(240),
        screen: None,
        ..board_spot("desktop", &note.id, 90, 150)
    };
    store.set_board_position(&resized).unwrap();
    assert_eq!(store.board_layout("desktop").unwrap(), vec![resized]);
}

/// With focus mode on every screen, a card keeps the screen it was
/// left on; moving it to another screen replaces it, and the board's own
/// screen is `None`.
#[test]
fn a_cards_screen_is_kept_and_replaced_with_its_spot() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    let on_second = pinlo_core::BoardPosition {
        screen: Some(r"\\?\DISPLAY#GSM5B09#2".into()),
        ..board_spot("desktop", &note.id, 40, 120)
    };
    store.set_board_position(&on_second).unwrap();
    assert_eq!(store.board_layout("desktop").unwrap(), vec![on_second]);

    let back = board_spot("desktop", &note.id, 60, 80);
    store.set_board_position(&back).unwrap();
    assert_eq!(store.board_layout("desktop").unwrap(), vec![back]);
}

#[test]
fn a_cards_board_spot_never_moves_its_desktop_square() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    let moved = store
        .update_note(NotePatch::move_on_overlay(&note.id, 480, 260))
        .unwrap();
    store
        .set_board_position(&board_spot("desktop", &note.id, 10, 10))
        .unwrap();
    let read = store.get_note(&note.id).unwrap().unwrap();
    assert_eq!((read.overlay_x, read.overlay_y), (Some(480), Some(260)));
    // Nor is it an edit: the note's own version is untouched.
    assert_eq!(read.updated_at, moved.updated_at);
    assert_eq!(read.version_vector, moved.version_vector);
}

#[test]
fn only_desktop_or_an_app_is_a_board_place() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    for bad in ["", "Desktop", "app:", "app:  ", "site:example.com"] {
        assert!(
            store
                .set_board_position(&board_spot(bad, &note.id, 0, 0))
                .is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn a_deleted_notes_board_spots_go_with_it() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    store
        .set_board_position(&board_spot("desktop", &note.id, 40, 120))
        .unwrap();
    store
        .set_board_position(&board_spot("app:code.exe", &note.id, 40, 120))
        .unwrap();
    store.delete_note(&note.id).unwrap();
    assert!(store.board_layout("desktop").unwrap().is_empty());
    assert!(store.board_layout("app:code.exe").unwrap().is_empty());
}

#[test]
fn a_cleared_spot_is_gone_and_clearing_nothing_is_fine() {
    let store = store();
    let note = store
        .create_note(NoteDraft::simple("Groceries", ""))
        .unwrap();
    store
        .set_board_position(&board_spot("desktop", &note.id, 40, 120))
        .unwrap();
    store
        .set_board_position(&board_spot("app:code.exe", &note.id, 40, 120))
        .unwrap();
    store.clear_board_position("desktop", &note.id).unwrap();
    store.clear_board_position("desktop", &note.id).unwrap();
    assert!(store.board_layout("desktop").unwrap().is_empty());
    // Only that place's spot.
    assert_eq!(store.board_layout("app:code.exe").unwrap().len(), 1);
}

#[test]
fn a_whole_layout_is_written_and_cleared_at_once() {
    let store = store();
    let ids: Vec<String> = ["Groceries", "Dentist", "Laptop"]
        .iter()
        .map(|t| store.create_note(NoteDraft::simple(*t, "")).unwrap().id)
        .collect();
    store
        .set_board_position(&board_spot("desktop", &ids[2], 5, 5))
        .unwrap();
    let tidied = vec![
        pinlo_core::BoardPosition {
            w: Some(240),
            h: Some(150),
            screen: None,
            ..board_spot("desktop", &ids[0], 68, 148)
        },
        board_spot("desktop", &ids[1], 368, 148),
    ];
    store
        .set_board_layout("desktop", &tidied, &[ids[2].clone()])
        .unwrap();
    let mut saved = store.board_layout("desktop").unwrap();
    saved.sort_by_key(|p| p.x);
    assert_eq!(saved, tidied);

    // All or nothing: a spot for another place, or for a note that doesn't
    // exist, refuses the whole layout and leaves the board as it was.
    let stray = vec![
        board_spot("desktop", &ids[0], 1, 1),
        board_spot("app:code.exe", &ids[1], 1, 1),
    ];
    assert!(store.set_board_layout("desktop", &stray, &[]).is_err());
    let missing = vec![
        board_spot("desktop", &ids[0], 1, 1),
        board_spot("desktop", "no-such-note", 1, 1),
    ];
    assert!(store
        .set_board_layout("desktop", &missing, &[ids[1].clone()])
        .is_err());
    assert!(store.set_board_layout("Desktop", &[], &[]).is_err());
    let mut after = store.board_layout("desktop").unwrap();
    after.sort_by_key(|p| p.x);
    assert_eq!(after, tidied);
}

#[test]
fn a_spot_for_a_note_that_does_not_exist_is_refused() {
    let store = store();
    assert!(store
        .set_board_position(&board_spot("desktop", "no-such-note", 0, 0))
        .is_err());
}
