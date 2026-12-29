//! The overlay's behaviour, with no windowing system in it.
//!
//! Everything that decides *what the overlay does* — which note the pointer is
//! over, whether clicks should pass through, what a drag moves, where a note
//! lands when its monitor disappears — lives here and is plain Rust. The Win32
//! half in [`crate::host`] owns pixels and messages and nothing else.
//!
//! That split is what makes the four behaviours the M0 spike deferred testable
//! rather than eyeballed:
//!
//! - **the drag latch** — [`OverlayModel::pointer_down`] holds interactivity on
//!   for the whole gesture, so moving a note out from under the pointer cannot
//!   flip passthrough back on and drop the drag mid-way;
//! - **not stealing focus** — a window concern, handled by `WS_EX_NOACTIVATE`
//!   in the Win32 half, but the reason it matters is here: the overlay is never
//!   the thing the user is working in;
//! - **monitor hot-plug** — [`OverlayModel::set_monitors`] rescues notes whose
//!   screen went away;
//! - **pausing the poll** — [`OverlayModel::wants_pointer_polling`].

pub mod rules;

use crate::geometry::{monitor_at, virtual_bounds, Monitor, Rect};
use crate::paint::note::bottom_to_top;
use crate::paint::{card, NoteVisual};

/// Default size of a focus-mode card, in physical pixels at 100%. (The
/// overlay's own notes are squares since F1.4: [`crate::paint::SQUARE_SIZE`].)
pub const DEFAULT_NOTE_SIZE: (i32, i32) = (232, 148);
/// How long the pointer rests on a square before its peek opens.
pub const PEEK_DELAY_MS: u64 = 400;

/// How long a second click may follow the first to make a double-click,
/// until the host passes Windows' own setting ([`OverlayModel::set_double_click_ms`]).
pub const DOUBLE_CLICK_MS: u64 = 500;

/// Gap between auto-placed notes, and from the edge of the work area.
pub const AUTO_PLACE_GAP: i32 = 16;

/// A pointer sample, in physical virtual-screen pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pointer {
    pub x: i32,
    pub y: i32,
}

/// What the host has to do after feeding the model an event.
///
/// Returned rather than performed so the model stays free of side effects, and
/// so a test can assert "this gesture asks for a repaint and no persistence"
/// without a window existing.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Effects {
    /// The window's contents changed and need pushing to the screen.
    pub repaint: bool,
    /// The click-through flag should be set to this. `None` means unchanged.
    pub set_passthrough: Option<bool>,
    /// A drag finished: persist this note's new position.
    pub moved: Option<(String, Rect)>,
    /// A note was clicked without being dragged. On a square or an open
    /// card it comes once the double-click time has passed with no second
    /// click ([`OverlayModel::click_due`]); on a peek, at once.
    pub activated: Option<String>,
    /// A square or an open card was double-clicked: keep it open on
    /// the desktop, or shrink it back to its square.
    pub toggled: Option<String>,
    /// An open card was resized: persist this size, in px at 100 %.
    pub resized: Option<(String, (i32, i32))>,
    /// A click on a picture card's ‹ (-1) or › (1): show its previous
    /// or next picture, and remember it.
    pub picture_step: Option<(String, i32)>,
    /// A click on a note's peek: open the note's Edit form.
    pub edit: Option<String>,
}

impl Effects {
    fn repaint() -> Self {
        Effects {
            repaint: true,
            ..Default::default()
        }
    }
}

/// A drag in progress.
#[derive(Debug, Clone, PartialEq)]
struct Latch {
    note_id: String,
    /// Where inside the note the pointer grabbed it, so the note does not jump
    /// to centre itself under the cursor on the first move.
    grab_x: i32,
    grab_y: i32,
    /// The pointer position when the button went down. `pointer_moved` compares
    /// against this, not merely "was I called at all since the press" — the
    /// real host polls the cursor continuously and calls `pointer_moved` on
    /// every tick regardless of whether the pointer actually displaced, so a
    /// held-but-stationary click spans many calls, not zero.
    pressed_at: Pointer,
    /// Whether the pointer has actually moved since it went down. A press that
    /// never moves is a click, not a zero-distance drag.
    moved: bool,
    /// Where the note was when it was picked up: the dashed outline.
    from: Rect,
    /// The note's size at scale 1, so it grows or shrinks as it is dragged
    /// across monitors of different scales (a square is 56 px × the scale).
    base: (f32, f32),
    /// Pressed on the note's peek rather than its square: a click opens the
    /// note, and moving does not drag anything.
    on_peek: bool,
    /// Pressed on an open card's corner grip: moving resizes it, and
    /// `grab_x`/`grab_y` are the pointer's offset from its bottom-right.
    resizing: bool,
}

/// Everything the overlay knows.
#[derive(Debug, Default)]
pub struct OverlayModel {
    notes: Vec<NoteVisual>,
    monitors: Vec<Monitor>,
    visible: bool,
    hovered: Option<String>,
    latch: Option<Latch>,
    passthrough: bool,
    /// The host's clock, in milliseconds, set every poll ([`Self::set_clock`]).
    now_ms: u64,
    /// When the pointer arrived on the hovered square.
    hover_since: u64,
    /// The open peek: whose, and the rectangle it covers.
    peek: Option<(String, Rect)>,
    /// A note whose peek stays shut until the pointer leaves it: its menu or
    /// its form opened over it.
    peek_shut: Option<String>,
    /// The typing fade: squares drawn at 30 % until a hover.
    faded: bool,
    /// Hidden while a full-screen app is in front. Separate from
    /// `visible`, the user's own choice, which it never changes.
    suppressed: bool,
    /// A click on a square or card waiting to see whether a second makes it a
    /// double-click: whose, and when.
    pending_click: Option<(String, u64)>,
    double_click_ms: u64,
}

impl OverlayModel {
    pub fn new() -> Self {
        Self {
            visible: true,
            // Click-through until the first frame says otherwise. Starting the
            // other way round blanks the desktop for a frame.
            passthrough: true,
            double_click_ms: DOUBLE_CLICK_MS,
            ..Default::default()
        }
    }

    /// Windows' double-click time, read by the host.
    pub fn set_double_click_ms(&mut self, ms: u64) {
        self.double_click_ms = ms.clamp(100, 2000);
    }

    /// A single click whose double-click time has run out with no second
    /// click: it opens its note now. The host asks every poll.
    pub fn click_due(&mut self) -> Effects {
        match &self.pending_click {
            Some((_, at)) if self.now_ms.saturating_sub(*at) > self.double_click_ms => {
                let (id, _) = self.pending_click.take().expect("checked");
                // Its form opens: the peek goes.
                let shut = if self.hovered.as_deref() == Some(id.as_str()) {
                    self.shut_peek()
                } else {
                    Effects::default()
                };
                Effects {
                    activated: Some(id),
                    ..shut
                }
            }
            _ => Effects::default(),
        }
    }

    /// The open card being resized, if any.
    pub fn resizing(&self) -> Option<&str> {
        self.latch
            .as_ref()
            .filter(|latch| latch.resizing)
            .map(|latch| latch.note_id.as_str())
    }

    /// One note, to update in place: the host lays an open card out again
    /// while it is resized.
    pub fn note_mut(&mut self, id: &str) -> Option<&mut NoteVisual> {
        self.notes.iter_mut().find(|n| n.id == id)
    }

    pub fn notes(&self) -> &[NoteVisual] {
        &self.notes
    }

    pub fn monitors(&self) -> &[Monitor] {
        &self.monitors
    }

    pub fn hovered(&self) -> Option<&str> {
        self.hovered.as_deref()
    }

    pub fn is_visible(&self) -> bool {
        self.visible
    }

    /// Whether the squares are on screen: the user has the overlay on and no
    /// full-screen app has hidden it.
    pub fn is_shown(&self) -> bool {
        self.visible && !self.suppressed
    }

    pub fn is_suppressed(&self) -> bool {
        self.suppressed
    }

    pub fn is_faded(&self) -> bool {
        self.faded
    }

    /// The typing fade on or off. Only a real change repaints.
    pub fn set_faded(&mut self, faded: bool) -> Effects {
        if self.faded == faded {
            return Effects::default();
        }
        self.faded = faded;
        Effects::repaint()
    }

    /// A full-screen app came to the front (or left): hide the squares
    /// completely, without touching the user's own on/off.
    pub fn set_suppressed(&mut self, suppressed: bool) -> Effects {
        if self.suppressed == suppressed {
            return Effects::default();
        }
        self.suppressed = suppressed;
        if suppressed {
            self.latch = None;
            self.hovered = None;
            self.peek = None;
        }
        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    pub fn is_passthrough(&self) -> bool {
        self.passthrough
    }

    pub fn is_dragging(&self) -> bool {
        self.latch.is_some()
    }

    /// The note being dragged and where it was picked up from, once the
    /// pointer has actually moved — what the dashed outline is drawn from.
    /// A press that has not moved yet is not a drag, so it draws nothing.
    pub fn drag_origin(&self) -> Option<(&str, Rect)> {
        self.latch
            .as_ref()
            // A resize leaves the card where it is: nothing to outline.
            .filter(|latch| latch.moved && !latch.resizing)
            .map(|latch| (latch.note_id.as_str(), latch.from))
    }

    /// Sets the model's clock. The host calls this every poll, before the
    /// pointer, so the peek's 0.4 s is measured without a timer of its own.
    pub fn set_clock(&mut self, now_ms: u64) {
        self.now_ms = now_ms;
    }

    /// The square whose peek is due: the pointer has rested on it for
    /// [`PEEK_DELAY_MS`], nothing is being dragged, and its peek is not open.
    /// An open card has none: it already shows the note.
    pub fn peek_due(&self) -> Option<&NoteVisual> {
        let id = self.hovered.as_deref()?;
        if self.latch.is_some()
            || self.notes.iter().any(|n| n.id == id && n.card.is_some())
            || self.peek.as_ref().is_some_and(|(owner, _)| owner == id)
            || self.peek_shut.as_deref() == Some(id)
            || self.now_ms.saturating_sub(self.hover_since) < PEEK_DELAY_MS
        {
            return None;
        }
        self.notes.iter().find(|n| n.id == id)
    }

    /// Opens `id`'s peek over `rect` (the host lays it out and places it).
    /// The peek is read-only but not click-through: the pointer can rest on
    /// it, and a click on it opens the note.
    pub fn open_peek(&mut self, id: &str, rect: Rect) -> Effects {
        if self.hovered.as_deref() != Some(id) {
            return Effects::default();
        }
        self.peek = Some((id.to_string(), rect));
        Effects::repaint()
    }

    /// Shuts the open peek and keeps it shut until the pointer leaves its
    /// note: the note's menu or form has opened.
    pub fn shut_peek(&mut self) -> Effects {
        self.peek_shut = self.hovered.clone();
        if self.peek.take().is_some() {
            Effects::repaint()
        } else {
            Effects::default()
        }
    }

    /// Forgets a shut peek once the pointer is no longer on its note, however
    /// that came about: moved off it, the note gone from the desktop, or the
    /// Drawer in front. Kept, it would stay shut when the note came back.
    fn forget_shut_peek(&mut self) {
        if self.peek_shut != self.hovered {
            self.peek_shut = None;
        }
    }

    /// The open peek, if any: whose, and where.
    pub fn peek(&self) -> Option<(&str, Rect)> {
        self.peek.as_ref().map(|(id, rect)| (id.as_str(), *rect))
    }

    /// What is under a point: the open peek first (it is drawn on top), then
    /// the topmost square. Both answer with the note's id.
    fn hit(&self, x: i32, y: i32) -> Option<(String, bool)> {
        if let Some((id, rect)) = &self.peek {
            if rect.contains(x, y) || self.peek_corridor().is_some_and(|c| c.contains(x, y)) {
                return Some((id.clone(), true));
            }
        }
        self.note_at(x, y).map(|n| (n.id.clone(), false))
    }

    /// The gap between a square and its open peek, as tall as the square.
    /// Counted as the peek, or the pointer would leave both on its way across
    /// and the peek would close before it could be reached.
    fn peek_corridor(&self) -> Option<Rect> {
        let (id, peek) = self.peek.as_ref()?;
        let square = self.notes.iter().find(|n| &n.id == id)?.rect;
        let (left, right) = if peek.right() <= square.x {
            (peek.right(), square.x)
        } else {
            (square.right(), peek.x)
        };
        (right > left).then(|| Rect::new(left, square.y, right - left, square.height))
    }

    /// The rectangle the overlay window covers: every monitor, as one window
    /// rather than one per monitor.
    pub fn surface_bounds(&self) -> Rect {
        virtual_bounds(&self.monitors)
    }

    /// Whether the cursor poll thread has anything to do.
    ///
    /// The M0 spike ran it unconditionally, including while the overlay was
    /// hidden — item 5 on its deferred list. A hidden overlay has no clickable
    /// rectangles, so every sample is guaranteed to find nothing.
    pub fn wants_pointer_polling(&self) -> bool {
        self.visible && !self.notes.is_empty()
    }

    /// Replaces the whole note set — the store is the source of truth and the
    /// overlay never edits its own copy except while dragging.
    ///
    /// A drag in progress survives if its note is still present, so a note
    /// being saved underneath the user's hand does not drop the gesture.
    pub fn set_notes(&mut self, notes: Vec<NoteVisual>) -> Effects {
        self.notes = notes;
        self.fit_notes();

        if let Some(latch) = &self.latch {
            if !self.notes.iter().any(|n| n.id == latch.note_id) {
                self.latch = None;
            }
        }
        if let Some(id) = &self.hovered {
            if !self.notes.iter().any(|n| &n.id == id) {
                self.hovered = None;
            }
        }
        self.forget_shut_peek();
        if let Some((id, _)) = &self.peek {
            if self.hovered.as_ref() != Some(id) {
                self.peek = None;
            }
        }

        // A note deleted from another window while the pointer was on it would
        // otherwise leave the flag off, and an invisible overlay swallowing
        // every click on the desktop until the pointer happened to move.
        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// Monitor hot-plug: a display was added, removed, moved, or rescaled.
    ///
    /// Notes are pulled back inside the new virtual bounds. Item 4 on the M0
    /// spike's deferred list — previously a note on an unplugged monitor stayed
    /// at coordinates that no longer existed, which is indistinguishable from
    /// the note having been deleted.
    pub fn set_monitors(&mut self, monitors: Vec<Monitor>) -> Effects {
        self.monitors = monitors;
        self.fit_notes();
        Effects::repaint()
    }

    /// Where each note is shown: inside the work area of the
    /// screen holding most of it, so no part of it is off the edge or under
    /// the taskbar. A note on no screen at all (its screen unplugged, or a
    /// position saved off every screen) is lost: it comes back at the next
    /// free place, as a never-placed one does, not flush in a corner. Only
    /// what is shown moves; the saved position is kept for when its screen
    /// comes back.
    ///
    /// A square is sized for the screen at its top-left corner (the shell's
    /// `square_side`); moved onto another screen, it takes that screen's
    /// size. An open card keeps its size: its text is laid out at its scale.
    fn fit_notes(&mut self) {
        if self.monitors.is_empty() {
            return;
        }
        let mut lost = Vec::new();
        for (index, note) in self.notes.iter_mut().enumerate() {
            let Some(screen) = screen_holding(note.rect, &self.monitors) else {
                lost.push(index);
                continue;
            };
            let mut rect = note.rect;
            if note.card.is_none() {
                let sized_for = monitor_at(&self.monitors, rect.x, rect.y).map_or(1.0, |m| m.scale);
                if sized_for > 0.0 && (sized_for - screen.scale).abs() > 1e-6 {
                    let factor = screen.scale / sized_for;
                    rect.width = (rect.width as f64 * factor).round() as i32;
                    rect.height = (rect.height as f64 * factor).round() as i32;
                }
            }
            note.rect = rect.clamp_into(&screen.work_area);
        }
        for index in lost {
            let size = (self.notes[index].rect.width, self.notes[index].rect.height);
            let taken: Vec<Rect> = self
                .notes
                .iter()
                .enumerate()
                .filter(|(other, _)| *other != index)
                .map(|(_, note)| note.rect)
                .collect();
            self.notes[index].rect = free_place(&self.monitors, size, &taken);
        }
    }

    /// Reveal-all / hide-all, from the hotkey, the tray, or the drawer.
    pub fn set_visible(&mut self, visible: bool) -> Effects {
        if self.visible == visible {
            return Effects::default();
        }
        self.visible = visible;

        if !visible {
            // A hidden overlay must not keep the pointer: releasing the latch
            // and the hover is what stops a hide mid-drag leaving the flag off
            // forever.
            self.latch = None;
            self.hovered = None;
            self.peek = None;
        }

        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// The note under a point, topmost first: the painter's stacking order
    /// ([`bottom_to_top`]) read backwards, so open cards before squares.
    pub fn note_at(&self, x: i32, y: i32) -> Option<&NoteVisual> {
        bottom_to_top(&self.notes)
            .rev()
            .find(|n| n.rect.contains(x, y))
    }

    pub fn pointer_moved(&mut self, at: Pointer) -> Effects {
        if !self.is_shown() {
            return Effects::default();
        }

        if let Some(latch) = &mut self.latch {
            // The real host polls the cursor continuously and calls this on
            // every tick, including while the button is held perfectly still —
            // a human click spans many ticks at 8ms each. Only a pointer
            // position that actually differs from the press counts as a drag;
            // merely being called again does not.
            if at != latch.pressed_at {
                latch.moved = true;
            }
            if latch.on_peek {
                return Effects::default();
            }
            if latch.resizing {
                // The corner follows the pointer, inside the card's limits.
                if latch.moved {
                    if let Some(note) = self.notes.iter_mut().find(|n| n.id == latch.note_id) {
                        let scale = note.scale();
                        let picture = note.card.as_ref().filter(|c| c.pictures.is_some());
                        let ((min_w, min_h), (max_w, max_h)) = if picture.is_some() {
                            card::picture_limits(scale)
                        } else {
                            card::limits(scale)
                        };
                        let width = (at.x + latch.grab_x - note.rect.x) as f32;
                        let height = (at.y + latch.grab_y - note.rect.y) as f32;
                        let width = width.clamp(min_w, max_w);
                        // One picture keeps its shape: the corner follows the
                        // pointer's width.
                        let height = match picture.and_then(|c| c.aspect) {
                            Some(aspect) => card::locked_height(width, scale, aspect),
                            None => height,
                        };
                        note.rect.width = width.round() as i32;
                        note.rect.height = height.clamp(min_h, max_h).round() as i32;
                    }
                }
                return Effects::repaint();
            }
            // A drag closes the peek: the note is on the move.
            self.peek = None;
            let bounds = virtual_bounds(&self.monitors);
            let scale = monitor_at(&self.monitors, at.x, at.y)
                .map(|m| m.scale as f32)
                .unwrap_or(1.0);
            let note_id = latch.note_id.clone();

            if let Some(note) = self.notes.iter_mut().find(|n| n.id == note_id) {
                let width = (latch.base.0 * scale).round() as i32;
                let height = (latch.base.1 * scale).round() as i32;
                if width != note.rect.width && note.rect.width > 0 {
                    // Keep the grab point at the same fraction of the note.
                    latch.grab_x = latch.grab_x * width / note.rect.width;
                    latch.grab_y = latch.grab_y * height / note.rect.height.max(1);
                }
                let moved = Rect::new(at.x - latch.grab_x, at.y - latch.grab_y, width, height);
                note.rect = if bounds.is_empty() {
                    moved
                } else {
                    moved.clamp_into(&bounds)
                };
            }
            return Effects::repaint();
        }

        let hovered = self.hit(at.x, at.y).map(|(id, _)| id);
        if hovered == self.hovered {
            return Effects::default();
        }
        self.hovered = hovered;
        self.hover_since = self.now_ms;
        self.forget_shut_peek();
        // The peek closes once the pointer has left both its square and it.
        if self.peek.as_ref().map(|(id, _)| id) != self.hovered.as_ref() {
            self.peek = None;
        }

        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// The pointer is over something in front of the overlay — today, the
    /// drawer — so the overlay must give up its hover even though the cursor is
    /// geometrically inside a note.
    ///
    /// Separate from a move to nowhere because "the pointer left" and "the
    /// pointer is at some coordinate off-screen" are different claims, and
    /// faking the second to mean the first is how a sentinel coordinate ends up
    /// being load-bearing.
    pub fn pointer_occluded(&mut self) -> Effects {
        if self.latch.is_some() || self.hovered.is_none() {
            return Effects::default();
        }
        self.hovered = None;
        self.peek = None;
        self.forget_shut_peek();

        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// Pointer button down. Starts the drag latch if it landed on a note.
    ///
    /// This is item 1 on the M0 spike's deferred list, and the reason the
    /// checklist reorder in M1 shipped as buttons rather than drag: without a
    /// latch, dragging a note moves the pointer out of the note's published
    /// rectangle mid-gesture, passthrough flips on, and the drag is dropped.
    pub fn pointer_down(&mut self, at: Pointer) -> Effects {
        if !self.is_shown() {
            return Effects::default();
        }
        let Some((id, on_peek)) = self.hit(at.x, at.y) else {
            return Effects::default();
        };
        let Some(rect) = self.notes.iter().find(|n| n.id == id).map(|n| n.rect) else {
            return Effects::default();
        };

        let scale = monitor_at(&self.monitors, rect.x, rect.y)
            .map(|m| m.scale as f32)
            .unwrap_or(1.0);
        // An open card's bottom-right corner resizes it.
        let resizing =
            !on_peek
                && self.notes.iter().find(|n| n.id == id).is_some_and(|n| {
                    n.card.is_some() && card::on_grip(n.rect, n.scale(), at.x, at.y)
                });
        let (grab_x, grab_y) = if resizing {
            (rect.right() - at.x, rect.bottom() - at.y)
        } else {
            (at.x - rect.x, at.y - rect.y)
        };
        self.latch = Some(Latch {
            note_id: id.clone(),
            grab_x,
            grab_y,
            pressed_at: at,
            moved: false,
            from: rect,
            base: (rect.width as f32 / scale, rect.height as f32 / scale),
            on_peek,
            resizing,
        });
        self.hovered = Some(id);

        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    pub fn pointer_up(&mut self, at: Pointer) -> Effects {
        let Some(latch) = self.latch.take() else {
            return Effects::default();
        };

        let mut effects = Effects::repaint();
        let note = self.notes.iter().find(|n| n.id == latch.note_id);

        let released_on = self.hit(at.x, at.y).map(|(id, _)| id);
        let arrow = note.and_then(|n| {
            let card = n.card.as_ref()?;
            if n.pictures.is_empty() {
                return None;
            }
            card::picture_arrow_at(
                n.rect,
                n.scale(),
                card.picture_count,
                latch.pressed_at.x,
                latch.pressed_at.y,
            )
        });
        if latch.on_peek {
            // A click on the peek opens its note's Edit — if it was let
            // go there.
            if released_on.as_deref() == Some(latch.note_id.as_str()) {
                effects.edit = note.map(|n| n.id.clone());
            }
        } else if let (false, Some(step)) = (latch.moved, arrow) {
            // ‹ or › on a picture card: its picture steps; nothing opens.
            effects.picture_step = note.map(|n| (n.id.clone(), step));
        } else if latch.moved && latch.resizing {
            effects.resized = note.map(|n| {
                let s = n.scale();
                let size = (
                    (n.rect.width as f32 / s).round() as i32,
                    (n.rect.height as f32 / s).round() as i32,
                );
                (n.id.clone(), size)
            });
        } else if latch.moved {
            effects.moved = note.map(|n| (n.id.clone(), n.rect));
        } else if let Some(id) = note.map(|n| n.id.clone()) {
            // A click waits for a possible second: two on the same note
            // inside the double-click time toggle it open or back to a square;
            // one alone opens the note once the time has passed.
            match self.pending_click.take() {
                Some((first, when))
                    if first == id && self.now_ms.saturating_sub(when) <= self.double_click_ms =>
                {
                    effects.toggled = Some(id);
                }
                earlier => {
                    // A click on another note first lets the earlier one through.
                    effects.activated = earlier.map(|(first, _)| first);
                    self.pending_click = Some((id, self.now_ms));
                }
            }
        }

        // The pointer may have left the note during the drag; recompute rather
        // than assuming the note is still under it.
        let previous = self.hovered.clone();
        self.hovered = released_on;
        if self.hovered != previous {
            self.hover_since = self.now_ms;
        }
        if self.peek.as_ref().map(|(id, _)| id) != self.hovered.as_ref() {
            self.peek = None;
        }
        if effects.edit.is_some() {
            // A click on the peek opened the note's form.
            self.peek = None;
            self.peek_shut = self.hovered.clone();
        } else {
            self.forget_shut_peek();
        }
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// The passthrough flag the window should now carry, or `None` if it is
    /// already right.
    ///
    /// Interactive exactly when the overlay is visible and either the pointer
    /// is over a note or a drag is latched.
    fn settle_passthrough(&mut self) -> Option<bool> {
        let wanted = !(self.is_shown() && (self.latch.is_some() || self.hovered.is_some()));
        if wanted == self.passthrough {
            return None;
        }
        self.passthrough = wanted;
        Some(wanted)
    }
}

/// Positions for notes that have never been placed.
///
/// Tiles them across the primary monitor's work area, filling columns
/// top-to-bottom then wrapping. Deterministic, so a note keeps its slot between
/// runs until the user drags it somewhere.
pub fn auto_place(monitors: &[Monitor], index: usize, size: (i32, i32)) -> Rect {
    let area = monitors
        .iter()
        .find(|m| m.is_primary)
        .or_else(|| monitors.first())
        .map(|m| m.work_area)
        .unwrap_or(Rect::new(0, 0, 1920, 1080));

    let step_x = size.0 + AUTO_PLACE_GAP;
    let step_y = size.1 + AUTO_PLACE_GAP;
    let rows = ((area.height - AUTO_PLACE_GAP) / step_y).max(1);

    let column = index as i32 / rows;
    let row = index as i32 % rows;

    Rect::new(
        area.x + AUTO_PLACE_GAP + column * step_x,
        area.y + AUTO_PLACE_GAP + row * step_y,
        size.0,
        size.1,
    )
    .clamp_into(&area)
}

/// `rect` inside the work area of the screen it overlaps most, or `None`
/// when it is on no screen.
/// The screen holding most of `rect`, if any holds part of it.
fn screen_holding(rect: Rect, monitors: &[Monitor]) -> Option<&Monitor> {
    monitors
        .iter()
        .map(|monitor| (overlap(&rect, &monitor.bounds), monitor))
        .filter(|(area, _)| *area > 0)
        .max_by_key(|(area, _)| *area)
        .map(|(_, monitor)| monitor)
}

fn overlap(a: &Rect, b: &Rect) -> i64 {
    let width = a.right().min(b.right()) - a.x.max(b.x);
    let height = a.bottom().min(b.bottom()) - a.y.max(b.y);
    if width <= 0 || height <= 0 {
        return 0;
    }
    width as i64 * height as i64
}

/// How many of [`auto_place`]'s places a lost note tries before it settles
/// for the first: more than a screen holds, so a full one doesn't loop long.
const FREE_PLACE_TRIES: usize = 512;

/// The first of [`auto_place`]'s places that no note in `taken` covers.
fn free_place(monitors: &[Monitor], size: (i32, i32), taken: &[Rect]) -> Rect {
    (0..FREE_PLACE_TRIES)
        .map(|index| auto_place(monitors, index, size))
        .find(|place| !taken.iter().any(|rect| rect.intersects(place)))
        .unwrap_or_else(|| auto_place(monitors, 0, size))
}

/// Where a point falls, for the drawer's "remember my position per monitor".
pub fn monitor_name_at(monitors: &[Monitor], x: i32, y: i32) -> Option<String> {
    monitor_at(monitors, x, y).map(|m| m.name.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paint::Color;

    fn monitor(name: &str, bounds: Rect, primary: bool) -> Monitor {
        Monitor {
            name: name.into(),
            id: String::new(),
            bounds,
            work_area: bounds,
            scale: 1.0,
            is_primary: primary,
        }
    }

    fn two_screens() -> Vec<Monitor> {
        vec![
            monitor("DISPLAY1", Rect::new(0, 0, 1920, 1080), true),
            monitor("DISPLAY2", Rect::new(-2560, -521, 2560, 1600), false),
        ]
    }

    fn visual(id: &str, rect: Rect) -> NoteVisual {
        NoteVisual {
            id: id.into(),
            rect,
            color: Color::rgb(255, 244, 184),
            opacity: 1.0,
            title: id.into(),
            kept_on_desktop: false,
            reminder: false,
            attached: false,
            peek: Default::default(),
            emoji: None,
            card: None,
            pictures: Vec::new(),
            thumb: None,
        }
    }

    /// A release that is a single click: let the double-click time pass.
    fn click_up(model: &mut OverlayModel, at: Pointer) -> Effects {
        let mut effects = model.pointer_up(at);
        assert_eq!(
            effects.activated, None,
            "a click waits for a possible second"
        );
        let now = model.now_ms;
        model.set_clock(now + DOUBLE_CLICK_MS + 1);
        effects.activated = model.click_due().activated;
        effects
    }

    fn model() -> OverlayModel {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![
            visual("a", Rect::new(100, 100, 200, 120)),
            visual("b", Rect::new(600, 400, 200, 120)),
        ]);
        model
    }

    fn at(x: i32, y: i32) -> Pointer {
        Pointer { x, y }
    }

    #[test]
    fn the_overlay_is_click_through_until_the_pointer_finds_a_note() {
        let mut model = model();
        assert!(model.is_passthrough());

        let effects = model.pointer_moved(at(50, 50));
        assert_eq!(effects.set_passthrough, None, "still nothing under it");
        assert!(model.is_passthrough());
    }

    #[test]
    fn moving_onto_a_note_turns_click_through_off_and_leaving_turns_it_back_on() {
        let mut model = model();

        let entered = model.pointer_moved(at(150, 150));
        assert_eq!(entered.set_passthrough, Some(false));
        assert!(entered.repaint, "the hover ring needs drawing");
        assert_eq!(model.hovered(), Some("a"));

        let left = model.pointer_moved(at(50, 50));
        assert_eq!(left.set_passthrough, Some(true));
        assert_eq!(model.hovered(), None);
    }

    #[test]
    fn the_flag_is_only_reported_on_a_real_transition() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        // Still on the same note: nothing for the windowing system to do.
        assert_eq!(model.pointer_moved(at(160, 160)).set_passthrough, None);
        assert!(!model.pointer_moved(at(160, 160)).repaint);
    }

    #[test]
    fn a_drag_survives_the_pointer_leaving_the_notes_rectangle() {
        // The M0 spike's deferred item 1, and the whole reason the latch
        // exists: a drag moves the note out from under the pointer, and
        // without a latch that flips passthrough on and drops the gesture.
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));

        let far = model.pointer_moved(at(900, 700));
        assert_eq!(
            far.set_passthrough, None,
            "passthrough must not flip mid-drag"
        );
        assert!(!model.is_passthrough());
        assert!(model.is_dragging());

        let note = model.notes().iter().find(|n| n.id == "a").unwrap();
        assert_eq!(
            note.rect,
            Rect::new(850, 650, 200, 120),
            "the note follows the pointer by the grab offset, not by its centre"
        );
    }

    #[test]
    fn releasing_a_drag_reports_the_new_position_for_persistence() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));
        model.pointer_moved(at(400, 300));

        let effects = model.pointer_up(at(400, 300));
        assert_eq!(
            effects.moved,
            Some(("a".into(), Rect::new(350, 250, 200, 120)))
        );
        assert_eq!(effects.activated, None, "a drag is not a click");
        assert!(!model.is_dragging());
    }

    #[test]
    fn a_press_that_never_moves_is_a_click_not_a_zero_length_drag() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));

        let effects = click_up(&mut model, at(150, 150));
        assert_eq!(effects.activated, Some("a".into()));
        assert_eq!(effects.moved, None, "nothing to persist");
    }

    #[test]
    fn a_held_click_is_still_a_click_even_though_the_real_host_polls_it_repeatedly() {
        // The regression this pins: the real Win32 host calls pointer_moved on
        // every ~8ms poll tick for as long as the button is held, regardless of
        // whether the cursor actually displaced — a human click spans many such
        // ticks. Before this fix, any tick between down and up unconditionally
        // marked the latch "moved", so every real click was misclassified as a
        // zero-distance drag and NoteActivated never fired. Found by hand: a
        // synthesized click on the real release binary hovered the note and
        // registered the button edges, but focus mode never opened.
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));

        // Several ticks at the exact same position, as a held-still click would
        // produce on the real host.
        for _ in 0..10 {
            model.pointer_moved(at(150, 150));
        }

        let effects = click_up(&mut model, at(150, 150));
        assert_eq!(
            effects.activated,
            Some("a".into()),
            "a held-but-stationary click must still activate, not drag"
        );
        assert_eq!(effects.moved, None, "nothing to persist");
    }

    #[test]
    fn a_dropped_note_is_still_under_the_pointer_until_the_pointer_leaves() {
        // The note travels with the cursor, so releasing never lands on empty
        // sheet. Handing the desktop back the instant the button comes up
        // would make the note un-clickable the moment it was put down.
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));
        model.pointer_moved(at(1500, 900));

        let dropped = model.pointer_up(at(1500, 900));
        assert_eq!(dropped.set_passthrough, None, "still on the note");
        assert_eq!(model.hovered(), Some("a"));

        let left = model.pointer_moved(at(100, 900));
        assert_eq!(left.set_passthrough, Some(true));
        assert_eq!(model.hovered(), None);
    }

    #[test]
    fn a_note_deleted_from_under_the_pointer_hands_the_desktop_back_at_once() {
        // Not on the next pointer move: a still pointer would leave an
        // invisible overlay swallowing every click until the user jiggled it.
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));
        assert!(!model.is_passthrough());

        let effects = model.set_notes(vec![visual("b", Rect::new(600, 400, 200, 120))]);
        assert_eq!(effects.set_passthrough, Some(true));
        assert!(model.is_passthrough());
        assert_eq!(model.pointer_up(at(150, 150)).moved, None);
    }

    #[test]
    fn a_press_on_empty_sheet_does_not_latch() {
        let mut model = model();
        assert_eq!(model.pointer_down(at(20, 20)), Effects::default());
        assert!(!model.is_dragging());
    }

    #[test]
    fn the_topmost_note_wins_where_two_overlap() {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![
            visual("under", Rect::new(100, 100, 200, 120)),
            visual("over", Rect::new(150, 150, 200, 120)),
        ]);

        assert_eq!(model.note_at(200, 200).map(|n| n.id.as_str()), Some("over"));
        assert_eq!(
            model.note_at(110, 110).map(|n| n.id.as_str()),
            Some("under")
        );
    }

    /// Found on Mint: an open card resized over a square that
    /// came later in the list was drawn under it, and a click there reached
    /// the square. An open card is always above every square, and the
    /// painter draws in the order the hit test reads.
    #[test]
    fn an_open_card_is_above_any_square() {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![
            open_card("card", Rect::new(100, 100, 300, 200)),
            visual("square", Rect::new(150, 150, 64, 64)),
        ]);
        assert_eq!(model.note_at(160, 160).map(|n| n.id.as_str()), Some("card"));

        let order: Vec<&str> = crate::paint::note::bottom_to_top(model.notes())
            .map(|n| n.id.as_str())
            .collect();
        assert_eq!(order, ["square", "card"]);
    }

    #[test]
    fn hiding_the_overlay_releases_the_pointer_even_mid_drag() {
        // Otherwise a hide hotkey pressed during a drag leaves the flag off and
        // an invisible window eating every click on the desktop.
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));
        assert!(!model.is_passthrough());

        let effects = model.set_visible(false);
        assert_eq!(effects.set_passthrough, Some(true));
        assert!(!model.is_dragging());
        assert!(model.is_passthrough());
    }

    #[test]
    fn a_hidden_overlay_ignores_the_pointer_entirely() {
        let mut model = model();
        model.set_visible(false);

        assert_eq!(model.pointer_moved(at(150, 150)), Effects::default());
        assert_eq!(model.pointer_down(at(150, 150)), Effects::default());
        assert_eq!(model.hovered(), None);
    }

    #[test]
    fn setting_the_same_visibility_twice_is_not_an_event() {
        let mut model = model();
        assert_eq!(model.set_visible(true), Effects::default());
    }

    #[test]
    fn polling_stops_while_the_overlay_is_hidden() {
        // The M0 spike's deferred item 5: the poll thread ran unconditionally,
        // sampling the cursor against a set of rectangles guaranteed to be
        // unreachable.
        let mut model = model();
        assert!(model.wants_pointer_polling());

        model.set_visible(false);
        assert!(!model.wants_pointer_polling());

        model.set_visible(true);
        assert!(model.wants_pointer_polling());
    }

    #[test]
    fn polling_stops_when_there_is_nothing_to_hit_test() {
        let mut model = model();
        model.set_notes(vec![]);
        assert!(!model.wants_pointer_polling());
    }

    #[test]
    fn unplugging_a_monitor_brings_its_notes_back_into_view() {
        // The M0 spike's deferred item 4. A note stranded at coordinates that
        // no longer exist is indistinguishable from a note that was deleted.
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![visual("far", Rect::new(-2400, -400, 200, 120))]);

        model.set_monitors(vec![monitor("DISPLAY1", Rect::new(0, 0, 1920, 1080), true)]);

        let note = &model.notes()[0];
        assert!(
            Rect::new(0, 0, 1920, 1080).contains(note.rect.x, note.rect.y),
            "note stayed off-screen at {:?}",
            note.rect
        );
    }

    #[test]
    fn plugging_a_monitor_in_widens_the_surface_without_moving_anything() {
        let mut model = OverlayModel::new();
        model.set_monitors(vec![monitor("DISPLAY1", Rect::new(0, 0, 1920, 1080), true)]);
        model.set_notes(vec![visual("a", Rect::new(100, 100, 200, 120))]);

        model.set_monitors(two_screens());

        assert_eq!(model.surface_bounds(), Rect::new(-2560, -521, 4480, 1601));
        assert_eq!(model.notes()[0].rect, Rect::new(100, 100, 200, 120));
    }

    #[test]
    fn reloading_notes_keeps_a_drag_alive_if_the_note_is_still_there() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));

        model.set_notes(vec![
            visual("a", Rect::new(100, 100, 200, 120)),
            visual("c", Rect::new(900, 100, 200, 120)),
        ]);
        assert!(model.is_dragging(), "an autosave must not drop the gesture");
    }

    #[test]
    fn reloading_notes_drops_a_drag_whose_note_was_deleted_elsewhere() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));

        model.set_notes(vec![visual("b", Rect::new(600, 400, 200, 120))]);
        assert!(!model.is_dragging());
        assert_eq!(model.hovered(), None);
    }

    #[test]
    fn a_drag_leaves_an_outline_where_the_note_was_once_it_moves() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));
        assert_eq!(model.drag_origin(), None, "a press alone is not a drag");

        model.pointer_moved(at(300, 300));
        assert_eq!(
            model.drag_origin(),
            Some(("a", Rect::new(100, 100, 200, 120)))
        );
        model.pointer_up(at(300, 300));
        assert_eq!(model.drag_origin(), None);
    }

    #[test]
    fn a_square_dragged_onto_a_scaled_monitor_takes_that_monitors_size() {
        // The left screen is 150%: a 56 px square there is 84 px.
        let mut screens = two_screens();
        screens[1].scale = 1.5;
        let mut model = OverlayModel::new();
        model.set_monitors(screens);
        model.set_notes(vec![visual("sq", Rect::new(100, 100, 56, 56))]);

        model.pointer_moved(at(128, 128));
        model.pointer_down(at(128, 128));
        model.pointer_moved(at(-1000, 200));
        let dragged = model.notes()[0].rect;
        assert_eq!((dragged.width, dragged.height), (84, 84));
        assert!(dragged.contains(-1000, 200), "still under the pointer");

        model.pointer_moved(at(500, 500));
        let back = model.notes()[0].rect;
        assert_eq!((back.width, back.height), (56, 56));
    }

    #[test]
    fn the_peek_is_due_after_the_pointer_rests_on_a_square_for_400_ms() {
        let mut model = model();
        model.set_clock(1_000);
        model.pointer_moved(at(150, 150));
        model.set_clock(1_399);
        assert!(model.peek_due().is_none(), "not yet");
        model.set_clock(1_400);
        assert_eq!(model.peek_due().map(|n| n.id.as_str()), Some("a"));

        let effects = model.open_peek("a", Rect::new(300, 90, 280, 214));
        assert!(effects.repaint);
        assert!(model.peek_due().is_none(), "open, so no longer due");
        assert_eq!(model.peek(), Some(("a", Rect::new(300, 90, 280, 214))));
    }

    /// The pointer rests on "a" until its peek opens.
    fn peeking_at_a() -> OverlayModel {
        let mut model = model();
        model.set_clock(1_000);
        model.pointer_moved(at(150, 150));
        model.set_clock(1_400);
        model.open_peek("a", Rect::new(300, 90, 280, 214));
        model
    }

    #[test]
    fn opening_a_note_shuts_its_peek_until_the_pointer_leaves() {
        // The peek stayed beside the note's form until the
        // pointer moved.
        let mut model = peeking_at_a();
        model.pointer_down(at(150, 150));
        model.pointer_up(at(150, 150));
        model.set_clock(1_400 + DOUBLE_CLICK_MS + 1);
        let effects = model.click_due();
        assert_eq!(effects.activated.as_deref(), Some("a"));
        assert!(effects.repaint, "the peek is taken off the screen");
        assert_eq!(model.peek(), None);

        model.set_clock(5_000);
        assert!(model.peek_due().is_none(), "the pointer is still on a");

        model.pointer_moved(at(1_000, 1_000));
        model.pointer_moved(at(150, 150));
        model.set_clock(5_000 + PEEK_DELAY_MS);
        assert_eq!(model.peek_due().map(|n| n.id.as_str()), Some("a"));
    }

    #[test]
    fn its_menu_shuts_the_peek_until_the_pointer_leaves() {
        // The menu opened beside the peek and both stayed.
        let mut model = peeking_at_a();
        let effects = model.shut_peek();
        assert!(effects.repaint);
        assert_eq!(model.peek(), None);
        model.set_clock(5_000);
        assert!(model.peek_due().is_none());

        model.pointer_moved(at(650, 450));
        model.set_clock(5_000 + PEEK_DELAY_MS);
        assert_eq!(model.peek_due().map(|n| n.id.as_str()), Some("b"));
    }

    #[test]
    fn moving_onto_another_square_restarts_the_wait() {
        let mut model = model();
        model.set_clock(0);
        model.pointer_moved(at(150, 150));
        model.set_clock(300);
        model.pointer_moved(at(650, 450));
        model.set_clock(600);
        assert!(model.peek_due().is_none(), "only 300 ms on b");
        model.set_clock(700);
        assert_eq!(model.peek_due().map(|n| n.id.as_str()), Some("b"));
    }

    #[test]
    fn the_pointer_can_rest_on_the_peek_and_it_closes_once_it_leaves_both() {
        let mut model = model();
        model.set_clock(0);
        model.pointer_moved(at(150, 150));
        model.set_clock(500);
        model.open_peek("a", Rect::new(320, 90, 280, 214));

        // Onto the peek: still the same note, still interactive.
        let onto = model.pointer_moved(at(400, 150));
        assert_eq!(onto, Effects::default());
        assert_eq!(model.hovered(), Some("a"));
        assert!(model.peek().is_some());
        assert!(!model.is_passthrough());

        // Back across the gap to the square, the way a hand goes: still open.
        model.pointer_moved(at(310, 150));
        assert!(
            model.peek().is_some(),
            "the gap between them counts as the peek"
        );
        assert_eq!(model.hovered(), Some("a"));

        // Off both: the peek closes and the desktop gets its clicks back.
        let off = model.pointer_moved(at(900, 900));
        assert_eq!(off.set_passthrough, Some(true));
        assert!(model.peek().is_none());
    }

    #[test]
    fn a_click_on_the_peek_opens_the_note_and_moving_it_drags_nothing() {
        let mut model = model();
        model.set_clock(0);
        model.pointer_moved(at(150, 150));
        model.set_clock(500);
        model.open_peek("a", Rect::new(320, 90, 280, 214));
        model.pointer_moved(at(400, 150));

        model.pointer_down(at(400, 150));
        model.pointer_moved(at(420, 170));
        assert_eq!(
            model.notes()[0].rect,
            Rect::new(100, 100, 200, 120),
            "not dragged"
        );
        let effects = model.pointer_up(at(420, 170));
        // A click on a peek opens the note's Edit, at once.
        assert_eq!(effects.edit, Some("a".into()));
        assert_eq!(effects.activated, None);
        assert_eq!(effects.moved, None);
        // The form opens; the peek goes and stays shut.
        assert_eq!(model.peek(), None);
        model.set_clock(5_000);
        assert!(model.peek_due().is_none());
    }

    #[test]
    fn an_arrow_on_a_picture_card_steps_its_picture_and_opens_nothing() {
        let mut model = model();
        let mut card = open_card("p", Rect::new(500, 100, 300, 200));
        if let Some(c) = card.card.as_mut() {
            c.picture_count = 3;
            c.picture_index = 1;
        }
        card.pictures = vec![crate::paint::Picture {
            path: "b.png".into(),
            width: 300,
            height: 200,
        }];
        model.set_notes(vec![card]);
        model.set_clock(0);
        // ›, at the card's right side halfway down.
        let effects = click(&mut model, 800 - 8 - 14, 200);
        assert_eq!(effects.picture_step, Some(("p".into(), 1)));
        assert_eq!(effects.activated, None);
        assert_eq!(effects.toggled, None);
        // Nothing waits to open it either.
        model.set_clock(5_000);
        assert_eq!(model.click_due().activated, None);
        // A click elsewhere on the card still opens it once the time is up.
        click(&mut model, 650, 200);
        model.set_clock(10_000);
        assert_eq!(model.click_due().activated, Some("p".into()));
    }

    #[test]
    fn dragging_a_square_closes_its_peek() {
        let mut model = model();
        model.set_clock(0);
        model.pointer_moved(at(150, 150));
        model.set_clock(500);
        model.open_peek("a", Rect::new(320, 90, 280, 214));
        model.pointer_down(at(150, 150));
        model.pointer_moved(at(160, 160));
        assert!(model.peek().is_none());
        assert!(model.peek_due().is_none(), "not while dragging");
    }

    #[test]
    fn hiding_the_overlay_closes_the_peek() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.set_clock(500);
        model.open_peek("a", Rect::new(320, 90, 280, 214));
        model.set_visible(false);
        assert!(model.peek().is_none());
    }

    #[test]
    fn a_full_screen_app_hides_the_squares_and_hands_back_the_pointer() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        assert!(!model.is_passthrough());

        let effects = model.set_suppressed(true);
        assert_eq!(effects.set_passthrough, Some(true));
        assert!(!model.is_shown());
        assert!(model.is_visible(), "the user's own setting is untouched");
        assert_eq!(model.pointer_down(at(150, 150)), Effects::default());
        assert!(
            model.wants_pointer_polling(),
            "still polled, so leaving full screen is noticed"
        );

        model.set_suppressed(false);
        assert!(model.is_shown());
        model.pointer_moved(at(151, 151));
        assert_eq!(model.hovered(), Some("a"));
    }

    #[test]
    fn the_typing_fade_repaints_only_when_it_changes() {
        let mut model = model();
        assert!(model.set_faded(true).repaint);
        assert!(model.is_faded());
        assert_eq!(model.set_faded(true), Effects::default());
        assert!(model.set_faded(false).repaint);
    }

    #[test]
    fn a_note_can_never_be_dragged_off_every_screen() {
        let mut model = model();
        model.pointer_moved(at(150, 150));
        model.pointer_down(at(150, 150));
        model.pointer_moved(at(99_999, 99_999));

        let note = &model.notes()[0];
        assert!(model.surface_bounds().contains(note.rect.x, note.rect.y));
    }

    #[test]
    fn auto_placement_tiles_down_then_across_and_stays_on_screen() {
        let screens = vec![monitor("DISPLAY1", Rect::new(0, 0, 1920, 1080), true)];
        let size = DEFAULT_NOTE_SIZE;

        let first = auto_place(&screens, 0, size);
        assert_eq!(first, Rect::new(16, 16, 232, 148));

        let second = auto_place(&screens, 1, size);
        assert_eq!(second.x, first.x, "the second note is below the first");
        assert!(second.y > first.y);

        for index in 0..40 {
            let placed = auto_place(&screens, index, size);
            assert!(
                Rect::new(0, 0, 1920, 1080).contains(placed.x, placed.y),
                "note {index} placed off-screen at {placed:?}"
            );
        }
    }

    #[test]
    fn auto_placement_uses_the_work_area_so_notes_miss_the_taskbar() {
        let screens = vec![Monitor {
            name: "DISPLAY1".into(),
            id: String::new(),
            bounds: Rect::new(0, 0, 1920, 1080),
            work_area: Rect::new(0, 0, 1920, 1032),
            scale: 1.0,
            is_primary: true,
        }];

        for index in 0..30 {
            let placed = auto_place(&screens, index, DEFAULT_NOTE_SIZE);
            assert!(
                placed.bottom() <= 1032,
                "note {index} was under the taskbar"
            );
        }
    }

    fn screen_with_taskbar() -> Monitor {
        Monitor {
            name: "DISPLAY1".into(),
            id: String::new(),
            bounds: Rect::new(0, 0, 1920, 1080),
            work_area: Rect::new(0, 0, 1920, 1032),
            scale: 1.0,
            is_primary: true,
        }
    }

    #[test]
    fn a_square_past_the_corner_is_shown_above_the_taskbar() {
        // Clamped to the screen, half of it sat under the taskbar.
        let mut model = OverlayModel::new();
        model.set_monitors(vec![screen_with_taskbar()]);
        model.set_notes(vec![visual("corner", Rect::new(1864, 1024, 56, 56))]);

        assert_eq!(model.notes()[0].rect, Rect::new(1864, 976, 56, 56));
    }

    #[test]
    fn a_note_on_no_screen_comes_back_at_the_next_free_place() {
        // It came back flush in the corner, at (0, 0), over
        // whatever was there.
        let screens = vec![screen_with_taskbar()];
        let size = (56, 56);
        let mut model = OverlayModel::new();
        model.set_monitors(screens.clone());
        model.set_notes(vec![
            visual("first", auto_place(&screens, 0, size)),
            visual("lost", Rect::new(-5000, -5000, 56, 56)),
        ]);

        assert_eq!(model.notes()[1].rect, auto_place(&screens, 1, size));
        assert_eq!(model.notes()[0].rect, auto_place(&screens, 0, size));
    }

    #[test]
    fn two_lost_notes_do_not_land_on_each_other() {
        let screens = vec![screen_with_taskbar()];
        let mut model = OverlayModel::new();
        model.set_monitors(screens);
        model.set_notes(vec![
            visual("a", Rect::new(-5000, 0, 56, 56)),
            visual("b", Rect::new(9000, 9000, 56, 56)),
        ]);

        let (a, b) = (model.notes()[0].rect, model.notes()[1].rect);
        assert!(!a.intersects(&b), "{a:?} and {b:?} overlap");
    }

    #[test]
    fn a_note_across_two_screens_is_fitted_to_the_one_holding_most_of_it() {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![visual("edge", Rect::new(-50, 100, 200, 120))]);

        assert_eq!(model.notes()[0].rect, Rect::new(0, 100, 200, 120));
    }

    #[test]
    fn a_square_moved_to_another_screen_takes_that_screens_size() {
        // Seen live in O-U's re-check: a square saved across the edge of the
        // 150 % screen, mostly on the 100 % one, was moved onto it at 84 px.
        let mut screens = two_screens();
        screens[1].scale = 1.5;
        let mut model = OverlayModel::new();
        model.set_monitors(screens);
        model.set_notes(vec![visual("edge", Rect::new(-20, 500, 84, 84))]);
        assert_eq!(model.notes()[0].rect, Rect::new(0, 500, 56, 56));

        // A kaomoji's long square keeps its shape.
        model.set_notes(vec![visual("long", Rect::new(-20, 500, 210, 84))]);
        assert_eq!(model.notes()[0].rect, Rect::new(0, 500, 140, 56));

        // An open card keeps its size: its text is laid out at its scale.
        model.set_notes(vec![open_card("card", Rect::new(-20, 500, 360, 165))]);
        assert_eq!(model.notes()[0].rect, Rect::new(0, 500, 360, 165));
    }

    #[test]
    fn auto_placement_with_no_monitors_still_returns_somewhere_sane() {
        let placed = auto_place(&[], 0, DEFAULT_NOTE_SIZE);
        assert!(!placed.is_empty());
    }

    fn open_card(id: &str, rect: Rect) -> NoteVisual {
        NoteVisual {
            card: Some(crate::paint::OpenCard {
                scale: 1.0,
                size: None,
                layout: None,
                pictures: None,
                aspect: None,
                full_strength: false,
                picture_count: 0,
                picture_index: 0,
            }),
            ..visual(id, rect)
        }
    }

    fn click(model: &mut OverlayModel, x: i32, y: i32) -> Effects {
        model.pointer_moved(at(x, y));
        model.pointer_down(at(x, y));
        model.pointer_up(at(x, y))
    }

    #[test]
    fn a_double_click_toggles_the_note_and_opens_nothing() {
        let mut model = model();
        model.set_clock(1000);
        let first = click(&mut model, 150, 150);
        assert_eq!((first.activated, first.toggled), (None, None));
        model.set_clock(1200);
        let second = click(&mut model, 150, 150);
        assert_eq!(second.toggled, Some("a".into()));
        assert_eq!(second.activated, None);
        // Nothing is left waiting to open.
        model.set_clock(5000);
        assert_eq!(model.click_due(), Effects::default());
    }

    #[test]
    fn two_clicks_too_far_apart_are_two_single_clicks() {
        let mut model = model();
        model.set_double_click_ms(400);
        model.set_clock(1000);
        click(&mut model, 150, 150);
        model.set_clock(1300);
        assert_eq!(model.click_due(), Effects::default(), "still waiting");
        model.set_clock(1401);
        assert_eq!(model.click_due().activated, Some("a".into()));
        model.set_clock(1500);
        let again = click(&mut model, 150, 150);
        assert_eq!(again.toggled, None, "a new first click, not a second");
    }

    #[test]
    fn a_click_on_another_note_lets_the_waiting_one_through() {
        let mut model = model();
        model.set_clock(1000);
        click(&mut model, 150, 150);
        model.set_clock(1100);
        let other = click(&mut model, 650, 450);
        assert_eq!(other.activated, Some("a".into()));
        assert_eq!(other.toggled, None);
    }

    #[test]
    fn an_open_cards_corner_resizes_it_inside_the_limits_and_reports_its_size() {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![open_card("c", Rect::new(100, 100, 240, 150))]);

        model.pointer_moved(at(335, 245));
        model.pointer_down(at(335, 245));
        assert_eq!(model.resizing(), Some("c"));
        model.pointer_moved(at(395, 345));
        assert_eq!(
            model.notes()[0].rect,
            Rect::new(100, 100, 300, 250),
            "grew, not moved"
        );
        // Not under the board's floor.
        model.pointer_moved(at(120, 120));
        assert_eq!(model.notes()[0].rect, Rect::new(100, 100, 160, 110));
        model.pointer_moved(at(415, 295));
        let effects = model.pointer_up(at(415, 295));
        assert_eq!(effects.resized, Some(("c".into(), (320, 200))));
        assert_eq!(effects.moved, None);
        assert_eq!(effects.activated, None);
        assert_eq!(model.resizing(), None);

        // Elsewhere on the card it drags as a square does.
        model.pointer_down(at(200, 150));
        assert_eq!(model.resizing(), None);
        model.pointer_moved(at(250, 180));
        let moved = model.pointer_up(at(250, 180));
        assert_eq!(
            moved.moved,
            Some(("c".into(), Rect::new(150, 130, 320, 200)))
        );
    }

    #[test]
    fn a_one_picture_card_keeps_its_shape_as_it_is_resized() {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        let mut card = open_card("p", Rect::new(100, 100, 320, 164));
        if let Some(open) = card.card.as_mut() {
            open.aspect = Some(0.5);
            open.pictures = Some(std::sync::Arc::new(crate::paint::layout_pictures(
                &[(2, 1)],
                1.0,
                None,
                |_| None,
            )));
        }
        model.set_notes(vec![card]);
        model.pointer_down(at(415, 260));
        assert_eq!(model.resizing(), Some("p"));
        // Dragged down and right: the width follows, the height keeps 2:1.
        model.pointer_moved(at(495, 400));
        assert_eq!(model.notes()[0].rect, Rect::new(100, 100, 400, 204));
        // Larger than a text card may be.
        model.pointer_moved(at(1015, 300));
        assert_eq!(model.notes()[0].rect.width, 920);
        let effects = model.pointer_up(at(1015, 300));
        assert_eq!(effects.resized, Some(("p".into(), (920, 464))));
    }

    #[test]
    fn an_open_card_has_no_peek() {
        let mut model = OverlayModel::new();
        model.set_monitors(two_screens());
        model.set_notes(vec![open_card("c", Rect::new(100, 100, 240, 150))]);
        model.set_clock(0);
        model.pointer_moved(at(150, 150));
        model.set_clock(PEEK_DELAY_MS + 100);
        assert!(model.peek_due().is_none());
    }
}
