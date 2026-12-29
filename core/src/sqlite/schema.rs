//! Schema and migrations.
//!
//! Versioning uses SQLite's own `user_version` pragma. Each migration is
//! append-only: add a new entry to `MIGRATIONS`, never edit an old one.

use rusqlite::Connection;

use crate::error::Result;

/// Ordered list of migrations. Index + 1 is the schema version it produces.
const MIGRATIONS: &[&str] = &[
    V1, V2, V3, V4, V5, V6, V7, V8, V9, V10, V11, V12, V13, V14, V15, V16, V17, V18,
];

/// The schema version this build migrates a database to.
pub fn current_version() -> i64 {
    MIGRATIONS.len() as i64
}

pub fn migrate(conn: &Connection) -> Result<()> {
    let current: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let target = MIGRATIONS.len() as i64;

    for (index, sql) in MIGRATIONS.iter().enumerate() {
        let version = index as i64 + 1;
        if version > current {
            if version == 11 {
                v11(conn)?;
            } else {
                conn.execute_batch(sql)?;
            }
        }
    }

    if target > current {
        conn.pragma_update(None, "user_version", target)?;
    }

    Ok(())
}

/// The full v1 shape, matching the data model in the plan. Tables the current
/// milestone does not read yet (reminders, attachments, boards) are created now
/// so later milestones add behaviour rather than migrations.
const V1: &str = r#"
CREATE TABLE IF NOT EXISTS notes (
    id             TEXT    PRIMARY KEY,
    kind           TEXT    NOT NULL CHECK (kind IN ('simple', 'complex')),
    title          TEXT    NOT NULL DEFAULT '',
    body_md        TEXT    NOT NULL DEFAULT '',
    checklist_json TEXT    NOT NULL DEFAULT '[]',
    color          TEXT    NOT NULL,
    opacity        REAL    NOT NULL DEFAULT 1.0,
    pinned         INTEGER NOT NULL DEFAULT 0,
    locked         INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    archived_at    INTEGER,
    trashed_at     INTEGER,
    device_id      TEXT    NOT NULL,
    version_vector TEXT    NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_state   ON notes (trashed_at, archived_at);
CREATE INDEX IF NOT EXISTS idx_notes_pinned  ON notes (pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS tags (
    id    TEXT PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL,
    kind  TEXT NOT NULL CHECK (kind IN ('manual', 'app', 'site'))
);

CREATE TABLE IF NOT EXISTS note_tags (
    note_id TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    tag_id  TEXT NOT NULL REFERENCES tags  (id) ON DELETE CASCADE,
    PRIMARY KEY (note_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags (tag_id);

CREATE TABLE IF NOT EXISTS app_bindings (
    tag_id   TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
    platform TEXT NOT NULL,
    target   TEXT NOT NULL,
    PRIMARY KEY (tag_id, platform, target)
);

CREATE TABLE IF NOT EXISTS reminders (
    id           TEXT    PRIMARY KEY,
    note_id      TEXT    NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    kind         TEXT    NOT NULL CHECK (kind IN ('clock', 'calendar')),
    fire_at      INTEGER,
    rrule        TEXT,
    snooze_until INTEGER,
    state        TEXT    NOT NULL DEFAULT 'pending'
);

CREATE INDEX IF NOT EXISTS idx_reminders_fire ON reminders (fire_at);

CREATE TABLE IF NOT EXISTS attachments (
    id        TEXT PRIMARY KEY,
    note_id   TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    kind      TEXT NOT NULL CHECK (kind IN ('image', 'audio', 'link')),
    path      TEXT NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS boards (
    id   TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS note_boards (
    note_id  TEXT NOT NULL REFERENCES notes  (id) ON DELETE CASCADE,
    board_id TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    PRIMARY KEY (note_id, board_id)
);

CREATE TABLE IF NOT EXISTS sync_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL DEFAULT '',
    last_seen_at INTEGER NOT NULL DEFAULT 0
);

-- One row per note. Maintained explicitly on write rather than by trigger:
-- the tags column is denormalised from note_tags, which no single-table
-- external-content setup can keep in step.
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5 (
    note_id UNINDEXED,
    title,
    body,
    checklist,
    tags,
    tokenize = 'unicode61 remove_diacritics 2'
);
"#;

/// M2. Two things the desktop surfaces need and nothing before them did.
///
/// **Where a note sits on the overlay.** Stored in physical virtual-screen
/// pixels, the coordinate space the whole overlay works in. A monitor that goes
/// away leaves notes at coordinates that no longer exist, so the overlay clamps
/// them back into the current virtual bounds on load — the position is a
/// remembered preference, not a guarantee. `NULL` means "never placed", which
/// is what makes auto-placement distinguishable from a note deliberately
/// dragged to the top-left corner.
///
/// **Device-local settings.** Separate from `sync_meta`, which is sync
/// bookkeeping: the drawer's position per monitor is about this machine's
/// screens and must never travel to another device.
const V2: &str = r#"
ALTER TABLE notes ADD COLUMN overlay_x INTEGER;
ALTER TABLE notes ADD COLUMN overlay_y INTEGER;

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

/// M4. The RRULE anchor, kept separate from `fire_at`.
///
/// `fire_at` moves forward every time a `Calendar` reminder fires; `dtstart`
/// never does. Recurrence math (`pinlo_core::recurrence`) always evaluates
/// the rule from `dtstart`, never from wherever the chain currently sits —
/// the two agree for a plain interval rule, but diverge the moment a rule
/// mixes an interval with a BYDAY/BYMONTHDAY filter, which is exactly the
/// class of bug the plan's "recurrence math is a known correctness trap" is
/// about. `state` stays free text, like V1 left it: `ReminderState::parse`
/// is the validation, matching how `TagKind`/`NoteKind` are already handled.
const V3: &str = r#"
ALTER TABLE reminders ADD COLUMN dtstart INTEGER;
"#;

/// M5. Per-note bookkeeping for folder sync, owned by `crate::sync` — the
/// store only persists it. `settings` (not `sync_meta`) is where the sync
/// folder path and the PIN hash live: both are per-device values under
/// existing string keys, so neither needed a schema change.
const V4: &str = r#"
CREATE TABLE IF NOT EXISTS sync_state (
    note_id       TEXT PRIMARY KEY REFERENCES notes (id) ON DELETE CASCADE,
    file_name     TEXT NOT NULL,
    synced_vector TEXT NOT NULL DEFAULT '{}'
);
"#;

/// U1. Manual board order for drag-to-reorder — the one core/schema change
/// in the whole UI-revamp track, escalated to and
/// approved by the maintainer before writing it.
///
/// Backfilled from `updated_at` rather than a freshly computed sequence: it
/// is device-local (see `Note::sort_index`'s doc comment), so all this
/// migration has to do is give every existing note *some* value that
/// reproduces today's default order, and `updated_at` already does that —
/// `NoteSort::Manual`'s `ORDER BY pinned DESC, sort_index ASC` on freshly
/// backfilled data is `pinned DESC, updated_at ASC`, the exact reverse of
/// today's `PinnedThenUpdated` default. That is fine: the board only reads
/// `Manual` order after the user's first drag has actually run, at which
/// point their drag — not the migration — is what it means. A window
/// function would produce a "nicer" dense 0,1,2… sequence for the same
/// result, at the cost of depending on a SQLite version new enough to have
/// one; reusing a column already on every row needs nothing beyond `ALTER
/// TABLE`.
const V5: &str = r#"
ALTER TABLE notes ADD COLUMN sort_index REAL;
UPDATE notes SET sort_index = updated_at;
"#;

/// O3. Focus-mode card size, persisted per note. `NULL` (every existing row,
/// after this migration) means "never resized" — the same convention `V2`'s
/// `overlay_x`/`overlay_y` established, read by `focus_notes` as "use
/// `DEFAULT_NOTE_SIZE`". No backfill needed, unlike V5's `sort_index`: an
/// absent size is a meaningful, already-handled state here, not a gap to fill.
const V6: &str = r#"
ALTER TABLE notes ADD COLUMN overlay_w INTEGER;
ALTER TABLE notes ADD COLUMN overlay_h INTEGER;
"#;

/// F1.1. The six M1 note colours move onto the nine-colour paper ramp.
///
/// Data, not schema — the first migration in this list that rewrites rows
/// rather than adding a column, which is why it needed the maintainer's sign-off
/// before it was written ("escalate decisions that
/// outlive the milestone"). The alternative was leaving old hexes rendering
/// beside new ones, i.e. two palettes on one board forever.
///
/// The pairs, and why each one, are in [`crate::model::LEGACY_PAPER`]; a test
/// below asserts this SQL and that table cannot drift apart. `COLLATE NOCASE`
/// because the hex is written uppercase by every current writer but an
/// imported or hand-edited row can hold either.
///
/// Notes carrying any *other* hex — imported from somewhere that was never
/// this app — are deliberately left alone: they were never part of the old
/// palette, so there is nothing to migrate them off.
const V7: &str = r#"
UPDATE notes SET color = '#E8C86A' WHERE color = '#FFF4B8' COLLATE NOCASE;
UPDATE notes SET color = '#B5BE8C' WHERE color = '#C7F9CC' COLLATE NOCASE;
UPDATE notes SET color = '#9FB5C4' WHERE color = '#BFE3FF' COLLATE NOCASE;
UPDATE notes SET color = '#C9A0B8' WHERE color = '#FFD6E0' COLLATE NOCASE;
UPDATE notes SET color = '#C9A0B8' WHERE color = '#E0D4FF' COLLATE NOCASE;
UPDATE notes SET color = '#C3B7AC' WHERE color = '#F3E5D0' COLLATE NOCASE;
"#;

/// F1.2. "Keep on desktop" becomes its own flag, split from "pinned".
///
/// Until now `pinned` meant both "keep at the top of lists" and "draw on the
/// desktop overlay" — the ambient layer showed exactly the pinned notes.
/// The maintainer split the two: the note overlays' mockups carry Pin and
/// Keep on desktop as separate controls. Escalated as a schema change and
/// approved.
///
/// Backfilled from `pinned`: every note that was on a desktop before this
/// migration is still on it after, and every pinned note stays pinned. The
/// split only starts to mean something when the user changes one without the
/// other.
const V8: &str = r#"
ALTER TABLE notes ADD COLUMN on_desktop INTEGER NOT NULL DEFAULT 0;
UPDATE notes SET on_desktop = pinned;
"#;

/// F1.3. Everything Home's Expanded state and the reminders redesign need,
/// in one migration so the second F1.3 session has none to do.
///
/// **Reminder alerts.** Type, sound and snooze length, and the two fields
/// that tell ringing and missed apart from pending (`crate::reminder_flow`).
/// Existing rows default to exactly what they did before: a notification,
/// and the 15-minute snooze the old button gave. (A *new* reminder's default
/// is an alarm — that is applied on create, not here.)
///
/// **`notes.opened_at`** for Rediscover. `NULL` = never opened since now.
///
/// **The writing log** for the streak: one row per local day on which a
/// note was created or its words edited, backfilled once from every note's
/// `created_at` and `updated_at` (counting each note once per day). The
/// backfill uses SQLite's `localtime`, i.e. this machine's zone at the time
/// of the upgrade — the same zone `model::local_day` logs in from now on.
const V9: &str = r#"
ALTER TABLE reminders ADD COLUMN alert TEXT NOT NULL DEFAULT 'notification';
ALTER TABLE reminders ADD COLUMN sound TEXT NOT NULL DEFAULT 'chime';
ALTER TABLE reminders ADD COLUMN snooze_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE reminders ADD COLUMN ringing_since INTEGER;
ALTER TABLE reminders ADD COLUMN missed_at INTEGER;

ALTER TABLE notes ADD COLUMN opened_at INTEGER;

CREATE TABLE IF NOT EXISTS writing_days (
    day   TEXT    PRIMARY KEY,
    edits INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO writing_days (day, edits)
SELECT day, COUNT(*) FROM (
    SELECT id, date(created_at / 1000, 'unixepoch', 'localtime') AS day FROM notes
    UNION
    SELECT id, date(updated_at / 1000, 'unixepoch', 'localtime') AS day FROM notes
)
GROUP BY day;
"#;

/// F1.5. A note attached directly to an app: it shows on the
/// overlay while that app is in front, as a note with an app-bound tag does.
/// Three nullable columns, set together; no backfill — every existing note
/// starts unattached, and tag bindings keep working as before.
const V10: &str = r#"
ALTER TABLE notes ADD COLUMN attached_platform TEXT;
ALTER TABLE notes ADD COLUMN attached_target TEXT;
ALTER TABLE notes ADD COLUMN attached_label TEXT;

CREATE INDEX IF NOT EXISTS idx_notes_attached ON notes (attached_target);
"#;

/// A tag is normal or an attachment tag with exactly one
/// app. The tag gets V10's three columns; [`v11`] then moves every
/// `app_bindings` row onto its tag — a tag bound to several apps split one
/// tag per app ([`crate::model::split_bindings`]) — and drops the table.
const V11: &str = r#"
ALTER TABLE tags ADD COLUMN attached_platform TEXT;
ALTER TABLE tags ADD COLUMN attached_target TEXT;
ALTER TABLE tags ADD COLUMN attached_label TEXT;

CREATE INDEX IF NOT EXISTS idx_tags_attached ON tags (attached_target);
"#;

/// Where each card sits on each focus-mode board, separate from the
/// note's desktop square (`overlay_x/y`). `place` is `desktop` or
/// `app:<target>`; positions are CSS px from the screen's work-area origin
/// ([`crate::model::BoardPosition`]). Device-local, so not in `sync_meta` or
/// the export. No backfill: every board starts with its cards in a row.
const V12: &str = r#"
CREATE TABLE IF NOT EXISTS board_layout (
    place   TEXT    NOT NULL,
    note_id TEXT    NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    x       INTEGER NOT NULL,
    y       INTEGER NOT NULL,
    w       INTEGER,
    h       INTEGER,
    PRIMARY KEY (place, note_id)
);

CREATE INDEX IF NOT EXISTS idx_board_layout_note ON board_layout (note_id);
"#;

/// An emoji a note's desktop square shows in place
/// of its two letters. Nullable, no backfill: every note keeps its letters.
const V13: &str = r#"
ALTER TABLE notes ADD COLUMN emoji TEXT;
"#;

/// A note kept open on the Unfocused desktop as its
/// whole card. Every note starts as a square.
const V14: &str = r#"
ALTER TABLE notes ADD COLUMN overlay_open INTEGER NOT NULL DEFAULT 0;
"#;

/// A note's images: the files live in Pinlo's `images`
/// folder; the note keeps their names and sizes, in order, as JSON like its
/// checklist. Every note starts with none.
const V15: &str = r#"
ALTER TABLE notes ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]';
"#;

/// An open card that stays at full strength while
/// the user types. Every note fades with the rest, as before.
const V16: &str = r#"
ALTER TABLE notes ADD COLUMN overlay_full INTEGER NOT NULL DEFAULT 0;
"#;

/// Which picture an open card shows, and whether it
/// shows its text instead. Every card shows its first picture, as before.
const V17: &str = r#"
ALTER TABLE notes ADD COLUMN overlay_picture INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN overlay_text INTEGER NOT NULL DEFAULT 0;
"#;

/// The screen a focus-mode card was left on, so that with "every
/// screen" on each screen shows its own cards. NULL is the screen focus mode
/// opens on, which is where every card sat before.
const V18: &str = r#"
ALTER TABLE board_layout ADD COLUMN screen TEXT;
"#;

/// V11 is the one migration that needs Rust as well as SQL: the split names
/// a new tag after its app ([`crate::model::app_label`]). One transaction,
/// so a failure leaves the database at V10 with `app_bindings` intact.
fn v11(conn: &Connection) -> Result<()> {
    use crate::model::{new_id, split_bindings, LegacyBinding, NoteTag, Tag, TagKind};

    let tx = conn.unchecked_transaction()?;
    tx.execute_batch(V11)?;

    let tags: Vec<Tag> = {
        let mut stmt = tx.prepare("SELECT id, name, color, kind FROM tags")?;
        let rows = stmt.query_map([], |r| {
            Ok(Tag {
                id: r.get(0)?,
                name: r.get(1)?,
                color: r.get(2)?,
                kind: TagKind::parse(&r.get::<_, String>(3)?).unwrap_or_default(),
                ..Default::default()
            })
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let links: Vec<NoteTag> = {
        let mut stmt = tx.prepare("SELECT note_id, tag_id FROM note_tags")?;
        let rows = stmt.query_map([], |r| {
            Ok(NoteTag {
                note_id: r.get(0)?,
                tag_id: r.get(1)?,
            })
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    // `rowid` is the order the bindings were made in: "the first binding
    // stays on the tag".
    let bindings: Vec<LegacyBinding> = {
        let mut stmt =
            tx.prepare("SELECT tag_id, platform, target FROM app_bindings ORDER BY rowid")?;
        let rows = stmt.query_map([], |r| {
            Ok(LegacyBinding {
                tag_id: r.get(0)?,
                platform: r.get(1)?,
                target: r.get(2)?,
            })
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };

    let split = split_bindings(&tags, &links, &bindings, new_id);
    // A tag that had no binding stays as it was, but every tag is normalised
    // to `manual` or `app`: before V11 nothing wrote `app` or `site` with a
    // meaning, so a stale kind must not survive without an attachment.
    tx.execute(
        "UPDATE tags SET kind = 'manual' WHERE attached_target IS NULL",
        [],
    )?;
    for tag in split.updated.iter().chain(&split.created) {
        tx.execute(
            "INSERT INTO tags (id, name, color, kind, attached_platform, attached_target, \
             attached_label) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
             ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, \
             attached_platform = excluded.attached_platform, \
             attached_target = excluded.attached_target, attached_label = excluded.attached_label",
            rusqlite::params![
                tag.id,
                tag.name,
                tag.color,
                tag.kind.as_str(),
                tag.attached_platform,
                tag.attached_target,
                tag.attached_label
            ],
        )?;
    }
    for link in &split.links {
        tx.execute(
            "INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?1, ?2)",
            rusqlite::params![link.note_id, link.tag_id],
        )?;
    }
    // The search index's tags column lists tag names, so a note that gained
    // a split tag is reindexed. Best effort: a row the store cannot read must
    // not stop the app from opening (search catches up on its next write).
    let mut reindexed: Vec<&str> = split.links.iter().map(|l| l.note_id.as_str()).collect();
    reindexed.sort_unstable();
    reindexed.dedup();
    for note_id in reindexed {
        super::reindex_by_id(&tx, note_id)?;
    }
    tx.execute_batch("DROP TABLE app_bindings;")?;
    tx.pragma_update(None, "user_version", 11i64)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A database that has only ever seen V1–V4 — a stand-in for an install
    /// upgrading from before U1, so the V5 backfill runs against real
    /// pre-existing rows rather than an empty freshly migrated table.
    fn database_at_v4() -> Connection {
        let conn = Connection::open_in_memory().expect("open");
        for sql in [V1, V2, V3, V4] {
            conn.execute_batch(sql).expect("apply pre-U1 migration");
        }
        conn.pragma_update(None, "user_version", 4i64)
            .expect("stamp v4");
        conn
    }

    #[test]
    fn v5_backfills_sort_index_from_updated_at_on_an_upgrading_database() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#fff', 100, 4242, 'device-a')",
            [],
        )
        .expect("seed a pre-U1 note");

        migrate(&conn).expect("migrate to current");

        let sort_index: f64 = conn
            .query_row("SELECT sort_index FROM notes WHERE id = 'n1'", [], |r| {
                r.get(0)
            })
            .expect("read sort_index");
        assert_eq!(sort_index, 4242.0);

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, MIGRATIONS.len() as i64);
    }

    /// V6 adds `overlay_w`/`overlay_h` with no backfill — an upgrading
    /// database's existing rows must read back `NULL` (the "never resized"
    /// state `focus_notes` already treats `DEFAULT_NOTE_SIZE` for), not `0`
    /// or an error.
    #[test]
    fn v6_leaves_overlay_size_null_on_an_upgrading_database() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#fff', 100, 4242, 'device-a')",
            [],
        )
        .expect("seed a pre-V5 note");

        migrate(&conn).expect("migrate to current");

        let (w, h): (Option<i32>, Option<i32>) = conn
            .query_row(
                "SELECT overlay_w, overlay_h FROM notes WHERE id = 'n1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("read overlay size");
        assert_eq!((w, h), (None, None));
    }

    /// V7 is the first migration that rewrites data. Every one of the six old
    /// colours must land on its paper, an unrelated imported hex must be left
    /// exactly as it was, and the sweep must survive being applied to a
    /// database that is already current (it runs once, but `migrate` is
    /// called on every open).
    #[test]
    fn v7_moves_the_old_note_colours_onto_the_paper_ramp() {
        let conn = database_at_v4();
        for (index, (old, _)) in crate::model::LEGACY_PAPER.iter().enumerate() {
            conn.execute(
                "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
                 VALUES (?1, 'simple', ?2, 100, 100, 'device-a')",
                rusqlite::params![format!("n{index}"), old],
            )
            .expect("seed a pre-F1.1 note");
        }
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('imported', 'simple', '#123456', 100, 100, 'device-a')",
            [],
        )
        .expect("seed an imported note");

        migrate(&conn).expect("migrate to current");

        for (index, (_, new)) in crate::model::LEGACY_PAPER.iter().enumerate() {
            let color: String = conn
                .query_row(
                    "SELECT color FROM notes WHERE id = ?1",
                    rusqlite::params![format!("n{index}")],
                    |r| r.get(0),
                )
                .expect("read colour");
            assert_eq!(&color, new);
        }

        let untouched: String = conn
            .query_row("SELECT color FROM notes WHERE id = 'imported'", [], |r| {
                r.get(0)
            })
            .expect("read imported colour");
        assert_eq!(untouched, "#123456");
    }

    /// The SQL above and [`crate::model::LEGACY_PAPER`] are two statements of
    /// one decision, in two languages. This is what stops them drifting.
    #[test]
    fn v7_sql_covers_exactly_the_legacy_paper_table() {
        let statements: Vec<&str> = V7
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        assert_eq!(statements.len(), crate::model::LEGACY_PAPER.len());
        for (old, new) in crate::model::LEGACY_PAPER {
            let expected =
                format!("UPDATE notes SET color = '{new}' WHERE color = '{old}' COLLATE NOCASE;");
            assert!(
                statements.contains(&expected.as_str()),
                "V7 is missing: {expected}"
            );
        }
    }

    /// V8: nothing that was on a desktop leaves it, and a note that was
    /// never pinned does not appear on one.
    #[test]
    fn v8_backfills_on_desktop_from_pinned() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, pinned, created_at, updated_at, device_id) \
             VALUES ('pinned', 'simple', '#E8C86A', 1, 100, 100, 'device-a'), \
                    ('plain', 'simple', '#E8C86A', 0, 100, 100, 'device-a')",
            [],
        )
        .expect("seed a pinned and an unpinned note");

        migrate(&conn).expect("migrate to current");

        let read = |id: &str| -> (bool, bool) {
            conn.query_row(
                "SELECT pinned, on_desktop FROM notes WHERE id = ?1",
                rusqlite::params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("read flags")
        };
        assert_eq!(read("pinned"), (true, true));
        assert_eq!(read("plain"), (false, false));
    }

    /// V9: an existing reminder keeps behaving as it did — a notification
    /// with a 15-minute snooze — and is neither ringing nor missed.
    #[test]
    fn v9_gives_existing_reminders_todays_behaviour() {
        let conn = database_at_v4();
        conn.execute_batch(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a'); \
             INSERT INTO reminders (id, note_id, kind, fire_at, dtstart, state) \
             VALUES ('r1', 'n1', 'clock', 5000, 5000, 'pending');",
        )
        .expect("seed a pre-F1.3 reminder");

        migrate(&conn).expect("migrate to current");

        let row: (String, String, i64, Option<i64>, Option<i64>) = conn
            .query_row(
                "SELECT alert, sound, snooze_minutes, ringing_since, missed_at \
                 FROM reminders WHERE id = 'r1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .expect("read the reminder");
        assert_eq!(row, ("notification".into(), "chime".into(), 15, None, None));

        let opened: Option<i64> = conn
            .query_row("SELECT opened_at FROM notes WHERE id = 'n1'", [], |r| {
                r.get(0)
            })
            .expect("read opened_at");
        assert_eq!(opened, None);
    }

    /// V9's writing log backfill: one row per local day a note was created
    /// or last updated, each note counted once per day.
    #[test]
    fn v9_backfills_the_writing_log_from_note_dates() {
        use crate::model::local_day;

        const DAY: i64 = 24 * 60 * 60 * 1000;
        // Noon-ish on three distinct days, well clear of any zone's midnight.
        let d1 = 20_000 * DAY + 12 * 60 * 60 * 1000;
        let d2 = d1 + 3 * DAY;

        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) VALUES \
             ('same-day', 'simple', '#fff', ?1, ?1, 'd'), \
             ('edited-later', 'simple', '#fff', ?1, ?2, 'd')",
            rusqlite::params![d1, d2],
        )
        .expect("seed notes");

        migrate(&conn).expect("migrate to current");

        let mut stmt = conn
            .prepare("SELECT day, edits FROM writing_days ORDER BY day")
            .expect("prepare");
        let rows: Vec<(String, i64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .map(|r| r.expect("row"))
            .collect();
        assert_eq!(rows, vec![(local_day(d1), 2), (local_day(d2), 1)]);
    }

    /// V10: an upgrading database's notes start unattached, and the three
    /// columns take a value once written.
    #[test]
    fn v12_adds_an_empty_board_layout_and_leaves_the_squares_alone() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \n             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a pre-F1.4 note");
        conn.execute(
            "UPDATE notes SET overlay_x = 640, overlay_y = 80 WHERE id = 'n1'",
            [],
        )
        .expect("place its square");

        migrate(&conn).expect("migrate to current");

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .expect("version");
        assert_eq!(version, MIGRATIONS.len() as i64);
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM board_layout", [], |r| r.get(0))
            .expect("count");
        assert_eq!(
            rows, 0,
            "no backfill: every board starts with its cards in a row"
        );
        let square: (i64, i64) = conn
            .query_row(
                "SELECT overlay_x, overlay_y FROM notes WHERE id = 'n1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("square");
        assert_eq!(square, (640, 80));

        conn.execute(
            "INSERT INTO board_layout (place, note_id, x, y) VALUES ('desktop', 'n1', 10, 20)",
            [],
        )
        .expect("one row per place and note");
        assert!(conn
            .execute(
                "INSERT INTO board_layout (place, note_id, x, y) VALUES ('desktop', 'n1', 1, 2)",
                [],
            )
            .is_err());
    }

    #[test]
    fn v10_adds_unattached_attachment_columns() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a pre-F1.5 note");

        migrate(&conn).expect("migrate to current");

        let read = |conn: &Connection| -> (Option<String>, Option<String>, Option<String>) {
            conn.query_row(
                "SELECT attached_platform, attached_target, attached_label FROM notes \
                 WHERE id = 'n1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("read attachment")
        };
        assert_eq!(read(&conn), (None, None, None));

        conn.execute(
            "UPDATE notes SET attached_platform = 'windows', \
             attached_target = 'pinlo-desktop.exe', attached_label = 'Pinlo' WHERE id = 'n1'",
            [],
        )
        .expect("attach");
        assert_eq!(
            read(&conn),
            (
                Some("windows".into()),
                Some("pinlo-desktop.exe".into()),
                Some("Pinlo".into())
            )
        );
    }

    /// A V10 database with tags `work` (bound to `bindings`, in that order),
    /// `plain` (never bound) and, when `clash`, a tag already named
    /// `work · Code`; notes n1 and n2 carry `work`, n3 carries `plain`.
    fn database_at_v10(bindings: &[&str], clash: bool) -> Connection {
        let conn = database_at_v4();
        for sql in [V5, V6, V7, V8, V9, V10] {
            conn.execute_batch(sql).expect("apply V5–V10");
        }
        conn.pragma_update(None, "user_version", 10i64)
            .expect("stamp v10");
        conn.execute_batch(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id, sort_index) \
               VALUES ('n1', 'simple', '#E8C86A', 1, 1, 'd', 1), \
               ('n2', 'simple', '#E8C86A', 2, 2, 'd', 2), ('n3', 'simple', '#E8C86A', 3, 3, 'd', 3);
             INSERT INTO tags (id, name, color, kind) VALUES
               ('t-work', 'work', '#C9A27A', 'manual'), ('t-plain', 'plain', '#9AA88A', 'app');
             INSERT INTO note_tags (note_id, tag_id) VALUES
               ('n1', 't-work'), ('n2', 't-work'), ('n3', 't-plain');",
        )
        .expect("seed tags and notes");
        if clash {
            conn.execute(
                "INSERT INTO tags (id, name, color, kind) VALUES \
                 ('t-clash', 'work · Code', '#000000', 'manual')",
                [],
            )
            .expect("seed the clashing name");
        }
        for target in bindings {
            conn.execute(
                "INSERT INTO app_bindings (tag_id, platform, target) VALUES ('t-work', 'windows', ?1)",
                [target],
            )
            .expect("seed a binding");
        }
        conn
    }

    /// (name, kind, target, label, colour) of every tag, by name.
    type TagRow = (String, String, Option<String>, Option<String>, String);
    fn tag_rows(conn: &Connection) -> Vec<TagRow> {
        let mut stmt = conn
            .prepare(
                "SELECT name, kind, attached_target, attached_label, color FROM tags ORDER BY name",
            )
            .expect("prepare");
        let rows = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .expect("query");
        rows.collect::<rusqlite::Result<_>>().expect("rows")
    }

    fn notes_tagged(conn: &Connection, name: &str) -> Vec<String> {
        let mut stmt = conn
            .prepare(
                "SELECT nt.note_id FROM note_tags nt JOIN tags t ON t.id = nt.tag_id \
                 WHERE t.name = ?1 ORDER BY nt.note_id",
            )
            .expect("prepare");
        let rows = stmt
            .query_map([name], |r| r.get::<_, String>(0))
            .expect("query");
        rows.collect::<rusqlite::Result<_>>().expect("rows")
    }

    fn has_bindings_table(conn: &Connection) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE name = 'app_bindings'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .expect("read schema")
            > 0
    }

    fn row(
        name: &str,
        kind: &str,
        target: Option<&str>,
        label: Option<&str>,
        color: &str,
    ) -> TagRow {
        (
            name.into(),
            kind.into(),
            target.map(Into::into),
            label.map(Into::into),
            color.into(),
        )
    }

    /// V11 with no binding: every tag stays a normal tag (a stale `app` kind
    /// with nothing attached included), and the bindings table is gone.
    #[test]
    fn v11_with_no_bindings_leaves_normal_tags() {
        let conn = database_at_v10(&[], false);
        migrate(&conn).expect("migrate");
        assert_eq!(
            tag_rows(&conn),
            vec![
                row("plain", "manual", None, None, "#9AA88A"),
                row("work", "manual", None, None, "#C9A27A"),
            ]
        );
        assert!(!has_bindings_table(&conn));
    }

    /// One binding: the tag becomes an attachment tag for that app, named
    /// after it ("Code"), with its notes unchanged.
    #[test]
    fn v11_moves_a_single_binding_onto_its_tag() {
        let conn = database_at_v10(&["code.exe"], false);
        migrate(&conn).expect("migrate");
        assert_eq!(
            tag_rows(&conn),
            vec![
                row("plain", "manual", None, None, "#9AA88A"),
                row("work", "app", Some("code.exe"), Some("Code"), "#C9A27A"),
            ]
        );
        assert_eq!(notes_tagged(&conn, "work"), vec!["n1", "n2"]);
        assert!(!has_bindings_table(&conn));
    }

    /// Three bindings: the first made stays on the tag; the other two become
    /// `work · <App>` with the same colour and the same notes.
    #[test]
    fn v11_splits_a_tag_bound_to_three_apps_one_tag_per_app() {
        let conn = database_at_v10(&["pinlo-desktop.exe", "code.exe", "WhatsApp.exe"], false);
        migrate(&conn).expect("migrate");
        assert_eq!(
            tag_rows(&conn),
            vec![
                row("plain", "manual", None, None, "#9AA88A"),
                row(
                    "work",
                    "app",
                    Some("pinlo-desktop.exe"),
                    Some("Pinlo"),
                    "#C9A27A"
                ),
                row(
                    "work · Code",
                    "app",
                    Some("code.exe"),
                    Some("Code"),
                    "#C9A27A"
                ),
                row(
                    "work · WhatsApp",
                    "app",
                    Some("WhatsApp.exe"),
                    Some("WhatsApp"),
                    "#C9A27A"
                ),
            ]
        );
        for name in ["work", "work · Code", "work · WhatsApp"] {
            assert_eq!(notes_tagged(&conn, name), vec!["n1", "n2"], "{name}");
        }
        assert_eq!(notes_tagged(&conn, "plain"), vec!["n3"]);
        // The search index knows the new tag names.
        let indexed: String = conn
            .query_row("SELECT tags FROM notes_fts WHERE note_id = 'n1'", [], |r| {
                r.get(0)
            })
            .expect("fts row");
        assert!(indexed.contains("work · Code"), "{indexed}");
        assert!(!has_bindings_table(&conn));
        assert_eq!(
            conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .expect("version"),
            MIGRATIONS.len() as i64
        );
    }

    /// A split name already taken gets `- project`, so
    /// the user renames it to the project they meant; the existing tag is
    /// untouched.
    #[test]
    fn v11_names_a_clashing_split_tag_for_a_project() {
        let conn = database_at_v10(&["pinlo-desktop.exe", "code.exe"], true);
        migrate(&conn).expect("migrate");
        let names: Vec<String> = tag_rows(&conn).into_iter().map(|r| r.0).collect();
        assert_eq!(
            names,
            vec!["plain", "work", "work · Code", "work · Code - project"]
        );
        assert_eq!(notes_tagged(&conn, "work · Code"), Vec::<String>::new());
        assert_eq!(
            notes_tagged(&conn, "work · Code - project"),
            vec!["n1", "n2"]
        );
    }

    #[test]
    fn migrating_an_already_current_database_is_a_harmless_no_op() {
        let conn = Connection::open_in_memory().expect("open");
        migrate(&conn).expect("first migrate");
        migrate(&conn).expect("second migrate must not fail or double-apply");

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, MIGRATIONS.len() as i64);
    }

    #[test]
    fn v13_adds_an_empty_emoji_to_every_note() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a note from before V13");
        migrate(&conn).expect("migrate to current");
        let emoji: Option<String> = conn
            .query_row("SELECT emoji FROM notes WHERE id = 'n1'", [], |r| r.get(0))
            .expect("the column exists");
        assert_eq!(emoji, None, "no backfill: every note keeps its letters");
    }

    #[test]
    fn v14_starts_every_note_as_a_square() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a note from before V14");
        migrate(&conn).expect("migrate to current");
        let open: bool = conn
            .query_row("SELECT overlay_open FROM notes WHERE id = 'n1'", [], |r| {
                r.get(0)
            })
            .expect("the column exists");
        assert!(!open, "every note starts as a square");
    }

    #[test]
    fn v17_shows_every_cards_first_picture() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a note from before V17");
        migrate(&conn).expect("migrate to current");
        let (picture, text): (i64, bool) = conn
            .query_row(
                "SELECT overlay_picture, overlay_text FROM notes WHERE id = 'n1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("the columns exist");
        assert_eq!((picture, text), (0, false), "the first picture, not text");
    }

    #[test]
    fn v16_lets_every_note_fade_as_before() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a note from before V16");
        migrate(&conn).expect("migrate to current");
        let full: bool = conn
            .query_row("SELECT overlay_full FROM notes WHERE id = 'n1'", [], |r| {
                r.get(0)
            })
            .expect("the column exists");
        assert!(!full, "every note fades while the user types, as before");
    }

    #[test]
    fn v15_starts_every_note_with_no_images() {
        let conn = database_at_v4();
        conn.execute(
            "INSERT INTO notes (id, kind, color, created_at, updated_at, device_id) \
             VALUES ('n1', 'simple', '#E8C86A', 100, 100, 'device-a')",
            [],
        )
        .expect("seed a note from before V15");
        migrate(&conn).expect("migrate to current");
        let images: String = conn
            .query_row("SELECT images_json FROM notes WHERE id = 'n1'", [], |r| {
                r.get(0)
            })
            .expect("the column exists");
        assert_eq!(images, "[]");
    }
}
