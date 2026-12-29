//! The reminder scheduler.
//!
//! Sleeps until the next reminder is due rather than polling — idle CPU is a
//! budget line (the plan's `<1%`), the same reason `purge.rs` runs on a timer
//! rather than a loop with no sleep at all. The difference from `purge.rs` is
//! that a reminder can be minutes away, so a fixed interval is the wrong
//! shape here: this thread computes exactly how long to sleep from
//! `NoteStore::next_reminder_due_at` and is woken early, via [`Wake`],
//! whenever a write could have moved that target closer.
//!
//! Decision (narrowed by D1): a due reminder does **not** flash the
//! overlay or highlight a note card there — that is still a real feature with
//! its own design questions (how long does a flash last, does it repeat for a
//! snoozed-then-due reminder) that no milestone has scoped yet. The native
//! notification remains the alerting mechanism the plan's M4 line item names.
//! What D1 *does* add is the drawer's Panel: its Due today section is fed
//! from `surfaces::refresh`, so every reminder write here now refreshes the
//! ambient surfaces the same way a note write already does — not to animate
//! anything, just to keep that list from going stale.

use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use pinlo_core::model::now_ms;
use pinlo_core::{NoteStore, Reminder, ReminderAlert};
use pinlo_platform::sound::{self, Sound, Voice};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::AppState;

/// Emitted after a batch of due reminders has fired, so an open main window
/// reloads its upcoming-reminders list and note cards drop their due badge
/// without polling.
pub const FIRED_EVENT: &str = "pinlo://reminder-fired";

/// Never sleeps past this even with nothing due, so a reminder written
/// straight into the database file (sync, a future import) is picked up
/// within the hour rather than only on the next app restart. Comfortably
/// inside the idle-CPU budget: one wake a hour is noise next to the 8 ms
/// cursor poll the ambient surfaces already run whenever they're visible.
const MAX_SLEEP: Duration = Duration::from_secs(60 * 60);

/// How many characters of a note's body make it into the toast. Long enough
/// to be useful, short enough that a toast never wraps to something the OS
/// truncates awkwardly on its own.
const BODY_PREVIEW_CHARS: usize = 140;

/// Signalled by every reminder-mutating command so the scheduler thread stops
/// sleeping and recomputes what's next, instead of firing late by however
/// long was left on a sleep computed before the write happened.
#[derive(Default)]
pub struct Wake {
    generation: Mutex<u64>,
    condvar: Condvar,
}

impl Wake {
    pub fn notify(&self) {
        let mut guard = self.generation.lock().unwrap_or_else(|e| e.into_inner());
        *guard = guard.wrapping_add(1);
        self.condvar.notify_one();
    }
}

pub fn spawn<R: Runtime>(app: AppHandle<R>, wake: Arc<Wake>) {
    thread::Builder::new()
        .name("pinlo-reminders".into())
        .spawn(move || loop {
            let sleep_for = next_sleep(&app);

            let guard = wake.generation.lock().unwrap_or_else(|e| e.into_inner());
            let _ = wake
                .condvar
                .wait_timeout(guard, sleep_for)
                .unwrap_or_else(|e| e.into_inner());

            fire_due(&app);
        })
        .ok();
}

fn next_sleep<R: Runtime>(app: &AppHandle<R>) -> Duration {
    let next_due = app
        .state::<AppState>()
        .store
        .next_reminder_due_at()
        .ok()
        .flatten();

    let Some(next_due) = next_due else {
        return MAX_SLEEP;
    };

    let millis = (next_due - now_ms()).max(0) as u64;
    Duration::from_millis(millis).min(MAX_SLEEP)
}

/// One pass of the shared state machine (`pinlo_core::reminder_flow`): what
/// came due starts ringing (an alarm) or fires (a notification), and an
/// alarm rung past its cap becomes missed. Both kinds raise the Windows
/// notification as they start.
fn fire_due<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    let tick = match state.store.tick_reminders(now_ms()) {
        Ok(tick) => tick,
        Err(error) => {
            eprintln!("could not run the reminder scheduler: {error}");
            return;
        }
    };
    // Every pass, changed or not: a Snooze or Dismiss wakes this thread
    // without changing anything the tick itself does, and that wake is what
    // stops the sound.
    sync_sound(&tick.ringing);
    if !tick.changed() {
        return;
    }

    for reminder in tick.started_ringing.iter().chain(&tick.notified) {
        notify(app, reminder);
    }

    let changed = tick.started_ringing.len() + tick.notified.len() + tick.became_missed.len();
    let _ = app.emit(FIRED_EVENT, changed);
    // D1: a fired reminder completes or reschedules, either way changing
    // what the drawer's Due today section should show next.
    crate::surfaces::refresh(app);
}

/// What the core is sounding right now: the ringing reminder's id and its
/// sound. Compared on every pass so a loop already playing is not restarted.
static SOUNDING: Mutex<Option<(String, String)>> = Mutex::new(None);

/// Makes the speakers match the ringing set: the most recently started alarm
/// loops its sound until nothing is ringing, then the device is let go.
/// This runs on the scheduler thread, in the app core — no window needed.
fn sync_sound(ringing: &[Reminder]) {
    let want = ringing
        .iter()
        .filter(|r| r.alert == ReminderAlert::Alarm)
        .max_by_key(|r| r.ringing_since)
        .map(|r| (r.id.clone(), r.sound.clone()));

    let mut sounding = SOUNDING.lock().unwrap_or_else(|e| e.into_inner());
    if *sounding == want {
        return;
    }
    match &want {
        Some((_, chosen)) => play_or_chime(chosen, true),
        None => sound::stop(),
    }
    *sounding = want;
}

/// Plays a reminder's sound, or Chime when the user's file went missing or
/// will not decode: a reminder that makes no sound is worse than one with
/// the wrong sound. Only alarms sound, looping.
fn play_or_chime(chosen: &str, looping: bool) {
    if let Err(error) = sound::play(&Sound::from_setting(chosen), looping) {
        eprintln!("could not play {chosen}: {error}; falling back to Chime");
        let _ = sound::play(&Sound::Voice(Voice::Chime), looping);
    }
}

/// Plays a sound once, for the Alert popover's ▶. Refused while an alarm is
/// ringing — one sound device, and the alarm has it.
pub fn preview_sound(chosen: &str) -> Result<(), String> {
    if SOUNDING.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
        return Err("an alarm is ringing".into());
    }
    sound::play(&Sound::from_setting(chosen), false)
}

/// Stops a preview (the popover closed, or another ▶ was pressed). Leaves a
/// ringing alarm alone.
pub fn stop_sound_preview() {
    if SOUNDING.lock().unwrap_or_else(|e| e.into_inner()).is_none() {
        sound::stop();
    }
}

/// At launch, before the scheduler's first pass: a reminder that came due
/// while Pinlo was closed — or was ringing when it quit — is missed, not
/// rung late. The Missed card says so at next launch.
pub fn miss_overdue<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    match state.store.miss_overdue_reminders(now_ms()) {
        Ok(missed) if !missed.is_empty() => {
            println!(
                "{} reminder(s) came due while Pinlo was closed",
                missed.len()
            );
        }
        Ok(_) => {}
        Err(error) => eprintln!("could not sweep overdue reminders: {error}"),
    }
}

fn notify<R: Runtime>(app: &AppHandle<R>, reminder: &Reminder) {
    let note = app
        .state::<AppState>()
        .store
        .get_note(&reminder.note_id)
        .ok()
        .flatten();

    let title = note
        .as_ref()
        .map(|n| n.title.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "Reminder".to_string());
    let body = note.and_then(|n| toast_text(n.locked, &n.body_md));

    // The toast itself is silent. An alarm loops its sound from
    // `sync_sound` while this toast is up; Notification only makes no sound
    // at all (amending ADR 0020's "plays once").
    if let Err(error) = crate::toast::show(app, reminder, &title, body.as_deref()) {
        eprintln!("could not show a reminder notification: {error}");
    }
}

/// What the toast says under the title. Never a locked note's words:
///  a toast is seen by whoever is at the screen, with no PIN asked.
fn toast_text(locked: bool, body_md: &str) -> Option<String> {
    if locked {
        return None;
    }
    Some(preview(body_md)).filter(|text| !text.is_empty())
}

/// The first line of the body, cut to [`BODY_PREVIEW_CHARS`] — a toast is
/// read at a glance, not the note itself.
fn preview(body_md: &str) -> String {
    let first_line = body_md.lines().next().unwrap_or("").trim();
    match first_line.char_indices().nth(BODY_PREVIEW_CHARS) {
        Some((cut, _)) => format!("{}…", &first_line[..cut]),
        None => first_line.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_locked_note_says_nothing_in_its_toast() {
        assert_eq!(toast_text(true, "the alarm code is 4821"), None);
        assert_eq!(toast_text(false, "milk").as_deref(), Some("milk"));
        assert_eq!(toast_text(false, ""), None);
    }

    #[test]
    fn a_short_body_previews_unchanged() {
        assert_eq!(preview("milk, eggs"), "milk, eggs");
    }

    #[test]
    fn only_the_first_line_is_used() {
        assert_eq!(preview("line one\nline two"), "line one");
    }

    #[test]
    fn a_long_line_is_cut_with_an_ellipsis() {
        let long = "a".repeat(200);
        let shown = preview(&long);
        assert_eq!(shown.chars().count(), BODY_PREVIEW_CHARS + 1);
        assert!(shown.ends_with('…'));
    }

    #[test]
    fn an_empty_body_previews_empty() {
        assert_eq!(preview(""), "");
        assert_eq!(preview("\n\nsecond line"), "");
    }
}
