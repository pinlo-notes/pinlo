//! The Unfocused overlay's smart rules that need no window.
//!
//! **The typing fade.** While the user types in the app in front, the squares
//! fade to 30 %, and come back 1.5 s after the last keystroke (or at once on
//! hover — the painter's part). The maintainer ruled out a keyboard hook: no key is
//! ever read. The host samples the system's last-input time
//! (`GetLastInputInfo`) on its existing cursor poll, and input that arrives
//! while the pointer has not moved and no button is down counts as typing.
//! That is all [`TypingDetector`] is; it is pure so its rule is testable.
//!
//! One known false positive, accepted: a mouse wheel turned with the pointer
//! still is input without movement too, so scrolling fades the squares as
//! typing does. Telling the two apart would need a hook.

/// How far the squares fade while the user types.
pub const TYPING_FADE: f32 = 0.3;

/// How long after the last keystroke the squares stay faded.
pub const TYPING_HOLD_MS: u64 = 1_500;

/// Reads typing from the last-input time and the pointer, one sample a poll.
#[derive(Debug, Default, Clone)]
pub struct TypingDetector {
    last_input: Option<u32>,
    last_point: Option<(i32, i32)>,
    /// A button was down at the last sample: the input that follows (its
    /// release) is a click, not a keystroke.
    button_was_down: bool,
    typed_at: Option<u64>,
}

impl TypingDetector {
    /// One poll's sample: `input_tick` is the system's last-input time (any
    /// unit, compared only for change), `point` the cursor, `button_down`
    /// whether a mouse button is held, `now_ms` the host's clock.
    pub fn sample(&mut self, input_tick: u32, point: (i32, i32), button_down: bool, now_ms: u64) {
        let new_input = self.last_input.is_some_and(|tick| tick != input_tick);
        let still = self.last_point == Some(point);
        if new_input && still && !button_down && !self.button_was_down {
            self.typed_at = Some(now_ms);
        }
        self.last_input = Some(input_tick);
        self.last_point = Some(point);
        self.button_was_down = button_down;
    }

    /// Whether the user is typing now: a keystroke within [`TYPING_HOLD_MS`].
    pub fn typing(&self, now_ms: u64) -> bool {
        self.typed_at
            .is_some_and(|at| now_ms.saturating_sub(at) < TYPING_HOLD_MS)
    }

    /// Forgets any typing, as when Pinlo itself comes to the front.
    pub fn reset(&mut self) {
        self.typed_at = None;
    }
}

/// The status card's body: "Showing its 3 notes and 2 kept on desktop.",
/// worded for the counts. `None` when there is nothing to report — the card
/// is then not shown at all.
pub fn status_line(attached: usize, kept: usize) -> Option<String> {
    let notes = |n: usize| if n == 1 { "note" } else { "notes" };
    match (attached, kept) {
        (0, 0) => None,
        (a, 0) => Some(format!("Showing its {a} {}.", notes(a))),
        (0, k) => Some(format!("Showing {k} kept on desktop.")),
        (a, k) => Some(format!(
            "Showing its {a} {} and {k} kept on desktop.",
            notes(a)
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn input_with_the_pointer_still_is_typing() {
        let mut d = TypingDetector::default();
        d.sample(100, (500, 500), false, 0);
        d.sample(108, (500, 500), false, 8);
        assert!(d.typing(8));
    }

    #[test]
    fn input_that_moved_the_pointer_is_not_typing() {
        let mut d = TypingDetector::default();
        d.sample(100, (500, 500), false, 0);
        d.sample(108, (510, 503), false, 8);
        assert!(!d.typing(8));
    }

    #[test]
    fn a_click_without_moving_is_not_typing() {
        let mut d = TypingDetector::default();
        d.sample(100, (500, 500), false, 0);
        d.sample(108, (500, 500), true, 8);
        assert!(!d.typing(8));
    }

    #[test]
    fn the_release_that_ends_a_click_is_not_typing_either() {
        // Found live: a click spans several polls, and the sample after the
        // button comes up sees new input with nothing held and the pointer
        // still — exactly what typing looks like on its own.
        let mut d = TypingDetector::default();
        d.sample(100, (500, 500), false, 0);
        d.sample(101, (500, 500), true, 8);
        d.sample(102, (500, 500), true, 16);
        d.sample(103, (500, 500), false, 24);
        assert!(!d.typing(24));
        d.sample(104, (500, 500), false, 32);
        assert!(d.typing(32), "a keystroke after it still counts");
    }

    #[test]
    fn no_new_input_is_not_typing() {
        let mut d = TypingDetector::default();
        d.sample(100, (500, 500), false, 0);
        d.sample(100, (500, 500), false, 8);
        assert!(!d.typing(8));
    }

    #[test]
    fn the_fade_holds_for_1_5_s_after_the_last_keystroke() {
        let mut d = TypingDetector::default();
        d.sample(1, (0, 0), false, 0);
        d.sample(2, (0, 0), false, 1_000);
        assert!(d.typing(2_499));
        assert!(!d.typing(2_500));
        // Another keystroke restarts the hold.
        d.sample(3, (0, 0), false, 2_400);
        assert!(d.typing(3_800));
    }

    #[test]
    fn the_first_sample_is_never_typing() {
        // Nothing to compare the first last-input time against.
        let mut d = TypingDetector::default();
        d.sample(42, (0, 0), false, 0);
        assert!(!d.typing(0));
    }

    #[test]
    fn the_status_line_is_worded_for_its_counts() {
        assert_eq!(
            status_line(3, 2).as_deref(),
            Some("Showing its 3 notes and 2 kept on desktop.")
        );
        assert_eq!(
            status_line(1, 1).as_deref(),
            Some("Showing its 1 note and 1 kept on desktop.")
        );
        assert_eq!(status_line(2, 0).as_deref(), Some("Showing its 2 notes."));
        assert_eq!(
            status_line(0, 2).as_deref(),
            Some("Showing 2 kept on desktop.")
        );
        assert_eq!(status_line(0, 0), None);
    }
}
