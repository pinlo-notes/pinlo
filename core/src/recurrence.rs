//! RRULE (RFC 5545) evaluation for `Calendar` reminders, isolated to this one
//! file so the `rrule` crate dependency (see docs/decisions.md.md for why it is a
//! dependency rather than hand-rolled) touches nothing else in the store.
//!
//! No timezone is stored on a reminder — `fire_at` and `dtstart` are epoch
//! milliseconds, like every other timestamp in the model. Recurrence is
//! evaluated in the machine's local timezone, via `chrono::Local`, so "every
//! day at 9 AM" keeps meaning 9 AM local across a DST transition rather than
//! drifting by an hour. That is a per-device interpretation, consistent with
//! reminders not being a sync concern in v1 ("Sync design").

use chrono::{DateTime, Local};
use rrule::{Frequency, RRule, RRuleSet, Tz, Unvalidated};

use crate::error::{Error, Result};
use crate::model::Timestamp;

/// The most periods (a rule's days, hours, weeks…) between a rule's anchor
/// and the time asked about, and the most occurrences, that one question
/// walks before giving up. A rule is walked from its anchor, oldest first,
/// so a far-off anchor or a dense rule could keep the asking thread busy for
/// minutes. 100,000 is 273 years of a daily reminder and 11 of an
/// hourly one; walking it takes about 40 ms in a release build
/// (measured).
const MAX_WALK: usize = 100_000;

const HOUR_MS: Timestamp = 3_600_000;
const DAY_MS: Timestamp = 24 * HOUR_MS;

/// At most how many of `rule`'s periods lie between `dtstart_ms` and
/// `until_ms`: the walk steps through each, even where it yields nothing.
/// Each period counted at its shortest (a 28-day month), so this never
/// undercounts.
fn periods(rule: &RRule, dtstart_ms: Timestamp, until_ms: Timestamp) -> Timestamp {
    let length = match rule.get_freq() {
        Frequency::Yearly => 365 * DAY_MS,
        Frequency::Monthly => 28 * DAY_MS,
        Frequency::Weekly => 7 * DAY_MS,
        Frequency::Daily => DAY_MS,
        Frequency::Hourly => HOUR_MS,
        Frequency::Minutely => 60_000,
        Frequency::Secondly => 1_000,
    };
    let every = length * Timestamp::from(rule.get_interval().max(1));
    until_ms.saturating_sub(dtstart_ms).max(0) / every
}

fn to_local(ms: Timestamp) -> Result<DateTime<Tz>> {
    let utc = DateTime::from_timestamp_millis(ms)
        .ok_or_else(|| Error::Invalid(format!("timestamp out of range: {ms}")))?;
    Ok(utc.with_timezone(&Local).with_timezone(&Tz::LOCAL))
}

fn from_local(dt: DateTime<Tz>) -> Timestamp {
    dt.timestamp_millis()
}

/// Parses and validates a rule against its anchor. A rule that repeats more
/// often than hourly is refused: no form writes one, and Pinlo's reminders
/// are not a stopwatch.
fn parse(rrule_text: &str, dtstart: DateTime<Tz>) -> Result<RRule> {
    let unvalidated: RRule<Unvalidated> = rrule_text
        .parse()
        .map_err(|e| Error::Invalid(format!("invalid RRULE: {e}")))?;
    let rule = unvalidated
        .validate(dtstart)
        .map_err(|e| Error::Invalid(format!("invalid RRULE: {e}")))?;
    // Validation fills an absent BYMINUTE / BYSECOND from the anchor, so more
    // than one value means the rule itself asked for several an hour.
    let dense = matches!(rule.get_freq(), Frequency::Minutely | Frequency::Secondly)
        || rule.get_by_minute().len() > 1
        || rule.get_by_second().len() > 1;
    if dense {
        return Err(Error::Invalid(
            "invalid RRULE: a reminder repeats at most every hour".to_string(),
        ));
    }
    Ok(rule)
}

/// Walks `rule`'s occurrences from its anchor, oldest first, handing each to
/// `take` until it returns `false` or the rule runs out. `until_ms` is the
/// latest time the caller needs. Gives up with an error rather than walk
/// more than [`MAX_WALK`] periods to get there, or yield more than
/// [`MAX_WALK`] occurrences.
fn walk(
    rule: RRule,
    dtstart_ms: Timestamp,
    until_ms: Timestamp,
    mut take: impl FnMut(DateTime<Tz>) -> bool,
) -> Result<()> {
    if periods(&rule, dtstart_ms, until_ms) > MAX_WALK as Timestamp {
        return Err(Error::Invalid(format!(
            "RRULE: more than {MAX_WALK} periods from its start"
        )));
    }
    // `limit()` keeps the crate's own guard against a rule that finds no
    // date for period after period (a 30th of February), which iterating
    // the set directly would otherwise turn off.
    let set = RRuleSet::new(to_local(dtstart_ms)?).rrule(rule).limit();
    for (steps, at) in (&set).into_iter().enumerate() {
        if steps >= MAX_WALK {
            return Err(Error::Invalid(format!(
                "RRULE: more than {MAX_WALK} occurrences from its start"
            )));
        }
        if !take(at) {
            break;
        }
    }
    Ok(())
}

/// Validates an RRULE string against its anchor without evaluating it —
/// what the UI calls before saving, so a typo in the rule is a form error
/// rather than a reminder that silently never fires again.
pub fn validate(rrule_text: &str, dtstart_ms: Timestamp) -> Result<()> {
    parse(rrule_text, to_local(dtstart_ms)?).map(|_| ())
}

/// The next occurrence of `rrule_text` (anchored at `dtstart_ms`) strictly
/// after `after_ms`. `None` means the rule has no more occurrences — a
/// `COUNT=`- or `UNTIL=`-bounded rule that has run out, which completes the
/// reminder instead of rescheduling it forever.
pub fn next_occurrence(
    rrule_text: &str,
    dtstart_ms: Timestamp,
    after_ms: Timestamp,
) -> Result<Option<Timestamp>> {
    let dtstart = to_local(dtstart_ms)?;
    // At or after `after_ms + 1 ms` is strictly after `after_ms`: the
    // occurrence that just fired is not returned as its own successor.
    let after = to_local(after_ms.saturating_add(1))?;
    let rule = parse(rrule_text, dtstart)?;

    let mut next = None;
    walk(rule, dtstart_ms, after_ms, |at| {
        if at >= after {
            next = Some(from_local(at));
        }
        next.is_none()
    })?;
    Ok(next)
}

/// Every occurrence of `rrule_text` (anchored at `dtstart_ms`) strictly after
/// `after_ms` and strictly before `before_ms`, oldest first, at most `limit`
/// of them — Expanded Home's week strip asks this for the days ahead
/// so a daily reminder gets a dot on each day, not only on the next one.
pub fn occurrences_between(
    rrule_text: &str,
    dtstart_ms: Timestamp,
    after_ms: Timestamp,
    before_ms: Timestamp,
    limit: u16,
) -> Result<Vec<Timestamp>> {
    if before_ms <= after_ms.saturating_add(1) || limit == 0 {
        return Ok(Vec::new());
    }
    let dtstart = to_local(dtstart_ms)?;
    // Nudged by a millisecond each and compared inclusively, so this range
    // is open at both ends, like `next_occurrence`'s.
    let after = to_local(after_ms.saturating_add(1))?;
    let before = to_local(before_ms.saturating_sub(1))?;
    let rule = parse(rrule_text, dtstart)?;

    let mut found = Vec::new();
    walk(rule, dtstart_ms, before_ms, |at| {
        if at > before {
            return false;
        }
        if at >= after {
            found.push(from_local(at));
        }
        found.len() < usize::from(limit)
    })?;
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn local_ms(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> Timestamp {
        Local
            .with_ymd_and_hms(y, mo, d, h, mi, 0)
            .single()
            .expect("an unambiguous local time")
            .timestamp_millis()
    }

    #[test]
    fn daily_advances_by_one_day() {
        let dtstart = local_ms(2026, 1, 1, 9, 0);
        let next = next_occurrence("FREQ=DAILY", dtstart, dtstart)
            .unwrap()
            .unwrap();
        assert_eq!(next, local_ms(2026, 1, 2, 9, 0));
    }

    #[test]
    fn weekly_interval_two_skips_the_off_week() {
        let dtstart = local_ms(2026, 1, 5, 9, 0); // a Monday
        let next = next_occurrence("FREQ=WEEKLY;INTERVAL=2", dtstart, dtstart)
            .unwrap()
            .unwrap();
        assert_eq!(next, local_ms(2026, 1, 19, 9, 0));
    }

    #[test]
    fn monthly_on_the_31st_skips_short_months() {
        // The RFC 5545 rule: a month with no 31st contributes no occurrence,
        // rather than clamping to the last day of that month.
        let dtstart = local_ms(2026, 1, 31, 9, 0);
        let next = next_occurrence("FREQ=MONTHLY", dtstart, dtstart)
            .unwrap()
            .unwrap();
        assert_eq!(next, local_ms(2026, 3, 31, 9, 0), "February has no 31st");
    }

    #[test]
    fn a_count_bounded_rule_eventually_has_no_more_occurrences() {
        let dtstart = local_ms(2026, 1, 1, 9, 0);
        let second = next_occurrence("FREQ=DAILY;COUNT=2", dtstart, dtstart)
            .unwrap()
            .unwrap();
        assert_eq!(second, local_ms(2026, 1, 2, 9, 0));

        let third = next_occurrence("FREQ=DAILY;COUNT=2", dtstart, second).unwrap();
        assert_eq!(third, None, "COUNT=2 has already produced both");
    }

    #[test]
    fn re_anchoring_to_a_later_occurrence_agrees_with_the_original_chain() {
        // The store advances a Calendar reminder by asking "what's next after
        // the occurrence that just fired", not by re-deriving from the true
        // DTSTART each time. This is the property that makes that safe: any
        // member of the sequence, used as `after`, yields the same tail.
        let dtstart = local_ms(2026, 1, 5, 9, 0);
        let rule = "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE";

        let first = next_occurrence(rule, dtstart, dtstart).unwrap().unwrap();
        let second_from_dtstart = next_occurrence(rule, dtstart, first).unwrap().unwrap();
        let second_from_first = next_occurrence(rule, first, first).unwrap().unwrap();

        assert_eq!(second_from_dtstart, second_from_first);
    }

    #[test]
    fn occurrences_between_lists_a_window_open_at_both_ends() {
        let dtstart = local_ms(2026, 10, 1, 9, 0);
        let days = occurrences_between(
            "FREQ=DAILY",
            dtstart,
            dtstart,
            local_ms(2026, 10, 4, 9, 0),
            100,
        )
        .unwrap();
        assert_eq!(
            days,
            vec![local_ms(2026, 10, 2, 9, 0), local_ms(2026, 10, 3, 9, 0)],
            "neither the 1st (== after) nor the 4th (== before) is inside"
        );
    }

    #[test]
    fn occurrences_between_honours_the_limit_and_an_empty_window() {
        let dtstart = local_ms(2026, 10, 1, 0, 0);
        let end = local_ms(2026, 10, 8, 0, 0);
        assert_eq!(
            occurrences_between("FREQ=HOURLY", dtstart, dtstart, end, 5)
                .unwrap()
                .len(),
            5
        );
        assert!(occurrences_between("FREQ=DAILY", dtstart, end, end, 5)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn a_rule_denser_than_hourly_is_refused() {
        // No form writes one, and one asked about a time far from its
        // anchor walked every occurrence in between, spinning the thread.
        let at = local_ms(2026, 1, 1, 9, 0);
        for rule in [
            "FREQ=SECONDLY",
            "FREQ=MINUTELY;INTERVAL=1",
            "FREQ=HOURLY;BYMINUTE=0,30",
            "FREQ=DAILY;BYSECOND=0,30",
        ] {
            assert!(validate(rule, at).is_err(), "{rule}");
            assert!(next_occurrence(rule, at, at).is_err(), "{rule}");
            assert!(
                occurrences_between(rule, at, at, at + 3_600_000, 10).is_err(),
                "{rule}"
            );
        }
        for rule in ["FREQ=HOURLY", "FREQ=DAILY;BYHOUR=9;BYMINUTE=30;BYSECOND=0"] {
            assert!(validate(rule, at).is_ok(), "{rule}");
        }
    }

    #[test]
    fn a_walk_past_the_cap_gives_up_instead_of_spinning() {
        // A rule is walked from its anchor, so a far-off one is a
        // long walk. 300 years of a daily rule is past the cap: an error.
        let now = local_ms(2026, 1, 1, 9, 0);
        let anchor = local_ms(1726, 1, 1, 9, 0);
        assert!(next_occurrence("FREQ=DAILY", anchor, now).is_err());
        assert!(occurrences_between("FREQ=DAILY", anchor, now, now + 7 * 86_400_000, 10).is_err());
        // 200 years is within it, and still answered.
        let within = local_ms(1826, 1, 1, 9, 0);
        assert_eq!(
            next_occurrence("FREQ=DAILY", within, now).unwrap(),
            Some(local_ms(2026, 1, 2, 9, 0))
        );
        // A sparse rule yields little but still steps through every period:
        // once a year is 300 occurrences, over 2.6 million hours.
        let sparse = "FREQ=HOURLY;BYMONTH=1;BYMONTHDAY=1;BYHOUR=9";
        assert!(next_occurrence(sparse, anchor, now).is_err());
        assert_eq!(
            next_occurrence(sparse, local_ms(2016, 1, 1, 9, 0), now).unwrap(),
            Some(local_ms(2027, 1, 1, 9, 0)),
            "ten years of hours is within it"
        );
    }

    #[test]
    fn an_invalid_rule_is_reported_rather_than_panicking() {
        assert!(validate("FREQ=NOT_A_FREQUENCY", local_ms(2026, 1, 1, 9, 0)).is_err());
    }

    #[test]
    fn a_valid_rule_passes_validation() {
        assert!(validate("FREQ=DAILY;INTERVAL=3", local_ms(2026, 1, 1, 9, 0)).is_ok());
    }
}
