//! The storage boundary.
//!
//! Everything above this trait is platform-agnostic. The native shells get the
//! `rusqlite` implementation; the web build will supply an IndexedDB one. That
//! split is what lets the web target ship without SQLite-WASM
//! ("Rust core").

use crate::error::{Error, Result};
use crate::model::{
    add_sync_tombstones, now_ms, AlertSettings, BoardPosition, BulkAction, LeftDesktop, Note,
    NoteDraft, NoteFilter, NoteId, NotePatch, NoteTag, Reminder, ReminderAlert, ReminderDraft,
    ReminderOccurrence, ReminderState, SearchHit, SyncState, SyncTombstone, Tag, TagId, Timestamp,
    WritingDay, MAX_LEFT_DESKTOP, MAX_SNOOZE_MINUTES, TRASH_RETENTION_MS,
};
use crate::reminder_flow::{self, ReminderTick};

pub trait NoteStore {
    /// Stable per-install identifier, already used to key `version_vector`
    /// entries. On the trait so the sync engine can name a conflict file
    /// (`…conflict-<device>-<timestamp>.md`) without downcasting to a
    /// concrete store.
    fn device_id(&self) -> &str;

    // -- notes ------------------------------------------------------------
    fn create_note(&self, draft: NoteDraft) -> Result<Note>;
    fn get_note(&self, id: &str) -> Result<Option<Note>>;
    fn update_note(&self, patch: NotePatch) -> Result<Note>;
    fn list_notes(&self, filter: &NoteFilter) -> Result<Vec<Note>>;
    fn count_notes(&self, filter: &NoteFilter) -> Result<u32>;

    // -- lifecycle --------------------------------------------------------
    fn trash_note(&self, id: &str) -> Result<Note>;
    fn restore_note(&self, id: &str) -> Result<Note>;
    fn archive_note(&self, id: &str) -> Result<Note>;
    fn unarchive_note(&self, id: &str) -> Result<Note>;
    /// Irreversible. Only ever called on notes already in the trash.
    fn delete_note(&self, id: &str) -> Result<()>;
    /// Applies one lifecycle change to many notes in a single transaction.
    ///
    /// Ids that no longer exist are skipped rather than failing the batch — a
    /// selection can go stale between the user ticking a row and pressing the
    /// button. The return value is how many notes actually changed.
    fn bulk_apply(&self, ids: &[NoteId], action: BulkAction) -> Result<u32>;
    /// Removes trashed notes older than `cutoff`. Returns how many went.
    fn purge_trashed_before(&self, cutoff: Timestamp) -> Result<u32>;

    /// The 30-day purge with the retention window already applied.
    ///
    /// Provided rather than required: the window is a product rule, so no
    /// shell should be computing the cutoff itself and none of them can
    /// disagree about it.
    fn purge_expired_trash(&self) -> Result<u32> {
        self.purge_trashed_before(now_ms() - TRASH_RETENTION_MS)
    }

    /// Deletes every note in the trash, however recently trashed (F1.5's
    /// "Empty trash"). Irreversible; the UI confirms first. Returns how many
    /// went.
    fn empty_trash(&self) -> Result<u32> {
        self.purge_trashed_before(Timestamp::MAX)
    }

    // -- search -----------------------------------------------------------
    /// Full-text query across title, body, checklist items and tag names. A
    /// locked note matches on its title only and its snippet is empty: the
    /// card hides the rest.
    ///
    /// [`SearchHit::snippet`](crate::model::SearchHit::snippet) is HTML-safe:
    /// the excerpt is escaped and only the `<mark>` tags around the matched
    /// terms are live, so a caller may render it as HTML directly.
    fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchHit>>;

    // -- tags -------------------------------------------------------------
    //
    // A tag is normal or an attachment tag: its one app
    // attachment rides on the tag itself (`Tag::attached_*`), so writing
    // the tag writes the attachment. The pre-V11 `app_bindings` table and
    // its four calls are retired.

    /// Writes the tag as [`Tag::normalised`] makes it (trimmed name, kind
    /// from the attachment) and returns that. A blank name, or a name another
    /// tag already has (case-insensitive), is refused with `Error::Invalid`.
    fn upsert_tag(&self, tag: &Tag) -> Result<Tag>;
    fn list_tags(&self) -> Result<Vec<Tag>>;
    fn delete_tag(&self, id: &str) -> Result<()>;
    fn set_note_tags(&self, note_id: &NoteId, tag_ids: &[TagId]) -> Result<()>;
    fn tags_for_note(&self, note_id: &NoteId) -> Result<Vec<Tag>>;
    /// Every note-to-tag link at once: Your Notes' tag chips, tag
    /// counts and Group by Tag, in one read rather than a call per note.
    fn list_note_tags(&self) -> Result<Vec<NoteTag>>;

    // -- reminders -----------------------------------------------------
    //
    // `dtstart` is not a caller-visible field on its own — `ReminderDraft`
    // supplies it once, as `fire_at`, and the store owns it from then on.
    // Recurrence math lives here too (`fire_reminder`), not in a shell,
    // because a scheduler asking "what's next" should never need to know
    // what an RRULE is.

    fn create_reminder(&self, note_id: &NoteId, draft: ReminderDraft) -> Result<Reminder>;
    fn get_reminder(&self, id: &str) -> Result<Option<Reminder>>;
    fn list_reminders_for_note(&self, note_id: &NoteId) -> Result<Vec<Reminder>>;
    /// Every reminder not yet completed, effective-due-time ascending. Feeds
    /// both the scheduler's due check (`now` at the front) and the UI's
    /// upcoming-reminders list (everything, `limit` bounding how much of it).
    fn list_upcoming_reminders(&self, limit: u32) -> Result<Vec<Reminder>>;
    /// Not-yet-completed reminders whose effective due time has passed.
    fn list_due_reminders(&self, now: Timestamp) -> Result<Vec<Reminder>>;
    /// The soonest effective due time across every not-yet-completed
    /// reminder, if any exist. What the desktop scheduler sleeps until,
    /// rather than polling — see `desktop/src-tauri/src/reminders.rs`.
    fn next_reminder_due_at(&self) -> Result<Option<Timestamp>>;
    /// Wholesale replace: see `ReminderDraft`'s doc comment for why editing
    /// resubmits rather than patches. Resets any active snooze.
    fn update_reminder(&self, id: &str, draft: ReminderDraft) -> Result<Reminder>;
    fn snooze_reminder(&self, id: &str, until: Timestamp) -> Result<Reminder>;
    /// Stops a reminder for good — a `Calendar` reminder the user no longer
    /// wants, or a `Clock` reminder cancelled before it ever fired.
    fn complete_reminder(&self, id: &str) -> Result<Reminder>;
    fn delete_reminder(&self, id: &str) -> Result<()>;
    /// The "this reminder just fired" transition: a `Clock` reminder
    /// completes; a `Calendar` reminder reschedules to its next RRULE
    /// occurrence after `now` and stays `Pending`, or completes if the rule
    /// has run out (a `COUNT=`/`UNTIL=`-bounded one). Clears any snooze.
    ///
    /// `Ok(None)` rather than `NoteNotFound`: the reminder can have been
    /// deleted in the gap between the scheduler reading it as due and firing
    /// it, which is a race to tolerate, not an error to surface.
    fn fire_reminder(&self, id: &str, now: Timestamp) -> Result<Option<Reminder>>;
    /// Writes a reminder exactly as given. The building block the F1.3
    /// transitions below are made of — they read, apply a
    /// [`reminder_flow`](crate::reminder_flow) function, and write back here,
    /// so both stores share one state machine.
    fn save_reminder(&self, reminder: &Reminder) -> Result<()>;

    // -- reminders: alerts and ringing ---------------------------------

    /// One scheduler pass at `now`: start ringing what came due (alarms),
    /// fire what came due (notifications), give up on alarms past the ring
    /// cap (they become missed). Writes what changed and reports it, with
    /// when to wake next.
    fn tick_reminders(&self, now: Timestamp) -> Result<ReminderTick> {
        let mut live = self.list_upcoming_reminders(u32::MAX)?;
        let (changed, report) = reminder_flow::tick(&mut live, now)?;
        for index in changed {
            self.save_reminder(&live[index])?;
        }
        Ok(report)
    }

    /// At launch, before the scheduler's first pass: everything that came due
    /// while the app was closed, or was ringing when it quit, is missed —
    /// not rung late. Returns the reminders it marked.
    fn miss_overdue_reminders(&self, now: Timestamp) -> Result<Vec<Reminder>> {
        let mut missed = Vec::new();
        for mut reminder in self.list_upcoming_reminders(u32::MAX)? {
            if reminder_flow::overdue_at_launch(&reminder, now) {
                reminder_flow::miss(&mut reminder, now)?;
                self.save_reminder(&reminder)?;
                missed.push(reminder);
            }
        }
        Ok(missed)
    }

    /// Dismiss, from any card — see [`reminder_flow::dismiss`].
    fn dismiss_reminder(&self, id: &str, now: Timestamp) -> Result<Reminder> {
        transform_reminder(self, id, |r| reminder_flow::dismiss(r, now))
    }

    /// Snooze N min, where N is the reminder's own snooze length unless the
    /// caller names another.
    fn snooze_reminder_for(
        &self,
        id: &str,
        minutes: Option<u32>,
        now: Timestamp,
    ) -> Result<Reminder> {
        transform_reminder(self, id, |r| {
            let minutes = minutes.unwrap_or(r.snooze_minutes);
            reminder_flow::snooze(r, now, minutes);
            Ok(())
        })
    }

    /// Ring now: ends a snooze and makes the reminder due this instant. The
    /// caller wakes its scheduler, whose next pass rings it.
    fn ring_reminder_now(&self, id: &str, now: Timestamp) -> Result<Reminder> {
        transform_reminder(self, id, |r| {
            reminder_flow::ring_now(r, now);
            Ok(())
        })
    }

    /// Reschedule… — see [`reminder_flow::reschedule`].
    fn reschedule_reminder(&self, id: &str, at: Timestamp) -> Result<Reminder> {
        transform_reminder(self, id, |r| {
            reminder_flow::reschedule(r, at);
            Ok(())
        })
    }

    /// The Alert popover's Done: type, sound and snooze length, leaving the
    /// reminder's time and state alone.
    fn set_reminder_alert(&self, id: &str, alert: AlertSettings) -> Result<Reminder> {
        transform_reminder(self, id, |r| {
            r.set_alert_settings(alert);
            Ok(())
        })
    }

    /// The alert a new reminder gets on this device: what Settings →
    /// Reminders (or "Make this the default") saved, else
    /// [`AlertSettings::for_new_reminder`]. A stored value that no longer
    /// parses falls back field by field rather than failing a create.
    fn reminder_alert_defaults(&self) -> Result<AlertSettings> {
        let fallback = AlertSettings::for_new_reminder();
        let alert = self
            .get_setting(settings::REMINDER_ALERT)?
            .and_then(|v| ReminderAlert::parse(&v))
            .unwrap_or(fallback.alert);
        let sound = self
            .get_setting(settings::REMINDER_SOUND)?
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(fallback.sound);
        let snooze_minutes = self
            .get_setting(settings::REMINDER_SNOOZE_MINUTES)?
            .and_then(|v| v.parse::<u32>().ok())
            .filter(|m| (1..=MAX_SNOOZE_MINUTES).contains(m))
            .unwrap_or(fallback.snooze_minutes);
        Ok(AlertSettings {
            alert,
            sound,
            snooze_minutes,
        })
    }

    /// Every time a reminder comes due in `[from, to)`, soonest first — the
    /// week strip's dots. Each live reminder's current occurrence (the
    /// time its card shows: when it rang if missed, the snooze if snoozed,
    /// else when it is due), then, for a recurring one still running, the
    /// rule's later occurrences — at most [`MAX_OCCURRENCES`] per reminder.
    /// A rule that no longer parses contributes only its current occurrence.
    fn reminder_occurrences(
        &self,
        from: Timestamp,
        to: Timestamp,
    ) -> Result<Vec<ReminderOccurrence>> {
        let mut found = Vec::new();
        for reminder in self.list_upcoming_reminders(u32::MAX)? {
            let current = match reminder.missed_at {
                Some(missed) if reminder.ringing_since.is_none() => missed,
                _ => reminder.effective_due_at(),
            };
            let mut times = vec![current];
            if reminder.state != ReminderState::Completed {
                // A missed recurring reminder has moved on: its next
                // occurrence is due as well as the miss being shown.
                times.push(reminder.effective_due_at());
                if let Some(rule) = reminder.rrule.as_deref() {
                    let after = reminder.fire_at.max(from.saturating_sub(1));
                    if let Ok(later) = crate::recurrence::occurrences_between(
                        rule,
                        reminder.dtstart,
                        after,
                        to,
                        MAX_OCCURRENCES,
                    ) {
                        times.extend(later);
                    }
                }
            }
            times.sort_unstable();
            times.dedup();
            found.extend(
                times
                    .into_iter()
                    .filter(|at| (from..to).contains(at))
                    .map(|at| ReminderOccurrence {
                        reminder_id: reminder.id.clone(),
                        note_id: reminder.note_id.clone(),
                        at,
                    }),
            );
        }
        found.sort_by_key(|o| o.at);
        Ok(found)
    }

    // -- notes recently taken off the desktop ---------------

    /// Notes recently taken off the desktop, newest first (at most
    /// [`MAX_LEFT_DESKTOP`]). A note put back on drops out. A stored value
    /// that no longer parses reads as empty — it is a convenience list, not
    /// data anyone would want an error for.
    fn recently_left_desktop(&self) -> Result<Vec<LeftDesktop>> {
        Ok(self
            .get_setting(settings::DESKTOP_RECENTLY_OFF)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default())
    }

    /// Called by each store's `update_note` after a write: keeps
    /// [`NoteStore::recently_left_desktop`] in step when `on_desktop`
    /// changed. Every toggle — Home, the overlay, the drawer — is an
    /// `update_note`, so this is the one place it is recorded.
    fn note_desktop_changed(&self, before: &Note, after: &Note) -> Result<()> {
        if before.on_desktop == after.on_desktop {
            return Ok(());
        }
        let mut list = self.recently_left_desktop()?;
        list.retain(|entry| entry.note_id != after.id);
        if !after.on_desktop {
            list.insert(
                0,
                LeftDesktop {
                    note_id: after.id.clone(),
                    at: after.updated_at,
                },
            );
            list.truncate(MAX_LEFT_DESKTOP);
        }
        self.set_setting(
            settings::DESKTOP_RECENTLY_OFF,
            &serde_json::to_string(&list)?,
        )
    }

    // -- notes opened, and the writing log ---------------------------

    /// Records that a note was opened to read or edit (Rediscover). Not an
    /// edit: `updated_at` and the version vector are left alone.
    fn mark_note_opened(&self, id: &str, at: Timestamp) -> Result<()>;

    /// The writing log from `since_day` (`YYYY-MM-DD`, inclusive) on, oldest
    /// first. A day is in it if a note was created or its words edited then
    /// — see `Note::content_differs`.
    fn list_writing_days(&self, since_day: &str) -> Result<Vec<WritingDay>>;

    // -- focus-mode board layouts (V12) ----------------------------
    //
    // Device-local like `overlay_x/y`: never synced or exported. A note's rows
    // go with it when it is deleted for good.

    /// Every card position saved on one board place (`desktop` or
    /// `app:<target>`), in no particular order.
    fn board_layout(&self, place: &str) -> Result<Vec<BoardPosition>>;

    /// Every place with a saved card, and how many cards it holds.
    fn board_places(&self) -> Result<Vec<(String, usize)>>;

    /// The place to read and write for `place`. An app's board is
    /// one board whatever the case of its .exe name (detection reports the
    /// on-disk case, an attachment keeps what was typed), so an app
    /// place takes the spelling of the layout already saved for that app, the
    /// fuller one if two were saved before; otherwise it is as given. Nothing
    /// stored is rewritten.
    fn board_place_for(&self, place: &str) -> Result<String> {
        if !place.starts_with("app:") {
            return Ok(place.to_string());
        }
        let mut saved: Vec<(String, usize)> = self
            .board_places()?
            .into_iter()
            .filter(|(other, _)| other.eq_ignore_ascii_case(place))
            .collect();
        // Fullest first; the spelling given wins a tie, then A-Z.
        saved.sort_by(|(a, an), (b, bn)| {
            bn.cmp(an)
                .then_with(|| (b == place).cmp(&(a == place)))
                .then_with(|| a.cmp(b))
        });
        Ok(saved
            .into_iter()
            .next()
            .map_or_else(|| place.to_string(), |(spelling, _)| spelling))
    }

    /// Saves one card's position on its place, replacing any earlier one.
    /// Refuses a place that is not `desktop` or `app:<target>`.
    fn set_board_position(&self, position: &BoardPosition) -> Result<()>;

    /// Forgets one card's spot on a place, so the board puts it back in its
    /// row of never-placed cards. Nothing to forget is not an error.
    fn clear_board_position(&self, place: &str, note_id: &str) -> Result<()>;

    /// Saves `positions` and forgets the `cleared` cards' spots on one place,
    /// all or nothing (Tidy writes a board at once, and its Undo puts
    /// back cards that had no spot). Every position must be for `place`.
    fn set_board_layout(
        &self,
        place: &str,
        positions: &[BoardPosition],
        cleared: &[NoteId],
    ) -> Result<()>;

    // -- device-local settings --------------------------------------------
    //
    // Where the drawer sits on each monitor, whether the overlay was left
    // showing — state that belongs to *this machine's* screens and must never
    // travel to another device, which is why it is not `sync_meta`.
    //
    // It lives on the store rather than in a config file so every shell reads
    // it the same way and the web build gets it for free when M6 implements
    // the trait over IndexedDB.
    fn get_setting(&self, key: &str) -> Result<Option<String>>;
    fn set_setting(&self, key: &str, value: &str) -> Result<()>;

    // -- folder sync ---------------------------------------------------
    //
    // `sync_state` is per-note bookkeeping the *sync engine* (`crate::sync`)
    // owns — the store just persists it. It is not itself synced.

    fn get_sync_state(&self, note_id: &NoteId) -> Result<Option<SyncState>>;
    fn set_sync_state(&self, state: &SyncState) -> Result<()>;
    fn delete_sync_state(&self, note_id: &NoteId) -> Result<()>;

    /// Notes deleted for good while folder sync knew their file.
    /// A stored value that no longer parses reads as empty.
    fn sync_tombstones(&self) -> Result<Vec<SyncTombstone>> {
        Ok(self
            .get_setting(settings::SYNC_DELETED)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default())
    }

    fn set_sync_tombstones(&self, list: &[SyncTombstone]) -> Result<()> {
        self.set_setting(settings::SYNC_DELETED, &serde_json::to_string(list)?)
    }

    /// Called by each store's delete paths with the sync bookkeeping of the
    /// notes it deleted for good (empty when sync never saw them).
    fn record_sync_deletions(&self, deleted: &[SyncState]) -> Result<()> {
        let raw = self.get_setting(settings::SYNC_DELETED)?;
        match add_sync_tombstones(raw.as_deref(), deleted) {
            Some(list) => self.set_setting(settings::SYNC_DELETED, &list),
            None => Ok(()),
        }
    }

    /// Notes folder sync considers: active or archived, never trashed.
    /// Trash is local housekeeping, not portable data — the plan's "never
    /// feel locked in" is about notes a user is keeping, not ones they just
    /// threw away.
    fn list_syncable_notes(&self) -> Result<Vec<Note>>;
    /// Writes a note exactly as given — id, timestamps, version vector, all
    /// of it — without bumping this device's counter.
    ///
    /// Every other write path bumps because it represents *this* device
    /// making an edit. This one exists for the sync engine applying a peer's
    /// file (or a merged vector after a resolved conflict), which must not
    /// look like a fresh local edit or the next sync pass would think this
    /// device raced the peer that actually made the change.
    fn apply_synced_note(&self, note: Note) -> Result<Note>;

    // -- PIN note lock ---------------------------------------------------
    //
    // One PIN, device-local, gating whichever notes carry `locked = true`.
    // Not encryption — `body_md` sits in the database exactly as it always
    // has; this hides it from a glance at the screen, not from the database
    // file. Hashed with Argon2id: cheap to check once per
    // unlock, expensive to brute force offline if the box is ever picked
    // apart. A forgotten PIN has no recovery — `clear_pin` requires the
    // current PIN like everything else here, on purpose.

    fn has_pin(&self) -> Result<bool>;
    /// Sets the PIN when none is set. Refused (`Error::Invalid`) for an empty
    /// PIN, and while a PIN is set: replacing it would remove its protection
    /// without the current PIN. To change a PIN, clear it
    /// with the current one first.
    fn set_pin(&self, pin: &str) -> Result<()>;
    /// `Err(Error::NoPinSet)` when no PIN has ever been set, so a caller
    /// cannot mistake "not configured" for "wrong" and design a UI that
    /// treats both the same way.
    fn check_pin(&self, pin: &str) -> Result<bool>;
    /// Removes the PIN entirely. Requires the current PIN — see the trait
    /// doc comment on why there is no other way in.
    fn clear_pin(&self, current_pin: &str) -> Result<()>;
}

/// How many later occurrences of one recurring reminder
/// [`NoteStore::reminder_occurrences`] lists: a week of an hourly rule, with
/// room to spare; anything denser is still one dot per day on the strip.
pub const MAX_OCCURRENCES: u16 = 200;

/// What both stores' `set_pin` refuse: an empty PIN, and
/// a new PIN while one is set — replacing it would remove its protection
/// without the current PIN, which only `clear_pin` may do.
pub(crate) fn check_new_pin<S: NoteStore + ?Sized>(store: &S, pin: &str) -> Result<()> {
    if pin.is_empty() {
        return Err(Error::Invalid("a PIN cannot be empty".to_string()));
    }
    if store.has_pin()? {
        return Err(Error::Invalid(
            "a PIN is already set: remove it with the current PIN first".to_string(),
        ));
    }
    Ok(())
}

/// Reads, transforms and writes one reminder. A free function rather than a
/// trait method so the trait stays usable as `dyn NoteStore`.
fn transform_reminder<S: NoteStore + ?Sized>(
    store: &S,
    id: &str,
    apply: impl FnOnce(&mut Reminder) -> Result<()>,
) -> Result<Reminder> {
    let mut reminder = store
        .get_reminder(id)?
        .ok_or_else(|| Error::ReminderNotFound(id.to_string()))?;
    apply(&mut reminder)?;
    store.save_reminder(&reminder)?;
    Ok(reminder)
}

/// Keys used by the desktop shell. Constants rather than literals because a
/// typo in a settings key is silent: it reads back `None` and the surface
/// quietly reverts to its default.
pub mod settings {
    /// `"true"` / `"false"` — whether the overlay was showing at last exit.
    pub const OVERLAY_VISIBLE: &str = "overlay.visible";
    /// JSON: monitor device name to the drawer's edge and offset on it.
    pub const DRAWER_ANCHORS: &str = "drawer.anchors";
    /// The `DISPLAYn` name of the screen the drawer was last on.
    pub const DRAWER_MONITOR: &str = "drawer.monitor";
    /// `"true"` / `"false"` (absent: false): focus mode covers every screen,
    /// not only the pointer's (Settings → Floating notes).
    pub const FOCUS_ALL_SCREENS: &str = "focus.all_screens";
    /// Absolute path to the folder notes are synced into. Absent, or an
    /// empty string, means folder sync is off.
    pub const SYNC_FOLDER: &str = "sync.folder_path";
    /// JSON list of `SyncTombstone` — notes deleted for good while
    /// folder sync knew their file, which a pass must never take in again.
    /// Written only by the stores' delete paths and the sync engine.
    pub const SYNC_DELETED: &str = "sync.deleted";
    /// PHC-format Argon2id hash (salt embedded), or absent if no PIN is set.
    pub const PIN_HASH: &str = "security.pin_hash";
    /// `"true"` once starting with the computer has been turned on
    /// by default or chosen by the user, so the default is applied once and a
    /// user's Off stays off. Written only by the desktop shell.
    pub const AUTOSTART_CHOSEN: &str = "startup.chosen";
    /// The alert a new reminder gets — `"alarm"` / `"notification"`,
    /// a sound name or file path, and a snooze length in minutes. Written by
    /// the UI (Settings → Reminders, "Make this the default"), which may
    /// touch exactly the `compose.` and `reminders.` namespaces.
    pub const REMINDER_ALERT: &str = "reminders.alert";
    pub const REMINDER_SOUND: &str = "reminders.sound";
    pub const REMINDER_SNOOZE_MINUTES: &str = "reminders.snooze_minutes";
    /// JSON list of `LeftDesktop` — notes recently taken off the
    /// desktop, newest first. Written only by the store itself, so outside
    /// the namespaces the UI may touch.
    pub const DESKTOP_RECENTLY_OFF: &str = "desktop.recently_off";
    /// The main window's theme (`light` / `dark` / `system`) and
    /// typeface pair (`comfortaa` / `outfit`), mirrored here from its
    /// `localStorage` so the native surfaces draw in the same look.
    pub const APPEARANCE_THEME: &str = "appearance.theme";
    pub const APPEARANCE_TYPEFACE: &str = "appearance.typeface";
}
