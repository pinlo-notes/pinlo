//! The three snooze presets the plan names: 15 minutes, 1 hour, tomorrow.
//!
//! The shell sends a preset, not a timestamp — computing "now" belongs on the
//! side that owns the clock everyone else trusts, the same reason
//! `NoteStore::now_ms` stamps `updated_at` rather than a caller supplying it.
//!
//! `Tomorrow` is "the same wall-clock time, one calendar day later", not
//! "24 hours later" — those disagree across a DST transition, and disagreeing
//! by an hour is exactly the kind of reminder bug nobody notices until the
//! clocks change. It is computed in local time for the same reason
//! `recurrence` is: no timezone is stored on a reminder, and this device's
//! own clock is the only one in scope for v1.

use chrono::{Days, Local, TimeZone};
use serde::{Deserialize, Serialize};

use crate::model::Timestamp;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SnoozePreset {
    FifteenMinutes,
    OneHour,
    Tomorrow,
}

impl SnoozePreset {
    pub fn as_str(&self) -> &'static str {
        match self {
            SnoozePreset::FifteenMinutes => "fifteen_minutes",
            SnoozePreset::OneHour => "one_hour",
            SnoozePreset::Tomorrow => "tomorrow",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "fifteen_minutes" => Some(SnoozePreset::FifteenMinutes),
            "one_hour" => Some(SnoozePreset::OneHour),
            "tomorrow" => Some(SnoozePreset::Tomorrow),
            _ => None,
        }
    }
}

const MINUTE_MS: i64 = 60 * 1000;
const HOUR_MS: i64 = 60 * MINUTE_MS;

/// `from_ms` is almost always "now", but taking it as a parameter keeps this
/// testable without mocking the clock.
pub fn until(preset: SnoozePreset, from_ms: Timestamp) -> Timestamp {
    match preset {
        SnoozePreset::FifteenMinutes => from_ms + 15 * MINUTE_MS,
        SnoozePreset::OneHour => from_ms + HOUR_MS,
        SnoozePreset::Tomorrow => tomorrow(from_ms),
    }
}

/// Same local wall-clock time, one calendar day forward. Adding a plain
/// 24-hour `Duration` instead would land an hour off whenever a DST
/// transition falls in between — this adds a calendar day to the *local*
/// date and only then converts back to an instant, so the transition is
/// where it belongs: absorbed into the instant, not into the wall time the
/// user picked.
fn tomorrow(from_ms: Timestamp) -> Timestamp {
    let local = Local
        .timestamp_millis_opt(from_ms)
        .single()
        .unwrap_or_else(|| {
            // An ambiguous/invalid instant is not one `from_ms` (epoch millis)
            // can actually produce, but a flat 24h add is a reasonable fallback
            // over panicking on a reminder button.
            Local.timestamp_millis_opt(from_ms).earliest().unwrap_or(
                Local
                    .timestamp_millis_opt(from_ms + 24 * HOUR_MS)
                    .single()
                    .expect("a shifted instant resolves"),
            )
        });

    let Some(shifted_date) = local.date_naive().checked_add_days(Days::new(1)) else {
        return from_ms + 24 * HOUR_MS;
    };
    let naive = shifted_date.and_time(local.time());

    // The wall-clock instant may not exist (spring forward) or exist twice
    // (fall back). Nonexistent resolves to the next valid instant; ambiguous
    // picks the earlier of the two, matching how a clock reads during the
    // repeated hour.
    match Local.from_local_datetime(&naive) {
        chrono::LocalResult::Single(dt) => dt.timestamp_millis(),
        chrono::LocalResult::Ambiguous(earlier, _later) => earlier.timestamp_millis(),
        chrono::LocalResult::None => from_ms + 24 * HOUR_MS,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local_ms(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> Timestamp {
        Local
            .with_ymd_and_hms(y, mo, d, h, mi, 0)
            .single()
            .expect("an unambiguous local time")
            .timestamp_millis()
    }

    #[test]
    fn fifteen_minutes_is_fifteen_minutes() {
        let from = local_ms(2026, 6, 1, 9, 0);
        assert_eq!(
            until(SnoozePreset::FifteenMinutes, from),
            from + 15 * MINUTE_MS
        );
    }

    #[test]
    fn one_hour_is_one_hour() {
        let from = local_ms(2026, 6, 1, 9, 0);
        assert_eq!(until(SnoozePreset::OneHour, from), from + HOUR_MS);
    }

    #[test]
    fn tomorrow_is_the_same_wall_clock_time_the_next_day() {
        let from = local_ms(2026, 6, 1, 14, 30);
        let next = until(SnoozePreset::Tomorrow, from);
        assert_eq!(next, local_ms(2026, 6, 2, 14, 30));
    }

    #[test]
    fn tomorrow_across_a_month_boundary() {
        let from = local_ms(2026, 1, 31, 8, 0);
        assert_eq!(
            until(SnoozePreset::Tomorrow, from),
            local_ms(2026, 2, 1, 8, 0)
        );
    }

    #[test]
    fn a_preset_round_trips_through_its_string_form() {
        for preset in [
            SnoozePreset::FifteenMinutes,
            SnoozePreset::OneHour,
            SnoozePreset::Tomorrow,
        ] {
            assert_eq!(SnoozePreset::parse(preset.as_str()), Some(preset));
        }
    }

    #[test]
    fn an_unknown_preset_string_does_not_parse() {
        assert_eq!(SnoozePreset::parse("next_week"), None);
    }
}
