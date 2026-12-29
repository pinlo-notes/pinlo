//! The native surface host: the thread that owns Pinlo's own windows.
//!
//! Two layered windows — the [overlay](crate::overlay) and the
//! [drawer](crate::drawer) — share one message loop and one cursor poll.
//! Sharing is not a micro-optimisation: two poll threads would double the only
//! background work Pinlo does at idle, and the plan makes idle CPU a release
//! blocker.
//!
//! The platform-independent half of this module is the vocabulary below and
//! `shared.rs`, the host itself; `windows.rs` is the
//! only place Win32 appears.

mod shared;
mod windows;

use std::collections::BTreeMap;

use serde::Serialize;

use crate::appearance::Appearance;
use crate::drawer::{Anchor, DrawerAction};
use crate::geometry::{Monitor, Rect};
use crate::paint::NoteVisual;

/// Something the app asks the native surfaces to do.
#[derive(Debug, Clone)]
pub enum Command {
    /// Replace the notes drawn on the overlay.
    SetNotes(Vec<NoteVisual>),
    /// Reveal all / hide all.
    SetOverlayVisible(bool),
    SetDrawerVisible(bool),
    /// Ctrl+Shift+Alt+D: show the Drawer at the top centre of
    /// the screen under the pointer, saved there, with an outline that draws
    /// in round it, then grows and fades.
    RevealDrawer,
    /// Hold the Drawer open, New note lit, while the quick paper it dropped
    /// is up; released, it closes 400 ms after the pointer leaves.
    SetDrawerHeld(bool),
    /// Restore remembered drawer positions, and the screen it was last on.
    SetDrawerAnchors {
        anchors: BTreeMap<String, Anchor>,
        monitor: Option<String>,
    },
    /// The user's theme and typeface. "system" is resolved by the
    /// host against Windows' app mode, and again whenever that changes.
    SetAppearance(Appearance),
    /// An app came to the front: show the status card on its screen
    /// for 3 s — its name, and how many notes are shown for it and kept on
    /// desktop.
    ShowStatus {
        app: String,
        attached: usize,
        kept: usize,
    },
    /// Re-read the display arrangement.
    RefreshMonitors,
    Shutdown,
}

/// What a desktop square's menu asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoteMenuAction {
    /// Open the note at its emoji field.
    SetEmoji,
    /// Clear the emoji: the square shows its two letters again.
    RemoveEmoji,
    /// Open the note, as a click does.
    Open,
    /// Keep it open on the desktop as its whole card.
    KeepOpen,
    /// Back to its square.
    Shrink,
    /// An open card: stay at full strength while the user types, or fade
    /// with the rest again.
    FullStrength,
    /// An open card with pictures: show its text instead, or its pictures
    /// again.
    ShowText,
    /// Show on desktop off: the square goes.
    TakeOffDesktop,
}

/// One row of a square's or an open card's menu.
#[derive(Debug, Clone, PartialEq)]
pub struct NoteMenuRow {
    pub label: &'static str,
    pub action: NoteMenuAction,
    pub separator_before: bool,
    pub checked: bool,
}

/// The menu's rows: Open, then how it sits on the desktop (an open card's
/// toggle for full strength under its Shrink), then its emoji.
/// `pictures`: for an open card of a note with pictures, whether it shows its
/// text now (`Some(true)`) or its pictures (`Some(false)`); `None` otherwise.
pub fn note_menu_rows(
    is_open: bool,
    full_strength: bool,
    has_emoji: bool,
    pictures: Option<bool>,
    on_desktop: bool,
) -> Vec<NoteMenuRow> {
    let row = |label, action, separator_before, checked| NoteMenuRow {
        label,
        action,
        separator_before,
        checked,
    };
    let mut rows = vec![row("Open note", NoteMenuAction::Open, false, false)];
    if is_open {
        rows.push(row("Shrink to square", NoteMenuAction::Shrink, true, false));
        rows.push(row(
            "Stay at full strength",
            NoteMenuAction::FullStrength,
            false,
            full_strength,
        ));
        if let Some(text) = pictures {
            let label = if text { "Show pictures" } else { "Show text" };
            rows.push(row(label, NoteMenuAction::ShowText, false, false));
        }
    } else {
        rows.push(row(
            "Keep open on desktop",
            NoteMenuAction::KeepOpen,
            true,
            false,
        ));
    }
    rows.push(row(
        "Set emoji\u{2026}",
        NoteMenuAction::SetEmoji,
        true,
        false,
    ));
    if has_emoji {
        rows.push(row(
            "Remove emoji",
            NoteMenuAction::RemoveEmoji,
            false,
            false,
        ));
    }
    // Only a note kept on the desktop: one shown because it is attached to
    // the app in front isn't on the desktop to take off.
    if on_desktop {
        rows.push(row(
            "Take off the desktop",
            NoteMenuAction::TakeOffDesktop,
            true,
            false,
        ));
    }
    rows
}

/// Something a surface reports back.
#[derive(Debug, Clone)]
pub enum Event {
    /// A drag finished on the overlay. Persist this position.
    NoteMoved { id: String, rect: Rect },
    /// A note was clicked on the overlay without being dragged.
    NoteActivated { id: String },
    /// A square or an open card was double-clicked: keep it open on
    /// the desktop, or shrink it back to its square.
    NoteToggled { id: String },
    /// A click on a picture card's ‹ (-1) or › (1).
    NotePictureStep { id: String, step: i32 },
    /// A click on a note's peek: open its Edit form.
    NoteEditRequested { id: String },
    /// An open card was resized. Persist this size, px at 100 %.
    NoteResized { id: String, width: i32, height: i32 },
    /// A choice from a square's menu: the secondary button on a
    /// square opens it.
    NoteMenu { id: String, action: NoteMenuAction },
    /// The drawer was moved. Persist these, and the screen it is on.
    DrawerAnchorsChanged {
        anchors: BTreeMap<String, Anchor>,
        monitor: String,
    },
    /// The desktop changed shape.
    MonitorsChanged(Vec<Monitor>),
    /// The foreground application changed. Sampled on the window thread's
    /// existing poll and only emitted when the identifier actually
    /// changes — see [`foreground_changed`].
    ///
    /// `identifier` is empty when no application is focused (a normal state:
    /// the lock screen, an Alt-Tab in flight), not when detection is
    /// unsupported — an unsupported platform never emits this event at all,
    /// and `SurfaceReport::foreground_supported` is how a caller tells the
    /// two apart.
    ForegroundChanged {
        identifier: String,
        window_title: String,
    },
    /// One of the Drawer's four buttons, or the tab itself (Focus mode), was
    /// clicked.
    DrawerAction(DrawerAction),
}

/// Whether a freshly sampled foreground identifier differs from what was last
/// reported.
///
/// The guard that keeps [`Event::ForegroundChanged`] from firing on every
/// ~300 ms sample — only a real change is worth a store round-trip and a
/// repaint of the ambient surfaces. `None` means "nothing focused" or "not
/// sampled yet"; those are equal to each other and distinct from any `Some`.
pub fn foreground_changed(previous: &Option<String>, current: &Option<String>) -> bool {
    previous != current
}

/// A snapshot of both surfaces.
///
/// Written to disk by the desktop shell so `passthrough-harness.ps1` can aim
/// the cursor at a real note rectangle instead of guessing where one ended up.
/// The M0 verdict rests on that file existing; it is diagnostics, not spike
/// scaffolding, and it survives this milestone.
#[derive(Debug, Clone, Default, Serialize)]
pub struct SurfaceReport {
    pub overlay_visible: bool,
    pub overlay_passthrough: bool,
    pub overlay_dragging: bool,
    pub overlay_surface: Rect,
    pub overlay_polling: bool,
    /// Mouse messages the overlay window has received.
    ///
    /// Diagnostics, kept because it is what caught the drag latch not firing:
    /// a note that never moves is indistinguishable from a note whose window
    /// is not being told the button went down.
    pub overlay_mouse_messages: u64,
    pub drawer_visible: bool,
    /// The strip is open (the tab is the closed state), and held
    /// open by the quick paper.
    pub drawer_open: bool,
    pub drawer_held: bool,
    pub drawer_passthrough: bool,
    pub drawer_bounds: Rect,
    pub drawer_monitor: String,
    pub drawer_edge: String,
    pub monitors: Vec<Monitor>,
    pub regions: Vec<NoteRegion>,
    /// Executable name (or equivalent) of the application currently in the
    /// foreground, empty when none is focused or none has been sampled yet.
    pub foreground_app: String,
    pub foreground_window_title: String,
    /// Whether this host can answer the question at all. `false` with an
    /// empty `foreground_app` is "Wayland has no API for this"; `true` with
    /// an empty `foreground_app` is "nothing is focused right now". The UI
    /// must not conflate the two (M3's honesty requirement).
    pub foreground_supported: bool,
    /// The theme the surfaces are drawn in, resolved (`dark` / `light`), and
    /// the typeface pair (`comfortaa` / `outfit`) — F1.4, so a test can see
    /// a change in Settings reach the native side.
    pub theme: String,
    pub typeface: String,
    /// The open hover peek: whose, and the rectangle it covers.
    pub peek: Option<NoteRegion>,
    /// The smart rules: the typing fade, a full-screen app hiding the
    /// squares, and the status card's rectangle while it shows.
    pub overlay_faded: bool,
    pub overlay_suppressed: bool,
    pub status_card: Option<Rect>,
    /// The Drawer's tooltip while one shows: its label and its box.
    pub drawer_tip: Option<TipRegion>,
    /// A square's menu while it is open: each row's words and box.
    pub note_menu: Vec<TipRegion>,
    /// Times the Drawer's window was found away from where the model put it,
    /// and put back. Should stay 0.
    pub drawer_strays: u64,
    /// Ctrl+Shift+Alt+D's outline while it runs: its window's box.
    pub drawer_glow: Option<Rect>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TipRegion {
    pub label: String,
    pub rect: Rect,
}

#[derive(Debug, Clone, Serialize)]
pub struct NoteRegion {
    pub id: String,
    pub rect: Rect,
}

/// The window title the passthrough harness matches on.
///
/// Changing it silently turns `desktop/spike/passthrough-harness.ps1` into a
/// no-op that still reports a pass, so it is a shared constant rather than a
/// literal in two places.
pub const OVERLAY_WINDOW_TITLE: &str = "Pinlo overlay";
pub const DRAWER_WINDOW_TITLE: &str = "Pinlo drawer";
pub const DRAWER_TIP_WINDOW_TITLE: &str = "Pinlo drawer tip";
pub const MENU_WINDOW_TITLE: &str = "Pinlo menu";
pub const DRAWER_GLOW_WINDOW_TITLE: &str = "Pinlo drawer outline";

pub use self::shared::SurfaceHost;
pub use self::windows::spawn;

#[cfg(test)]
mod tests {
    use super::{foreground_changed, note_menu_rows, NoteMenuAction};

    #[test]
    fn the_native_windows_carry_the_public_name() {
        // A screen reader or a window list read "Pinlo overlay".
        for title in [
            super::OVERLAY_WINDOW_TITLE,
            super::DRAWER_WINDOW_TITLE,
            super::DRAWER_TIP_WINDOW_TITLE,
            super::MENU_WINDOW_TITLE,
            super::DRAWER_GLOW_WINDOW_TITLE,
        ] {
            assert!(title.starts_with("Pinlo "), "{title}");
        }
    }

    #[test]
    fn a_square_offers_to_keep_it_open_and_a_card_offers_full_strength() {
        let square = note_menu_rows(false, false, false, None, false);
        let labels: Vec<&str> = square.iter().map(|row| row.label).collect();
        assert_eq!(labels, ["Open note", "Keep open on desktop", "Set emoji…"]);

        // An open card's menu holds the toggle, ticked when it is on.
        let card = note_menu_rows(true, false, true, None, false);
        let labels: Vec<&str> = card.iter().map(|row| row.label).collect();
        assert_eq!(
            labels,
            [
                "Open note",
                "Shrink to square",
                "Stay at full strength",
                "Set emoji…",
                "Remove emoji"
            ]
        );
        let full = &card[2];
        assert_eq!(full.action, NoteMenuAction::FullStrength);
        assert!(!full.checked);
        assert!(note_menu_rows(true, true, false, None, false)[2].checked);
    }

    #[test]
    fn a_note_kept_on_the_desktop_can_be_taken_off_it() {
        // It took opening the note and its Show on desktop switch.
        for is_open in [false, true] {
            let rows = note_menu_rows(is_open, false, false, None, true);
            let last = rows.last().unwrap();
            assert_eq!(last.label, "Take off the desktop");
            assert_eq!(last.action, NoteMenuAction::TakeOffDesktop);
            assert!(last.separator_before);
        }
        // Shown only because it is attached to the app in front: not offered.
        let attached = note_menu_rows(false, false, false, None, false);
        assert!(attached
            .iter()
            .all(|row| row.action != NoteMenuAction::TakeOffDesktop));
    }

    #[test]
    fn a_card_with_pictures_offers_its_text_and_back() {
        // Showing its pictures, the card offers its text; showing its
        // text, its pictures. A square, or a card with no pictures, neither.
        let labels =
            |rows: Vec<super::NoteMenuRow>| rows.iter().map(|r| r.label).collect::<Vec<_>>();
        let pictures = labels(note_menu_rows(true, false, false, Some(false), false));
        assert_eq!(pictures[3], "Show text");
        let text = labels(note_menu_rows(true, false, false, Some(true), false));
        assert_eq!(text[3], "Show pictures");
        assert_eq!(
            note_menu_rows(true, false, false, Some(true), false)[3].action,
            NoteMenuAction::ShowText
        );
        assert!(
            !labels(note_menu_rows(false, false, false, Some(false), false)).contains(&"Show text")
        );
        assert!(!labels(note_menu_rows(true, false, false, None, false)).contains(&"Show text"));
    }

    #[test]
    fn no_change_is_not_reported() {
        assert!(!foreground_changed(&None, &None));
        assert!(!foreground_changed(
            &Some("code.exe".into()),
            &Some("code.exe".into())
        ));
    }

    #[test]
    fn a_different_app_is_a_change_in_either_direction() {
        assert!(foreground_changed(&None, &Some("code.exe".into())));
        assert!(foreground_changed(&Some("code.exe".into()), &None));
        assert!(foreground_changed(
            &Some("code.exe".into()),
            &Some("chrome.exe".into())
        ));
    }
}
