//! What happens to a reminder when it comes due, rings, is snoozed, dismissed,
//! rescheduled or ignored.
//!
//! Pure functions over a [`Reminder`] value, so the SQLite store, the
//! IndexedDB store and both schedulers (the desktop thread, the web tab's
//! timer) share one state machine instead of three copies of it. The store
//! methods that drive these (`NoteStore::tick_reminders` and friends) are
//! provided methods built on `get_reminder` + `save_reminder`.
//!
//! The states a card shows, and the fields that make them:
//!
//! | Card | Fields |
//! |---|---|
//! | Ringing | `ringing_since` set |
//! | Missed | `missed_at` set, not ringing |
//! | Snoozed | `state == Snoozed` |
//! | Upcoming / Next up / Notification only | `state == Pending` |
//!
//! A missed `Calendar` reminder has already moved on to its next occurrence
//! (the series keeps going), so it is `Pending` *and*
//! carries `missed_at` until the user dismisses the miss — or until that next
//! occurrence rings, which supersedes it.

use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::model::{
    Reminder, ReminderAlert, ReminderKind, ReminderState, Timestamp, MAX_SNOOZE_MINUTES,
    RING_CAP_MS,
};
use crate::recurrence;

const MINUTE_MS: Timestamp = 60 * 1000;

/// What one scheduler pass did, so the shell knows what to sound, what to
/// toast and when to wake next.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ReminderTick {
    /// Alarms that started ringing this pass.
    pub started_ringing: Vec<Reminder>,
    /// Notification-only reminders that fired this pass.
    pub notified: Vec<Reminder>,
    /// Alarms that rang past the cap and are now missed.
    pub became_missed: Vec<Reminder>,
    /// Everything ringing after this pass, including ones that started on an
    /// earlier pass — what the shell's sound should be playing.
    pub ringing: Vec<Reminder>,
    /// When the next pass is needed: the soonest due time or ring-cap expiry.
    pub next_wake: Option<Timestamp>,
}

impl ReminderTick {
    pub fn changed(&self) -> bool {
        !self.started_ringing.is_empty()
            || !self.notified.is_empty()
            || !self.became_missed.is_empty()
    }
}

/// When the scheduler next has to look at this reminder, if ever: its due
/// time, or — while it rings — when the ring cap runs out.
pub fn wake_at(reminder: &Reminder) -> Option<Timestamp> {
    if let Some(since) = reminder.ringing_since {
        return Some(since + RING_CAP_MS);
    }
    if reminder.state == ReminderState::Completed {
        return None;
    }
    Some(reminder.effective_due_at())
}

/// The reminder's time has come. An alarm starts ringing; a notification
/// fires and moves on exactly as reminders always have.
pub fn on_due(reminder: &mut Reminder, now: Timestamp) -> Result<()> {
    match reminder.alert {
        ReminderAlert::Alarm => {
            reminder.ringing_since = Some(now);
            // A new ring supersedes an older miss on the same series.
            reminder.missed_at = None;
        }
        ReminderAlert::Notification => {
            reminder.missed_at = None;
            advance(reminder, now)?;
        }
    }
    Ok(())
}

/// The occurrence just handled is done: a `Clock` reminder completes, a
/// `Calendar` one moves to its next occurrence after `after` (or completes
/// if its rule has run out). Clears any snooze and any ring. This is the
/// pre-F1.3 "fire" transition.
pub fn advance(reminder: &mut Reminder, after: Timestamp) -> Result<()> {
    reminder.snooze_until = None;
    reminder.ringing_since = None;
    match (reminder.kind, &reminder.rrule) {
        (ReminderKind::Calendar, Some(rule)) => {
            // A rule that can't be worked out (stored before today's checks,
            // or by hand) ends its series. An error here would fail the
            // scheduler's whole pass, every pass, and no other reminder
            // would fire.
            match recurrence::next_occurrence(rule, reminder.dtstart, after) {
                Ok(Some(next)) => {
                    reminder.fire_at = next;
                    reminder.state = ReminderState::Pending;
                }
                Ok(None) | Err(_) => reminder.state = ReminderState::Completed,
            }
        }
        _ => reminder.state = ReminderState::Completed,
    }
    Ok(())
}

/// Rang past the cap, or came due while Pinlo was closed: remember the
/// occurrence as missed and move on (a `Clock` reminder completes, a
/// `Calendar` series schedules its next occurrence).
pub fn miss(reminder: &mut Reminder, now: Timestamp) -> Result<()> {
    let occurrence = reminder.effective_due_at();
    advance(reminder, now)?;
    reminder.missed_at = Some(occurrence);
    Ok(())
}

/// Whether, at launch, this reminder came due while the app was not running
/// (or was ringing when it quit) and so is missed rather than rung late.
pub fn overdue_at_launch(reminder: &Reminder, now: Timestamp) -> bool {
    reminder.ringing_since.is_some()
        || (reminder.state != ReminderState::Completed && reminder.effective_due_at() <= now)
}

/// Snooze N min: stop ringing, come back in `minutes`.
pub fn snooze(reminder: &mut Reminder, now: Timestamp, minutes: u32) {
    let minutes = minutes.clamp(1, MAX_SNOOZE_MINUTES);
    snooze_until(reminder, now + Timestamp::from(minutes) * MINUTE_MS);
}

/// Snooze to an exact time — the M4 presets, and Reschedule on a `Calendar`
/// reminder (a one-off move of this occurrence, not of the series).
pub fn snooze_until(reminder: &mut Reminder, until: Timestamp) {
    reminder.state = ReminderState::Snoozed;
    reminder.snooze_until = Some(until);
    reminder.ringing_since = None;
    reminder.missed_at = None;
}

/// Dismiss, from whichever card it was pressed on.
///
/// - Missed: acknowledges the miss. Nothing else moves — a `Clock` reminder
///   is already complete, a `Calendar` series already rescheduled.
/// - Ringing or snoozed: this occurrence is handled; move on.
/// - Upcoming: skip this occurrence. A `Clock` reminder completes; a
///   `Calendar` one moves to the occurrence after this one.
pub fn dismiss(reminder: &mut Reminder, now: Timestamp) -> Result<()> {
    if reminder.missed_at.is_some() && reminder.ringing_since.is_none() {
        reminder.missed_at = None;
        return Ok(());
    }
    if reminder.ringing_since.is_some() || reminder.state == ReminderState::Snoozed {
        return advance(reminder, now);
    }
    let after = reminder.fire_at.max(now);
    advance(reminder, after)
}

/// Ring now (the snoozed card): end the snooze and make it due this instant,
/// so the scheduler's next pass — woken by the command — rings it.
pub fn ring_now(reminder: &mut Reminder, now: Timestamp) {
    reminder.state = ReminderState::Snoozed;
    reminder.snooze_until = Some(now);
    reminder.ringing_since = None;
    reminder.missed_at = None;
}

/// Reschedule… (the missed card's popover): a `Clock` reminder simply moves;
/// a `Calendar` one is snoozed to `at`, so the series itself keeps its rule.
pub fn reschedule(reminder: &mut Reminder, at: Timestamp) {
    reminder.ringing_since = None;
    reminder.missed_at = None;
    match reminder.kind {
        ReminderKind::Clock => {
            reminder.fire_at = at;
            reminder.dtstart = at;
            reminder.snooze_until = None;
            reminder.state = ReminderState::Pending;
        }
        ReminderKind::Calendar => snooze_until(reminder, at),
    }
}

/// One scheduler pass over every live reminder, applied in place. Returns
/// which ones changed (for the store to write back) alongside the report.
pub fn tick(reminders: &mut [Reminder], now: Timestamp) -> Result<(Vec<usize>, ReminderTick)> {
    let mut changed = Vec::new();
    let mut report = ReminderTick::default();

    for (index, reminder) in reminders.iter_mut().enumerate() {
        if let Some(since) = reminder.ringing_since {
            if since + RING_CAP_MS <= now {
                miss(reminder, now)?;
                changed.push(index);
                report.became_missed.push(reminder.clone());
            }
            continue;
        }
        if reminder.is_due(now) {
            on_due(reminder, now)?;
            changed.push(index);
            match reminder.ringing_since {
                Some(_) => report.started_ringing.push(reminder.clone()),
                None => report.notified.push(reminder.clone()),
            }
        }
    }

    report.ringing = reminders
        .iter()
        .filter(|r| r.ringing_since.is_some())
        .cloned()
        .collect();
    report.next_wake = reminders.iter().filter_map(wake_at).min();
    Ok((changed, report))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{DEFAULT_SOUND, LEGACY_SNOOZE_MINUTES};

    fn clock(fire_at: Timestamp, alert: ReminderAlert) -> Reminder {
        Reminder {
            id: "r".into(),
            note_id: "n".into(),
            kind: ReminderKind::Clock,
            fire_at,
            dtstart: fire_at,
            rrule: None,
            snooze_until: None,
            state: ReminderState::Pending,
            alert,
            sound: DEFAULT_SOUND.into(),
            snooze_minutes: LEGACY_SNOOZE_MINUTES,
            ringing_since: None,
            missed_at: None,
        }
    }

    const DAY: Timestamp = 24 * 60 * MINUTE_MS;

    fn daily(fire_at: Timestamp) -> Reminder {
        Reminder {
            kind: ReminderKind::Calendar,
            rrule: Some("FREQ=DAILY".into()),
            ..clock(fire_at, ReminderAlert::Alarm)
        }
    }

    #[test]
    fn a_rule_that_cannot_be_worked_out_ends_the_series() {
        // An error here failed the scheduler's whole pass.
        let mut r = Reminder {
            rrule: Some("FREQ=NOT_A_FREQUENCY".into()),
            ..daily(1_000)
        };
        advance(&mut r, 2_000).unwrap();
        assert_eq!(r.state, ReminderState::Completed);
    }

    #[test]
    fn one_bad_rule_does_not_stop_the_others_firing() {
        let bad = Reminder {
            id: "bad".into(),
            kind: ReminderKind::Calendar,
            rrule: Some("FREQ=NOT_A_FREQUENCY".into()),
            ..clock(1_000, ReminderAlert::Notification)
        };
        let good = Reminder {
            id: "good".into(),
            ..clock(1_000, ReminderAlert::Notification)
        };
        let mut list = vec![bad, good];
        let (changed, report) = tick(&mut list, 1_500).unwrap();
        assert_eq!(changed, vec![0, 1]);
        assert_eq!(report.notified.len(), 2);
        assert!(list.iter().all(|r| r.state == ReminderState::Completed));
        assert_eq!(report.next_wake, None, "nothing left to wake for");
    }

    #[test]
    fn a_due_alarm_starts_ringing_and_stays_pending() {
        let mut r = clock(1_000, ReminderAlert::Alarm);
        on_due(&mut r, 1_500).unwrap();
        assert_eq!(r.ringing_since, Some(1_500));
        assert_eq!(r.state, ReminderState::Pending);
        assert!(!r.is_due(2_000), "a ringing alarm is not due again");
        assert_eq!(wake_at(&r), Some(1_500 + RING_CAP_MS));
    }

    #[test]
    fn a_due_notification_fires_and_completes_as_before() {
        let mut r = clock(1_000, ReminderAlert::Notification);
        on_due(&mut r, 1_500).unwrap();
        assert_eq!(r.ringing_since, None);
        assert_eq!(r.state, ReminderState::Completed);
        assert_eq!(wake_at(&r), None);
    }

    #[test]
    fn an_alarm_ignored_past_the_cap_becomes_missed() {
        let mut list = vec![clock(1_000, ReminderAlert::Alarm)];
        let (_, first) = tick(&mut list, 1_000).unwrap();
        assert_eq!(first.started_ringing.len(), 1);
        assert_eq!(first.ringing.len(), 1);
        assert_eq!(first.next_wake, Some(1_000 + RING_CAP_MS));

        let (_, early) = tick(&mut list, 1_000 + RING_CAP_MS - 1).unwrap();
        assert!(!early.changed(), "still inside the cap");

        let (changed, capped) = tick(&mut list, 1_000 + RING_CAP_MS).unwrap();
        assert_eq!(changed, vec![0]);
        assert_eq!(capped.became_missed.len(), 1);
        assert!(capped.ringing.is_empty());
        let r = &list[0];
        assert_eq!(r.missed_at, Some(1_000));
        assert_eq!(r.ringing_since, None);
        assert_eq!(r.state, ReminderState::Completed);
    }

    #[test]
    fn a_missed_daily_reminder_keeps_its_series_and_rings_tomorrow() {
        let mut r = daily(DAY);
        on_due(&mut r, DAY).unwrap();
        miss(&mut r, DAY + RING_CAP_MS).unwrap();
        assert_eq!(r.missed_at, Some(DAY));
        assert_eq!(r.state, ReminderState::Pending);
        assert_eq!(r.fire_at, 2 * DAY);

        // The next occurrence rings, and supersedes the old miss.
        on_due(&mut r, 2 * DAY).unwrap();
        assert_eq!(r.missed_at, None);
        assert!(r.ringing_since.is_some());
    }

    #[test]
    fn snooze_stops_the_ring_and_comes_back_in_its_own_minutes() {
        let mut r = clock(1_000, ReminderAlert::Alarm);
        on_due(&mut r, 1_000).unwrap();
        snooze(&mut r, 2_000, 10);
        assert_eq!(r.ringing_since, None);
        assert_eq!(r.state, ReminderState::Snoozed);
        assert_eq!(r.effective_due_at(), 2_000 + 10 * MINUTE_MS);
        assert!(r.is_due(2_000 + 10 * MINUTE_MS));
    }

    #[test]
    fn ring_now_makes_a_snoozed_reminder_due_this_instant() {
        let mut r = clock(1_000, ReminderAlert::Alarm);
        snooze(&mut r, 1_000, 10);
        ring_now(&mut r, 5_000);
        assert!(r.is_due(5_000));
        let mut list = vec![r];
        let (_, report) = tick(&mut list, 5_000).unwrap();
        assert_eq!(report.started_ringing.len(), 1);
    }

    #[test]
    fn dismissing_a_ringing_clock_completes_it() {
        let mut r = clock(1_000, ReminderAlert::Alarm);
        on_due(&mut r, 1_000).unwrap();
        dismiss(&mut r, 1_200).unwrap();
        assert_eq!(r.state, ReminderState::Completed);
        assert_eq!(r.ringing_since, None);
        assert_eq!(r.missed_at, None);
    }

    #[test]
    fn dismissing_an_upcoming_daily_skips_just_that_occurrence() {
        let mut r = daily(DAY);
        dismiss(&mut r, 0).unwrap();
        assert_eq!(r.state, ReminderState::Pending);
        assert_eq!(r.fire_at, 2 * DAY);
    }

    #[test]
    fn dismissing_a_miss_only_acknowledges_it() {
        let mut r = daily(DAY);
        miss(&mut r, DAY + 1).unwrap();
        let next = r.fire_at;
        dismiss(&mut r, DAY + 2).unwrap();
        assert_eq!(r.missed_at, None);
        assert_eq!(r.fire_at, next, "the series is not skipped again");
        assert_eq!(r.state, ReminderState::Pending);
    }

    #[test]
    fn rescheduling_a_missed_clock_brings_it_back() {
        let mut r = clock(1_000, ReminderAlert::Alarm);
        miss(&mut r, 2_000).unwrap();
        reschedule(&mut r, 9_000);
        assert_eq!(r.state, ReminderState::Pending);
        assert_eq!(r.fire_at, 9_000);
        assert_eq!(r.missed_at, None);
    }

    #[test]
    fn rescheduling_a_calendar_moves_one_occurrence_not_the_rule() {
        let mut r = daily(DAY);
        reschedule(&mut r, DAY + 5_000);
        assert_eq!(r.state, ReminderState::Snoozed);
        assert_eq!(r.effective_due_at(), DAY + 5_000);
        assert_eq!(r.dtstart, DAY);
    }

    #[test]
    fn launch_marks_overdue_and_still_ringing_reminders_missed() {
        let due = clock(1_000, ReminderAlert::Notification);
        let future = clock(9_000, ReminderAlert::Alarm);
        let mut ringing = clock(1_000, ReminderAlert::Alarm);
        ringing.ringing_since = Some(1_000);
        assert!(overdue_at_launch(&due, 5_000));
        assert!(!overdue_at_launch(&future, 5_000));
        assert!(overdue_at_launch(&ringing, 5_000));
    }

    #[test]
    fn the_next_wake_is_the_soonest_due_time_or_cap() {
        let mut ringing = clock(1_000, ReminderAlert::Alarm);
        ringing.ringing_since = Some(1_000);
        let later = clock(10 * MINUTE_MS, ReminderAlert::Alarm);
        let mut list = vec![later, ringing];
        let (_, report) = tick(&mut list, 2_000).unwrap();
        assert_eq!(report.next_wake, Some(1_000 + RING_CAP_MS));
    }
}
