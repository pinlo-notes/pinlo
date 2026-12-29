//! The crash and data-loss sweep for the core: hostile note content through
//! every path a note takes (create, update, search, export, import, folder
//! sync), on both stores. Release builds abort on a panic, so anything here
//! that panics would take the whole app down; anything that does not round
//! trip is a note written wrong.

use pinlo_core::export::{import_bytes, note_to_bytes, ExportFormat};
use pinlo_core::model::ChecklistItem;
use pinlo_core::{NoteDraft, NoteKind, NotePatch, NoteStore, SqliteStore};

/// Text that has broken string handling somewhere before: case mappings that
/// change length, grapheme clusters, bidi, controls, Markdown and YAML that
/// look like structure, and sheer size.
fn corpus() -> Vec<(&'static str, String)> {
    let mut out: Vec<(&'static str, String)> = vec![
        ("dotted capital I", "İstanbul İİİ İ".into()),
        ("kelvin sign", "\u{212A}elvin \u{212A}\u{212A}".into()),
        ("capital sharp s", "ẞtraße ẞ".into()),
        ("zwj family", "👨‍👩‍👧‍👦 and 🇵🇰 and 🏳️‍🌈".into()),
        (
            "stacked combining",
            "e\u{301}\u{301}\u{301}\u{301} a\u{308}".into(),
        ),
        ("arabic", "مرحبا بالعالم — notes".into()),
        ("bidi override", "\u{202E}desrever\u{202C} text".into()),
        ("controls", "a\u{1}b\u{7}c\u{7f}d\u{1b}[31m".into()),
        ("nul", "before\0after".into()),
        ("crlf", "line one\r\nline two\r\n\r\n".into()),
        ("lone cr", "a\rb\rc".into()),
        ("tabs", "\tindented\t\ttext".into()),
        ("unclosed fence", "```rust\nfn main() {\n".into()),
        ("callout", "> [!note] Title\n> body\n> > nested".into()),
        ("wiki link", "[[link|shown]] [[broken [[ ]] ]]".into()),
        ("highlights", "== a == b ==".into()),
        ("tasks", "- [ ] one\n- [x] two\n  - [ ] nested\n[ ]".into()),
        ("hashes", "#".repeat(80)),
        ("table", "|a|b|\n|-|-|\n|1|2|".into()),
        ("html", "<script>alert(1)</script><b>&amp;</b>".into()),
        ("image", "![alt](C:\\nope.png) ![](http://x)".into()),
        ("stars", "**".repeat(400)),
        ("colour codes", "#fff #E8C86A #12345 #gggggg".into()),
        (
            "front matter in body",
            "---\ntitle: injected\nid: x\n---\nbody".into(),
        ),
        (
            "yaml specials",
            "&anchor *ref !tag ~ null: [ { \" ' ".into(),
        ),
        ("triple dash line", "---".into()),
        ("only whitespace", " \n\t \n".into()),
        ("long word", "x".repeat(20_000)),
        ("many lines", "line\n".repeat(2_000)),
        ("deep list", {
            let mut s = String::new();
            for depth in 0..60 {
                s.push_str(&"  ".repeat(depth));
                s.push_str("- item\n");
            }
            s
        }),
        ("kaomoji", "(╯°□°)╯︵ ┻━┻ (｀・ω・´) ¯\\_(ツ)_/¯".into()),
        ("private use", "\u{E000}\u{E001}\u{F8FF}".into()),
        ("bom", "\u{FEFF}starts with a BOM".into()),
        ("surrogate-range emoji", "𝕳𝖊𝖑𝖑𝖔 𐍈".into()),
    ];
    out.push(("empty", String::new()));
    out
}

fn draft(kind: NoteKind, title: &str, body: &str) -> NoteDraft {
    let mut d = match kind {
        NoteKind::Simple => NoteDraft::simple(title, body),
        NoteKind::Complex => NoteDraft::complex(title, body),
    };
    d.checklist = vec![
        ChecklistItem {
            id: "c1".into(),
            text: title.to_string(),
            done: false,
            depth: 0,
        },
        ChecklistItem {
            id: "c2".into(),
            text: body.chars().take(500).collect(),
            done: true,
            depth: 3,
        },
    ];
    d.emoji = Some(title.chars().take(30).collect());
    d
}

/// Queries a user can type into a search box.
fn queries(title: &str, body: &str) -> Vec<String> {
    let mut q: Vec<String> = [
        "\"",
        "*",
        "NEAR(",
        "-",
        "AND OR NOT",
        "İ",
        "ß",
        "",
        "👨‍👩‍👧‍👦",
        "\u{212A}",
        "a\"b*c",
        "((",
        "^",
        ":",
        "title:x",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    q.extend(title.split_whitespace().take(3).map(str::to_string));
    q.extend(body.split_whitespace().take(3).map(str::to_string));
    q.push(title.chars().take(5).collect());
    q.push(body.chars().skip(1).take(4).collect());
    q
}

#[cfg(feature = "pdf")]
const PDF_CASES: [&str; 8] = [
    "dotted capital I",
    "zwj family",
    "arabic",
    "controls",
    "nul",
    "kaomoji",
    "private use",
    "surrogate-range emoji",
];

fn exercise(store: &dyn NoteStore) -> Vec<String> {
    let mut wrong = Vec::new();
    for (name, text) in corpus() {
        for kind in [NoteKind::Simple, NoteKind::Complex] {
            let title: String = text.chars().take(200).collect();
            let note = store
                .create_note(draft(kind, &title, &text))
                .unwrap_or_else(|e| panic!("{name}: create: {e}"));
            assert_eq!(note.body_md, text, "{name}: the body is stored as typed");

            let updated = store
                .update_note(NotePatch {
                    body_md: Some(format!("{text}\n{text}")),
                    ..NotePatch::for_note(&note.id)
                })
                .unwrap_or_else(|e| panic!("{name}: update: {e}"));
            assert_eq!(updated.body_md, format!("{text}\n{text}"), "{name}");

            for query in queries(&title, &text) {
                store
                    .search(&query, 20)
                    .unwrap_or_else(|e| panic!("{name}: search {query:?}: {e}"));
            }

            // Export and import back: what comes back is what went out.
            let tags = store.tags_for_note(&note.id).unwrap();
            for format in [ExportFormat::Markdown, ExportFormat::Json] {
                let bytes = note_to_bytes(&updated, &tags, format)
                    .unwrap_or_else(|e| panic!("{name}: export {format:?}: {e}"));
                let text_out = String::from_utf8(bytes).expect("utf-8");
                let back = import_bytes(&text_out, format.extension())
                    .unwrap_or_else(|e| panic!("{name}: import {format:?}: {e}"));
                for (field, same) in [
                    ("body", back.body_md == updated.body_md),
                    ("title", back.front_matter.title == updated.title),
                    (
                        "checklist",
                        back.front_matter.checklist == updated.checklist,
                    ),
                    ("emoji", back.front_matter.emoji == updated.emoji),
                ] {
                    if !same {
                        wrong.push(format!("{name} {kind:?} {format:?}: {field}"));
                    }
                }
            }
            // The PDF writer parses its fonts on every call (~2 s in a debug
            // build), so it gets the scripts and the controls, once each.
            #[cfg(feature = "pdf")]
            if kind == NoteKind::Simple && PDF_CASES.contains(&name) {
                note_to_bytes(&updated, &tags, ExportFormat::Pdf)
                    .unwrap_or_else(|e| panic!("{name}: pdf: {e}"));
            }
        }
    }
    wrong
}

#[test]
fn hostile_notes_survive_every_path_in_sqlite() {
    let store = SqliteStore::open_in_memory().unwrap();
    let wrong = exercise(&store);
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[cfg(feature = "indexeddb")]
#[test]
fn hostile_notes_survive_every_path_in_indexeddb() {
    let store = pinlo_core::IndexedDbStore::empty();
    let wrong = exercise(&store);
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn hostile_notes_survive_folder_sync_between_two_devices() {
    let dir = tempfile::tempdir().unwrap();
    let a = SqliteStore::open_in_memory_with_device("device-a").unwrap();
    let b = SqliteStore::open_in_memory_with_device("device-b").unwrap();
    let mut made = Vec::new();
    for (name, text) in corpus() {
        let title: String = text.chars().take(200).collect();
        let note = a
            .create_note(draft(NoteKind::Complex, &title, &text))
            .unwrap();
        made.push((name, note));
    }
    pinlo_core::sync::sync_folder(&a, dir.path()).expect("a syncs out");
    pinlo_core::sync::sync_folder(&b, dir.path()).expect("b syncs in");
    let mut wrong = Vec::new();
    for (name, note) in &made {
        let got = b
            .get_note(&note.id)
            .unwrap()
            .unwrap_or_else(|| panic!("{name}: reached b"));
        for (field, same) in [
            ("body", got.body_md == note.body_md),
            ("title", got.title == note.title),
            ("checklist", got.checklist == note.checklist),
        ] {
            if !same {
                wrong.push(format!("{name}: {field}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
    // A second pass both ways changes nothing.
    let again_a = pinlo_core::sync::sync_folder(&a, dir.path()).unwrap();
    let again_b = pinlo_core::sync::sync_folder(&b, dir.path()).unwrap();
    assert!(again_a.conflicts.is_empty(), "{again_a:?}");
    assert!(again_b.conflicts.is_empty(), "{again_b:?}");
}

/// The rules the UI writes (SidePanel's repeat choices).
const UI_RULES: [&str; 4] = ["FREQ=DAILY", "FREQ=WEEKLY", "FREQ=MONTHLY", "FREQ=YEARLY"];

/// Rules no form writes but `create_reminder` must refuse or survive.
const ODD_RULES: [&str; 23] = [
    "",
    "FREQ=",
    "FREQ=SECONDLY",
    "FREQ=MINUTELY;INTERVAL=1",
    "FREQ=DAILY;INTERVAL=0",
    "FREQ=DAILY;INTERVAL=4294967295",
    "FREQ=DAILY;COUNT=0",
    "FREQ=DAILY;COUNT=4294967295",
    "FREQ=YEARLY;BYMONTH=13",
    "FREQ=MONTHLY;BYMONTHDAY=31",
    "FREQ=MONTHLY;BYMONTHDAY=-1",
    "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30",
    "FREQ=YEARLY;BYWEEKNO=53;BYDAY=MO",
    "FREQ=WEEKLY;BYDAY=XX",
    "FREQ=DAILY;UNTIL=19000101T000000Z",
    "FREQ=DAILY;UNTIL=99991231T235959Z",
    "FREQ=YEARLY;BYYEARDAY=366",
    "FREQ=YEARLY;BYSETPOS=-366;BYDAY=MO",
    "FREQ=DAILY;BYHOUR=25",
    "RRULE:FREQ=DAILY",
    "DTSTART:20260101T000000Z\nRRULE:FREQ=DAILY",
    "FREQ=DAILY\0;COUNT=2",
    "İ=ẞ",
];

/// Times a hand-edited file or a far-off Reschedule… can carry.
const EXTREME_TIMES: [i64; 8] = [
    0,
    -1,
    i64::MIN,
    i64::MAX,
    253_402_300_799_999,
    -62_135_596_800_000,
    1_791_600_000_000,
    1_000_000_000_000_000,
];

/// The year 1, the farthest a rule's anchor can sit from now: a rule asked
/// about today walks every occurrence since.
const FAR_TIMES: [i64; 1] = [-62_135_596_800_000];

/// Around now (2026-10), a day either side.
const NEAR_TIMES: [i64; 3] = [1_791_600_000_000, 1_791_686_400_000, 1_791_513_600_000];

/// Reminders through every transition the scheduler and the cards drive.
/// A rule denser than hourly is refused, and no
/// question walks more than 100,000 occurrences from a rule's anchor, so the
/// odd rules run anchored far from now too. A SECONDLY rule anchored far from
/// the time asked about used to spin the thread that asked.
fn exercise_reminders(store: &dyn NoteStore, rules: &[&str], times: &[i64]) {
    use pinlo_core::{AlertSettings, ReminderAlert, ReminderDraft, ReminderKind};
    let note = store
        .create_note(NoteDraft::simple("Reminders", ""))
        .unwrap();
    let mut ids = Vec::new();
    for &at in times {
        if let Ok(r) = store.create_reminder(
            &note.id,
            ReminderDraft {
                kind: ReminderKind::Clock,
                fire_at: at,
                rrule: None,
                alert: None,
            },
        ) {
            ids.push(r.id);
        }
        for rule in rules {
            if let Ok(r) = store.create_reminder(
                &note.id,
                ReminderDraft {
                    kind: ReminderKind::Calendar,
                    fire_at: at,
                    rrule: Some(rule.to_string()),
                    alert: Some(AlertSettings {
                        alert: ReminderAlert::Alarm,
                        sound: rule.to_string(),
                        snooze_minutes: u32::MAX,
                    }),
                },
            ) {
                ids.push(r.id);
            }
        }
    }
    // `now` is always the clock (`now_ms`), so the transitions run at real times.
    for &now in &NEAR_TIMES {
        let _ = store.reminder_occurrences(now, now.saturating_add(31 * 86_400_000));
        let _ = store.reminder_occurrences(i64::MAX, i64::MIN);
        let _ = store.tick_reminders(now);
        let _ = store.miss_overdue_reminders(now);
        let _ = store.next_reminder_due_at();
        let _ = store.list_upcoming_reminders(u32::MAX);
        for id in &ids {
            let _ = store.fire_reminder(id, now);
            let _ = store.snooze_reminder_for(id, Some(u32::MAX), now);
            let _ = store.snooze_reminder_for(id, None, now);
            let _ = store.snooze_reminder(id, now);
            let _ = store.ring_reminder_now(id, now);
            let _ = store.reschedule_reminder(id, now);
            let _ = store.dismiss_reminder(id, now);
            let _ = store.complete_reminder(id);
        }
    }
}

#[test]
fn hostile_reminders_never_panic_in_sqlite() {
    exercise_reminders(
        &SqliteStore::open_in_memory().unwrap(),
        &UI_RULES,
        &EXTREME_TIMES,
    );
    exercise_reminders(
        &SqliteStore::open_in_memory().unwrap(),
        &ODD_RULES,
        &NEAR_TIMES,
    );
    exercise_reminders(
        &SqliteStore::open_in_memory().unwrap(),
        &ODD_RULES,
        &FAR_TIMES,
    );
}

#[cfg(feature = "indexeddb")]
#[test]
fn hostile_reminders_never_panic_in_indexeddb() {
    exercise_reminders(
        &pinlo_core::IndexedDbStore::empty(),
        &UI_RULES,
        &EXTREME_TIMES,
    );
    exercise_reminders(
        &pinlo_core::IndexedDbStore::empty(),
        &ODD_RULES,
        &NEAR_TIMES,
    );
    exercise_reminders(&pinlo_core::IndexedDbStore::empty(), &ODD_RULES, &FAR_TIMES);
}
