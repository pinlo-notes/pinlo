//! A reminder's notification: Windows' toast,
//! and on Linux the same over D-Bus.
//!
//! Built here rather than through the notification plugin, whose toast had no
//! buttons, did nothing when clicked, and — run from a build folder — wore
//! PowerShell's name and icon. This one:
//!
//! - comes from Pinlo: its AppUserModelID is registered at launch with
//!   Pinlo's name and icon (`pinlo_platform::toast`), so every copy, installed
//!   or not, shows them;
//! - stays on screen until it is answered (the Reminder scenario) with
//!   **Snooze N min** (the reminder's own length) and **Dismiss**, which do
//!   what the Home ticket's buttons do;
//! - opens the note's View over the desktop when clicked, as a click on a
//!   desktop square does;
//! - is silent itself: an alarm loops its own sound while the toast is up
//!   (`reminders::sync_sound`); Notification only makes no sound at all
//!   (amending ADR 0020 decision 4).
//!
//! The answers arrive on Windows' thread pool while Pinlo runs, which it does
//! from the tray; one clicked in the Action Center after Pinlo has quit does
//! nothing, and the reminder is still there to answer at the next launch.

use std::path::PathBuf;

use pinlo_core::model::now_ms;
use pinlo_core::{NoteStore, Reminder, ReminderAlert};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::reminders::{Wake, FIRED_EVENT};
use crate::surfaces::{self, DesktopNote};
use crate::AppState;

const DISPLAY_NAME: &str = "Pinlo";
/// The app's icon, written out once for Windows to read.
const ICON: &[u8] = include_bytes!("../icons/128x128@2x.png");

const SNOOZE: &str = "snooze";
const DISMISS: &str = "dismiss";

/// At launch: Pinlo's name and icon on this copy's notifications.
pub fn register<R: Runtime>(app: &AppHandle<R>) {
    let Some(icon) = icon_path(app) else {
        eprintln!("could not write the notification icon");
        return;
    };
    if let Err(error) =
        pinlo_platform::toast::register_app_id(&app.config().identifier, DISPLAY_NAME, &icon)
    {
        eprintln!("{error}");
    }
}

/// The icon beside the app's data, rewritten only when this build's differs.
fn icon_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("notification-icon.png");
    if std::fs::read(&path).ok().as_deref() != Some(ICON) {
        std::fs::write(&path, ICON).ok()?;
    }
    Some(path)
}

/// Shows `reminder`'s notification: the note's title, the start of its text.
#[cfg(windows)]
pub fn show<R: Runtime>(
    app: &AppHandle<R>,
    reminder: &Reminder,
    title: &str,
    body: Option<&str>,
) -> Result<(), String> {
    use tauri_winrt_notification::{IconCrop, Scenario, Toast};

    let mut toast = Toast::new(&app.config().identifier)
        .title(title)
        .scenario(Scenario::Reminder)
        .sound(None)
        .add_button(
            &format!("Snooze {} min", reminder.snooze_minutes.max(1)),
            SNOOZE,
        )
        .add_button("Dismiss", DISMISS);
    if let Some(body) = body {
        toast = toast.text1(body);
    }
    if let Some(icon) = icon_path(app) {
        toast = toast.icon(&icon, IconCrop::Square, DISPLAY_NAME);
    }
    let handle = app.clone();
    let (id, note_id, alert) = (
        reminder.id.clone(),
        reminder.note_id.clone(),
        reminder.alert,
    );
    toast = toast.on_activated(move |action| {
        answer(
            &handle,
            &id,
            &note_id,
            alert,
            Answer::from(action.as_deref()),
        );
        Ok(())
    });
    toast.show().map_err(|error| error.to_string())
}

/// What the notification was answered with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Snooze,
    Dismiss,
    /// A click on the notification itself.
    Open,
}

impl From<Option<&str>> for Answer {
    fn from(action: Option<&str>) -> Self {
        match action {
            Some(SNOOZE) => Answer::Snooze,
            Some(DISMISS) => Answer::Dismiss,
            _ => Answer::Open,
        }
    }
}

/// What an answer does to the reminder, given where it stands now. A
/// notification has already moved on when it shows, so only Snooze touches
/// it; an alarm is answered as its Home ticket would be. Dismiss — or a click,
/// which means it was seen — only ever ends a ring or a miss: a notification
/// answered after the alarm was dealt with in the app must not skip the next
/// occurrence.
#[derive(Debug, PartialEq, Eq)]
pub enum Effect {
    Snooze,
    Dismiss,
    Nothing,
}

pub fn effect(answer: Answer, alert: ReminderAlert, now: Option<&Reminder>) -> Effect {
    match answer {
        Answer::Snooze => Effect::Snooze,
        Answer::Dismiss | Answer::Open => {
            let live = now.is_some_and(|r| r.ringing_since.is_some() || r.missed_at.is_some());
            if alert == ReminderAlert::Alarm && live {
                Effect::Dismiss
            } else {
                Effect::Nothing
            }
        }
    }
}

fn answer<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    note_id: &str,
    alert: ReminderAlert,
    answer: Answer,
) {
    let store = &app.state::<AppState>().store;
    let now = now_ms();
    let current = store.get_reminder(id).ok().flatten();
    let done = match effect(answer, alert, current.as_ref()) {
        Effect::Snooze => store.snooze_reminder_for(id, None, now).map(|_| true),
        Effect::Dismiss => store.dismiss_reminder(id, now).map(|_| true),
        Effect::Nothing => Ok(false),
    };
    match done {
        Ok(true) => {
            // As a command's write does: the scheduler stops the ring and
            // re-times itself, an open window reloads its reminders.
            app.state::<std::sync::Arc<Wake>>().notify();
            let _ = app.emit(FIRED_EVENT, 1);
            surfaces::refresh(app);
        }
        Ok(false) => {}
        Err(error) => eprintln!("could not answer reminder {id}: {error}"),
    }
    if answer == Answer::Open {
        // Off Windows' thread: the note's window is built on its own.
        let (handle, note) = (app.clone(), note_id.to_string());
        std::thread::spawn(move || {
            surfaces::open_note_on_desktop(&handle, &note, DesktopNote::View)
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reminder(ringing: bool, missed: bool) -> Reminder {
        let mut r: Reminder = serde_json::from_value(serde_json::json!({
            "id": "r", "note_id": "n", "kind": "clock", "fire_at": 0, "dtstart": 0, "rrule": null,
            "snooze_until": null, "state": "pending", "alert": "alarm", "sound": "chime",
            "snooze_minutes": 10, "ringing_since": null, "missed_at": null, "created_at": 0, "updated_at": 0
        }))
        .expect("a reminder");
        r.ringing_since = ringing.then_some(1);
        r.missed_at = missed.then_some(1);
        r
    }

    #[test]
    fn the_buttons_and_the_click_are_told_apart() {
        assert_eq!(Answer::from(Some("snooze")), Answer::Snooze);
        assert_eq!(Answer::from(Some("dismiss")), Answer::Dismiss);
        assert_eq!(Answer::from(None), Answer::Open);
    }

    #[test]
    fn snooze_always_snoozes() {
        assert_eq!(
            effect(Answer::Snooze, ReminderAlert::Notification, None),
            Effect::Snooze
        );
        assert_eq!(
            effect(
                Answer::Snooze,
                ReminderAlert::Alarm,
                Some(&reminder(true, false))
            ),
            Effect::Snooze
        );
    }

    #[test]
    fn dismiss_or_a_click_ends_a_ringing_or_missed_alarm() {
        for answer in [Answer::Dismiss, Answer::Open] {
            assert_eq!(
                effect(answer, ReminderAlert::Alarm, Some(&reminder(true, false))),
                Effect::Dismiss
            );
            assert_eq!(
                effect(answer, ReminderAlert::Alarm, Some(&reminder(false, true))),
                Effect::Dismiss
            );
        }
    }

    #[test]
    fn dismiss_never_skips_what_has_already_moved_on() {
        // A notification has fired and moved on; an alarm answered in the app is no longer ringing.
        assert_eq!(
            effect(
                Answer::Dismiss,
                ReminderAlert::Notification,
                Some(&reminder(false, false))
            ),
            Effect::Nothing
        );
        assert_eq!(
            effect(
                Answer::Dismiss,
                ReminderAlert::Alarm,
                Some(&reminder(false, false))
            ),
            Effect::Nothing
        );
        assert_eq!(
            effect(Answer::Open, ReminderAlert::Alarm, None),
            Effect::Nothing
        );
    }
}
