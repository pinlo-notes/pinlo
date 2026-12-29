//! The Drawer's behaviour, with no windowing system in it.
//!
//! F1.4 (the maintainer's redraw, `References/NativeSurfaces/drawer-states-*`): a
//! **112 × 16 tab** on a screen edge — a grip and an eye, open while the
//! overlay is on and closed while it is off — that opens into a strip of **four buttons** (New note ·
//! Overlay on/off · Focus mode · Open Pinlo) **120 ms** after the pointer
//! arrives and closes **400 ms** after it leaves. Labels are tooltips on the
//! inside of the screen. Clicking the tab itself (anything that is not a
//! button) opens Focus mode. Drag it along any edge; on the left or right it
//! turns upright and opens inward. Where it sits is remembered **per
//! monitor**, so unplugging a laptop from a dock does not lose it.
//!
//! D1's peek strip and full panel (Hidden notes, Due today, For this app) are
//! gone: reminders show as bells on the squares and on Home, and notes are
//! reached through Focus mode or Pinlo.
//!
//! Like [`crate::overlay`], every decision lives here and the Win32 half only
//! owns pixels and messages. The open and close delays are timed on the
//! model's own clock, set by the host on every poll ([`DrawerModel::set_clock`],
//! the overlay's pattern): no timers of its own.
//!
//! ## Why the drawer is drawn natively
//!
//! An always-on-top drawer is part of the ambient state by definition, and a
//! webview there would reinstate WebView2's ~240 MB floor.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::geometry::{monitor_at, Monitor, Rect};

/// The collapsed tab, at 100 % scale (drawn 174 × 25 at 1.5625×).
pub const TAB_LENGTH: i32 = 112;
pub const TAB_THICKNESS: i32 = 16;
/// The open strip (drawn 330 × 89 → 211 × 57).
pub const OPEN_LENGTH: i32 = 211;
pub const OPEN_THICKNESS: i32 = 56;
/// A button, and where each one starts along the strip (measured: 7, 55, 103,
/// then the divider at 153 and Open Pinlo at 159).
pub const BUTTON_SIZE: i32 = 44;
pub const BUTTON_STARTS: [i32; 4] = [7, 55, 103, 159];
pub const DIVIDER_AT: i32 = 153;
/// Opens this long after the pointer arrives on the tab, and closes this long
/// after it leaves the strip, so passing the mouse across doesn't flicker it.
pub const OPEN_DELAY_MS: u64 = 120;
pub const CLOSE_DELAY_MS: u64 = 400;
/// How far a press may wander before it is a drag rather than a click. A hand
/// on a mouse jitters a pixel or two; without this a click on a button could
/// turn into a zero-length drag and do nothing.
pub const DRAG_SLOP: i32 = 4;

/// Which edge of a monitor the drawer clings to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Edge {
    Left,
    Right,
    Top,
    Bottom,
}

impl Edge {
    /// Left and right: the tab stands upright.
    pub fn is_vertical(self) -> bool {
        matches!(self, Edge::Left | Edge::Right)
    }
}

/// Where the drawer sits on one monitor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Anchor {
    pub edge: Edge,
    /// Distance from the work area's top or left to the start of the
    /// collapsed tab, in physical pixels. A distance rather than a fraction so
    /// it does not creep when a monitor's resolution changes.
    pub offset: i32,
}

/// The two states.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Depth {
    #[default]
    Collapsed,
    Open,
}

/// The four buttons, in the order they lay out along the strip — and what a
/// click on the tab itself fires ([`DrawerAction::FocusMode`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DrawerAction {
    NewNote,
    ToggleOverlay,
    FocusMode,
    OpenPinlo,
}

pub const BUTTONS: [DrawerAction; 4] = [
    DrawerAction::NewNote,
    DrawerAction::ToggleOverlay,
    DrawerAction::FocusMode,
    DrawerAction::OpenPinlo,
];

impl DrawerAction {
    /// The tooltip's label, and the keys of its shortcut when it has one.
    pub fn label(self, overlay_visible: bool) -> &'static str {
        match self {
            DrawerAction::NewNote => "New note",
            DrawerAction::ToggleOverlay => {
                if overlay_visible {
                    "Desktop notes: on"
                } else {
                    "Desktop notes: off"
                }
            }
            DrawerAction::FocusMode => "Focus mode",
            DrawerAction::OpenPinlo => "Open Pinlo",
        }
    }

    pub fn keys(self) -> &'static [&'static str] {
        match self {
            // The shell's NEW_NOTE_SHORTCUT.
            DrawerAction::NewNote => &["Ctrl", "Shift", "Alt", "N"],
            DrawerAction::ToggleOverlay => &["Ctrl", "Shift", "Alt", "H"],
            DrawerAction::FocusMode => &["Ctrl", "Shift", "Alt", "G"],
            DrawerAction::OpenPinlo => &[],
        }
    }
}

/// What the pointer is over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hit {
    /// The drawer, but not a button: the tab.
    Tab,
    Button(DrawerAction),
}

/// What the host should do after an event.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Effects {
    pub repaint: bool,
    pub set_passthrough: Option<bool>,
    /// The window should move or resize to this.
    pub set_bounds: Option<Rect>,
    /// The anchor changed and should be persisted.
    pub anchors_changed: bool,
    /// A button, or the tab, was clicked.
    pub action: Option<DrawerAction>,
}

impl Effects {
    fn repaint() -> Self {
        Effects {
            repaint: true,
            ..Default::default()
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Drag {
    /// Where the button went down. The real host polls every ~8 ms and calls
    /// `pointer_moved` on every tick whether or not the pointer moved, so a
    /// held click spans several calls; a press only becomes a drag
    /// once the pointer is [`DRAG_SLOP`] away from here.
    pressed_at: (i32, i32),
    moved: bool,
    /// Every screen's anchor as the press found it. A drag re-anchors on
    /// each screen it crosses; only the screen it ends on keeps the change.
    anchors_before: BTreeMap<String, Anchor>,
}

#[derive(Debug, Default)]
pub struct DrawerModel {
    monitors: Vec<Monitor>,
    /// Each screen's place, by `Monitor::key` (its device path).
    anchors: BTreeMap<String, Anchor>,
    /// The monitor the drawer is currently on, by `Monitor::key`. Empty
    /// before the first layout.
    current: String,
    depth: Depth,
    hovered: Option<Hit>,
    drag: Option<Drag>,
    passthrough: bool,
    visible: bool,
    /// A full-screen app is in front: hidden, like the squares.
    suppressed: bool,
    /// Held open while the quick paper it dropped is up.
    held: bool,
    /// Milliseconds on the host's clock, set every poll.
    clock: u64,
    /// When the pointer arrived on the collapsed tab, and when it left the
    /// open strip — the 120 / 400 ms.
    over_since: Option<u64>,
    away_since: Option<u64>,
    /// The pointer is on the drawer right now (collapsed or open).
    pointer_over: bool,
}

impl DrawerModel {
    pub fn new() -> Self {
        Self {
            passthrough: true,
            visible: true,
            ..Default::default()
        }
    }

    pub fn depth(&self) -> Depth {
        self.depth
    }

    pub fn is_open(&self) -> bool {
        self.depth == Depth::Open
    }

    pub fn is_visible(&self) -> bool {
        self.visible
    }

    /// On screen: shown, and not hidden for a full-screen app.
    pub fn is_shown(&self) -> bool {
        self.visible && !self.suppressed
    }

    pub fn is_held(&self) -> bool {
        self.held
    }

    /// A press on the drawer is in progress (a click or a drag).
    pub fn is_dragging(&self) -> bool {
        self.drag.is_some()
    }

    pub fn is_passthrough(&self) -> bool {
        self.passthrough
    }

    pub fn hovered(&self) -> Option<Hit> {
        self.hovered
    }

    pub fn anchors(&self) -> &BTreeMap<String, Anchor> {
        &self.anchors
    }

    pub fn current_monitor(&self) -> &str {
        &self.current
    }

    /// The displays as last reported. The host needs them to know which scale
    /// factor to draw the drawer at.
    pub fn monitors(&self) -> &[Monitor] {
        &self.monitors
    }

    /// The monitor the drawer lives on, or the primary before one is chosen.
    pub fn monitor(&self) -> Option<&Monitor> {
        self.monitors
            .iter()
            .find(|m| m.key() == self.current)
            .or_else(|| self.monitors.iter().find(|m| m.is_primary))
            .or_else(|| self.monitors.first())
    }

    /// This monitor's scale, never below 0.5.
    pub fn scale(&self) -> f32 {
        self.monitor()
            .map(|m| m.scale.max(0.5) as f32)
            .unwrap_or(1.0)
    }

    /// Where the drawer sits on the current monitor. With nothing remembered,
    /// the top edge, centred (panel 1 of the drawing).
    pub fn anchor(&self) -> Anchor {
        if let Some(anchor) = self.anchors.get(&self.current) {
            return *anchor;
        }
        let Some(monitor) = self.monitor() else {
            return Anchor {
                edge: Edge::Top,
                offset: 0,
            };
        };
        let tab = (TAB_LENGTH as f32 * self.scale()).round() as i32;
        Anchor {
            edge: Edge::Top,
            offset: ((monitor.work_area.width - tab) / 2).max(0),
        }
    }

    pub fn set_clock(&mut self, now_ms: u64) {
        self.clock = now_ms;
    }

    pub fn set_monitors(&mut self, monitors: Vec<Monitor>) -> Effects {
        self.monitors = monitors;
        let adopted = self.adopt_names();

        // The screen the drawer was on may be gone. Falling back to the primary
        // is the difference between "my drawer moved" and "my drawer vanished".
        if !self.monitors.iter().any(|m| m.key() == self.current) {
            self.current = self
                .monitor()
                .map(|m| m.key().to_string())
                .unwrap_or_default();
        }
        let mut effects = self.settled();
        effects.anchors_changed = adopted;
        effects
    }

    /// Takes over places saved under a screen's `DISPLAYn` name (before
    /// that, or with the device path unknown then) for the screen that has
    /// that name now, keyed by its device path from here on. Whether anything
    /// moved, so it is saved under the new key at once. A renumbering before
    /// this first run could still point an old place at another screen; once
    /// moved, it never can again.
    fn adopt_names(&mut self) -> bool {
        let mut adopted = false;
        for monitor in &self.monitors {
            if monitor.id.is_empty() {
                continue;
            }
            if let Some(anchor) = self.anchors.remove(&monitor.name) {
                self.anchors.entry(monitor.id.clone()).or_insert(anchor);
                adopted = true;
            }
            if self.current == monitor.name {
                self.current = monitor.id.clone();
                adopted = true;
            }
        }
        adopted
    }

    /// Restores remembered anchors. Anchors for monitors that are not attached
    /// are kept, not dropped — the dock will be plugged back in.
    pub fn set_anchors(&mut self, anchors: BTreeMap<String, Anchor>) -> Effects {
        self.anchors = anchors;
        let adopted = self.adopt_names();
        let mut effects = self.settled();
        effects.anchors_changed = adopted;
        effects
    }

    /// Puts the drawer back on the screen it was last on, if that screen is
    /// attached; otherwise it stays where it is (the primary, at startup).
    pub fn set_current_monitor(&mut self, key: &str) -> Effects {
        // A key saved by an early build is a `DISPLAYn` name.
        let Some(key) = self
            .monitors
            .iter()
            .find(|m| m.key() == key || m.name == key)
            .map(|m| m.key().to_string())
        else {
            return Effects::default();
        };
        if self.current == key {
            return Effects::default();
        }
        self.current = key;
        self.reset_pointer();
        self.settled()
    }

    pub fn set_visible(&mut self, visible: bool) -> Effects {
        if self.visible == visible {
            return Effects::default();
        }
        self.visible = visible;
        if !visible {
            self.reset_pointer();
        }
        self.settled()
    }

    /// A full-screen app came to the front (or went): hide with the squares.
    pub fn set_suppressed(&mut self, suppressed: bool) -> Effects {
        if self.suppressed == suppressed {
            return Effects::default();
        }
        self.suppressed = suppressed;
        if suppressed {
            self.reset_pointer();
        }
        self.settled()
    }

    /// Holds the strip open (with New note lit) while the quick paper it
    /// dropped is up; releasing it lets the 400 ms close run as usual.
    pub fn set_held(&mut self, held: bool) -> Effects {
        if self.held == held {
            return Effects::default();
        }
        self.held = held;
        if held {
            self.depth = Depth::Open;
            self.away_since = None;
        } else if !self.pointer_over {
            self.away_since = Some(self.clock);
        }
        self.settled()
    }

    fn reset_pointer(&mut self) {
        self.depth = if self.held {
            Depth::Open
        } else {
            Depth::Collapsed
        };
        self.hovered = None;
        self.drag = None;
        self.over_since = None;
        self.away_since = None;
        self.pointer_over = false;
    }

    /// Repaint, at the bounds and passthrough the state now wants.
    fn settled(&mut self) -> Effects {
        let mut effects = Effects::repaint();
        effects.set_bounds = Some(self.bounds());
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// Ctrl+Shift+Alt+D: the drawer, shown again if it
    /// was hidden, on the screen under the pointer at `(x, y)`, on its top
    /// edge, centred, where a look up finds it whatever the screen holds.
    /// Saved as that screen's place, and the screen as the one it is on, as
    /// a drag there would be.
    pub fn reveal_at(&mut self, x: i32, y: i32) -> Effects {
        if let Some(key) = monitor_at(&self.monitors, x, y).map(|m| m.key().to_string()) {
            self.current = key;
        }
        self.visible = true;
        self.held = false;
        self.reset_pointer();
        if let Some(monitor) = self.monitor() {
            let tab = self.px(TAB_LENGTH);
            let offset = ((monitor.work_area.width - tab) / 2).max(0);
            self.anchors.insert(
                self.current.clone(),
                Anchor {
                    edge: Edge::Top,
                    offset,
                },
            );
        }
        let mut effects = self.settled();
        effects.anchors_changed = true;
        effects
    }

    /// Moves the drawer to an explicit edge on the monitor under `(x, y)`.
    pub fn set_anchor_at(&mut self, x: i32, y: i32, edge: Edge, offset: i32) -> Effects {
        if let Some(monitor) = monitor_at(&self.monitors, x, y) {
            self.current = monitor.key().to_string();
        }
        let offset = self.clamp_offset(edge, offset);
        self.anchors
            .insert(self.current.clone(), Anchor { edge, offset });

        let mut effects = self.settled();
        effects.anchors_changed = true;
        effects
    }

    fn px(&self, value: i32) -> i32 {
        (value as f32 * self.scale()).round() as i32
    }

    /// The collapsed tab's rectangle, whatever the depth.
    pub fn tab_rect(&self) -> Rect {
        let Some(monitor) = self.monitor() else {
            return Rect::ZERO;
        };
        let area = monitor.work_area;
        let anchor = self.anchor();
        let offset = self.clamp_offset(anchor.edge, anchor.offset);
        let (length, thickness) = (self.px(TAB_LENGTH), self.px(TAB_THICKNESS));
        edge_rect(area, anchor.edge, offset, length, thickness)
    }

    /// The open strip's rectangle: centred along the edge on the tab, kept
    /// inside the work area.
    pub fn open_rect(&self) -> Rect {
        let Some(monitor) = self.monitor() else {
            return Rect::ZERO;
        };
        let area = monitor.work_area;
        let edge = self.anchor().edge;
        let tab = self.tab_rect();
        let (length, thickness) = (self.px(OPEN_LENGTH), self.px(OPEN_THICKNESS));
        let (tab_start, along, start) = if edge.is_vertical() {
            (tab.y, area.height, area.y)
        } else {
            (tab.x, area.width, area.x)
        };
        let tab_length = self.px(TAB_LENGTH);
        let centred = tab_start - start + (tab_length - length) / 2;
        let offset = centred.clamp(0, (along - length).max(0));
        edge_rect(area, edge, offset, length, thickness)
    }

    /// The rectangle the drawer window occupies right now, in physical
    /// virtual-screen pixels. Empty while hidden.
    pub fn bounds(&self) -> Rect {
        if !self.is_shown() {
            return Rect::ZERO;
        }
        match self.depth {
            Depth::Collapsed => self.tab_rect(),
            Depth::Open => self.open_rect(),
        }
    }

    /// The four buttons' rects, local to the open strip (its top-left is
    /// `(0, 0)`), in this monitor's scale.
    pub fn button_rects(&self) -> [(DrawerAction, Rect); 4] {
        let vertical = self.anchor().edge.is_vertical();
        let size = self.px(BUTTON_SIZE);
        let cross = (self.px(OPEN_THICKNESS) - size) / 2;
        BUTTONS.map(|action| {
            let index = BUTTONS.iter().position(|b| *b == action).unwrap_or(0);
            let along = self.px(BUTTON_STARTS[index]);
            let rect = if vertical {
                Rect::new(cross, along, size, size)
            } else {
                Rect::new(along, cross, size, size)
            };
            (action, rect)
        })
    }

    /// The hairline between Focus mode and Open Pinlo, local to the strip:
    /// a point on the strip's centre line, along-axis at [`DIVIDER_AT`].
    pub fn divider_at(&self) -> i32 {
        self.px(DIVIDER_AT)
    }

    /// The hovered button's rectangle in screen pixels, for the tooltip.
    pub fn hovered_button(&self) -> Option<(DrawerAction, Rect)> {
        let Some(Hit::Button(action)) = self.hovered else {
            return None;
        };
        if self.depth != Depth::Open || self.drag.is_some() {
            return None;
        }
        let strip = self.open_rect();
        self.button_rects()
            .into_iter()
            .find(|(a, _)| *a == action)
            .map(|(a, r)| {
                (
                    a,
                    Rect::new(strip.x + r.x, strip.y + r.y, r.width, r.height),
                )
            })
    }

    /// Keeps the tab inside the monitor's work area along `edge`.
    fn clamp_offset(&self, edge: Edge, offset: i32) -> i32 {
        let Some(monitor) = self.monitor() else {
            return offset.max(0);
        };
        let along = if edge.is_vertical() {
            monitor.work_area.height
        } else {
            monitor.work_area.width
        };
        offset.clamp(0, (along - self.px(TAB_LENGTH)).max(0))
    }

    /// What a point falls on right now. `None` outside the drawer.
    fn hit_test(&self, x: i32, y: i32) -> Option<Hit> {
        let bounds = self.bounds();
        if !bounds.contains(x, y) {
            return None;
        }
        if self.depth == Depth::Collapsed {
            return Some(Hit::Tab);
        }
        let (local_x, local_y) = (x - bounds.x, y - bounds.y);
        Some(
            self.button_rects()
                .into_iter()
                .find(|(_, rect)| rect.contains(local_x, local_y))
                .map(|(action, _)| Hit::Button(action))
                .unwrap_or(Hit::Tab),
        )
    }

    /// Called on every poll tick, moved or not: hover, the open / close
    /// delays, and a drag in progress.
    pub fn pointer_moved(&mut self, x: i32, y: i32) -> Effects {
        if !self.is_shown() {
            return Effects::default();
        }

        let slop = (DRAG_SLOP as f32 * self.scale()).round() as i32;
        if let Some(drag) = &mut self.drag {
            let (px, py) = drag.pressed_at;
            if !drag.moved && (x - px).abs() <= slop && (y - py).abs() <= slop {
                // A held click, not a drag.
                return Effects::default();
            }
            drag.moved = true;
            return self.drag_to(x, y);
        }

        let was = (self.depth, self.hovered, self.passthrough);
        self.pointer_over = self.bounds().contains(x, y);
        let now = self.clock;

        match self.depth {
            Depth::Collapsed => {
                if self.pointer_over {
                    let since = *self.over_since.get_or_insert(now);
                    if now.saturating_sub(since) >= OPEN_DELAY_MS {
                        self.depth = Depth::Open;
                        self.over_since = None;
                        self.away_since = None;
                        // Re-test against the strip, which is bigger.
                        self.pointer_over = self.bounds().contains(x, y);
                    }
                } else {
                    self.over_since = None;
                }
            }
            Depth::Open => {
                if self.pointer_over || self.held {
                    self.away_since = None;
                } else {
                    let since = *self.away_since.get_or_insert(now);
                    if now.saturating_sub(since) >= CLOSE_DELAY_MS {
                        self.depth = Depth::Collapsed;
                        self.away_since = None;
                    }
                }
            }
        }

        self.hovered = if self.pointer_over {
            self.hit_test(x, y)
        } else {
            None
        };
        let passthrough = self.settle_passthrough();

        if (self.depth, self.hovered, self.passthrough) == was {
            return Effects::default();
        }
        let mut effects = Effects::repaint();
        effects.set_bounds = Some(self.bounds());
        effects.set_passthrough = passthrough;
        effects
    }

    pub fn pointer_down(&mut self, x: i32, y: i32) -> Effects {
        if !self.is_shown() || !self.bounds().contains(x, y) {
            return Effects::default();
        }
        self.drag = Some(Drag {
            pressed_at: (x, y),
            moved: false,
            anchors_before: self.anchors.clone(),
        });
        let mut effects = Effects::repaint();
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    pub fn pointer_up(&mut self, x: i32, y: i32) -> Effects {
        let Some(drag) = self.drag.take() else {
            return Effects::default();
        };

        let mut effects = Effects::repaint();
        if drag.moved {
            // Dragged across screens on its way, the tab re-anchored on each;
            // only the screen it was dropped on keeps a new place.
            let dropped = self.anchors.get(&self.current).copied();
            self.anchors = drag.anchors_before;
            if let Some(anchor) = dropped {
                self.anchors.insert(self.current.clone(), anchor);
            }
            effects.anchors_changed = true;
            // Dropped: the pointer is on the tab it carried.
            self.pointer_over = self.bounds().contains(x, y);
        } else if let Some(hit) = self.hit_test(drag.pressed_at.0, drag.pressed_at.1) {
            effects.action = Some(match hit {
                Hit::Tab => DrawerAction::FocusMode,
                Hit::Button(action) => action,
            });
            // Focus mode and Open Pinlo put something else in front; the
            // strip has nothing left to sit over. New note holds it open
            // itself (`set_held`), and the overlay toggle is meant to be
            // flicked without the strip closing on the first click.
            if matches!(
                effects.action,
                Some(DrawerAction::FocusMode | DrawerAction::OpenPinlo)
            ) && !self.held
            {
                self.depth = Depth::Collapsed;
                self.hovered = None;
                self.over_since = None;
            }
        }
        effects.set_bounds = Some(self.bounds());
        effects.set_passthrough = self.settle_passthrough();
        effects
    }

    /// Re-anchors the drawer to wherever it has been dragged: the nearest
    /// edge of whichever monitor the **pointer** is over, with the tab
    /// centred on the pointer along that edge. While carried it is the tab.
    fn drag_to(&mut self, x: i32, y: i32) -> Effects {
        let Some(monitor) = monitor_at(&self.monitors, x, y).cloned() else {
            return Effects::default();
        };
        self.current = monitor.key().to_string();
        self.depth = Depth::Collapsed;
        self.hovered = None;
        self.over_since = None;
        self.away_since = None;

        let area = monitor.work_area;
        let edge = [
            (Edge::Left, (x - area.x).abs()),
            (Edge::Right, (area.right() - x).abs()),
            (Edge::Top, (y - area.y).abs()),
            (Edge::Bottom, (area.bottom() - y).abs()),
        ]
        .into_iter()
        .min_by_key(|(_, distance)| *distance)
        .map(|(edge, _)| edge)
        .unwrap_or(Edge::Top);

        let half = self.px(TAB_LENGTH) / 2;
        let raw = if edge.is_vertical() {
            y - area.y - half
        } else {
            x - area.x - half
        };
        let offset = self.clamp_offset(edge, raw);
        self.anchors
            .insert(self.current.clone(), Anchor { edge, offset });
        self.settled()
    }

    /// Passthrough unless the pointer has business with the drawer: on it,
    /// open, or dragging it. A press on the tab must not also land in the app
    /// underneath.
    fn settle_passthrough(&mut self) -> Option<bool> {
        let wanted = !(self.is_shown()
            && (self.drag.is_some() || self.depth == Depth::Open || self.pointer_over));
        if wanted == self.passthrough {
            return None;
        }
        self.passthrough = wanted;
        Some(wanted)
    }

    /// True when the pointer needs watching — the drawer always does while it
    /// is on screen, because hover is how it opens.
    /// While it is meant to be up, hidden for a full-screen app included: the
    /// same poll samples the foreground, and it is the only thing that sees
    /// that app go. With the desktop notes hidden the Drawer is all that keeps
    /// the poll running, so stopping it here hid the Drawer for good after one
    /// full-screen moment, a video or a screen snip.
    pub fn wants_pointer_polling(&self) -> bool {
        self.visible
    }
}

/// A rectangle `length` along `edge` from `offset`, `thickness` deep, flush
/// with that edge of `area`.
fn edge_rect(area: Rect, edge: Edge, offset: i32, length: i32, thickness: i32) -> Rect {
    match edge {
        Edge::Top => Rect::new(area.x + offset, area.y, length, thickness),
        Edge::Bottom => Rect::new(
            area.x + offset,
            area.bottom() - thickness,
            length,
            thickness,
        ),
        Edge::Left => Rect::new(area.x, area.y + offset, thickness, length),
        Edge::Right => Rect::new(area.right() - thickness, area.y + offset, thickness, length),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(name: &str, bounds: Rect, scale: f64, primary: bool) -> Monitor {
        Monitor {
            name: name.into(),
            id: String::new(),
            bounds,
            work_area: bounds,
            scale,
            is_primary: primary,
        }
    }

    fn two_screens() -> Vec<Monitor> {
        vec![
            monitor("DISPLAY1", Rect::new(0, 0, 1920, 1080), 1.0, true),
            monitor("DISPLAY2", Rect::new(-2560, -521, 2560, 1600), 1.5, false),
        ]
    }

    fn model() -> DrawerModel {
        let mut model = DrawerModel::new();
        model.set_monitors(two_screens());
        model
    }

    /// Rests the pointer at `(x, y)` for `ms`, polled every 8 ms as the real
    /// host does.
    fn rest(model: &mut DrawerModel, x: i32, y: i32, ms: u64) {
        let start = model.clock;
        let mut t = start;
        loop {
            model.set_clock(t);
            model.pointer_moved(x, y);
            if t >= start + ms {
                break;
            }
            t += 8;
        }
    }

    fn open(model: &mut DrawerModel) -> Rect {
        let tab = model.tab_rect();
        rest(model, tab.x + tab.width / 2, tab.y + tab.height / 2, 200);
        assert_eq!(model.depth(), Depth::Open);
        model.bounds()
    }

    /// A real click: pressed, held over several poll ticks, released.
    fn click_at(model: &mut DrawerModel, x: i32, y: i32) -> Effects {
        model.pointer_moved(x, y);
        model.pointer_down(x, y);
        for _ in 0..5 {
            model.clock += 8;
            model.pointer_moved(x, y);
        }
        model.pointer_up(x, y)
    }

    fn button_centre(model: &DrawerModel, action: DrawerAction) -> (i32, i32) {
        let strip = model.open_rect();
        let (_, rect) = model
            .button_rects()
            .into_iter()
            .find(|(a, _)| *a == action)
            .unwrap();
        (
            strip.x + rect.x + rect.width / 2,
            strip.y + rect.y + rect.height / 2,
        )
    }

    // ---- found with Ctrl+Shift+Alt+D ----

    #[test]
    fn found_it_comes_to_the_top_centre_of_the_pointers_screen_and_stays() {
        let mut model = model();
        // Left on the primary's left edge, then hidden from the tray.
        model.set_anchor_at(10, 500, Edge::Left, 400);
        model.set_visible(false);
        assert!(model.bounds().is_empty());

        // The pointer is on the second screen (2560 wide at 150 %).
        let effects = model.reveal_at(-1000, 300);
        assert!(model.is_visible());
        assert_eq!(model.current_monitor(), "DISPLAY2");
        let tab = model.tab_rect();
        let tab_length = (TAB_LENGTH as f32 * 1.5).round() as i32;
        assert_eq!(model.anchor().edge, Edge::Top);
        assert_eq!(tab.y, -521, "flush with the top of that screen");
        assert_eq!(tab.x, -2560 + (2560 - tab_length) / 2, "centred");
        assert_eq!(model.bounds(), tab, "collapsed, on screen");
        assert!(effects.anchors_changed, "saved, as a drag there would be");
        assert_eq!(effects.set_bounds, Some(tab));

        // The primary keeps the place it had.
        assert_eq!(
            model.anchors().get("DISPLAY1").map(|a| a.edge),
            Some(Edge::Left)
        );
    }

    #[test]
    fn found_it_lets_go_of_an_open_or_held_strip() {
        let mut model = model();
        open(&mut model);
        model.set_held(true);
        model.reveal_at(500, 500);
        assert_eq!(model.depth(), Depth::Collapsed);
        assert!(!model.is_held());
        assert_eq!(model.current_monitor(), "DISPLAY1");
    }

    // ---- the tab ----

    #[test]
    fn a_new_drawer_is_a_112_by_16_tab_centred_on_the_top_edge() {
        let model = model();
        assert_eq!(model.depth(), Depth::Collapsed);
        assert_eq!(model.anchor().edge, Edge::Top);
        assert_eq!(model.bounds(), Rect::new(904, 0, 112, 16));
    }

    #[test]
    fn on_a_side_edge_the_tab_stands_upright() {
        let mut model = model();
        model.set_anchor_at(10, 500, Edge::Right, 400);
        assert_eq!(model.bounds(), Rect::new(1904, 400, 16, 112));
        model.set_anchor_at(10, 500, Edge::Left, 400);
        assert_eq!(model.bounds(), Rect::new(0, 400, 16, 112));
    }

    #[test]
    fn the_drawer_is_sized_in_its_monitors_own_scale() {
        let mut model = model();
        model.set_anchor_at(-2000, 0, Edge::Right, 100);
        let tab = model.bounds();
        assert_eq!((tab.width, tab.height), (24, 168));
    }

    // ---- opening and closing ----

    #[test]
    fn it_opens_120_ms_after_the_pointer_arrives_not_before() {
        let mut model = model();
        let tab = model.tab_rect();
        rest(&mut model, tab.x + 50, tab.y + 8, 112);
        assert_eq!(model.depth(), Depth::Collapsed, "not yet at 112 ms");
        rest(&mut model, tab.x + 50, tab.y + 8, 8);
        assert_eq!(model.depth(), Depth::Open, "open at 120 ms");
    }

    #[test]
    fn passing_across_the_tab_does_not_open_it() {
        let mut model = model();
        let tab = model.tab_rect();
        rest(&mut model, tab.x + 50, tab.y + 8, 64);
        rest(&mut model, tab.x + 50, tab.y + 300, 400);
        assert_eq!(model.depth(), Depth::Collapsed);
    }

    #[test]
    fn the_pointer_on_the_tab_takes_it_out_of_passthrough_at_once() {
        // A click before the 120 ms must reach the tab, not the app below.
        let mut model = model();
        let tab = model.tab_rect();
        model.set_clock(0);
        let effects = model.pointer_moved(tab.x + 50, tab.y + 8);
        assert_eq!(effects.set_passthrough, Some(false));
        assert_eq!(model.depth(), Depth::Collapsed);
    }

    #[test]
    fn it_closes_400_ms_after_the_pointer_leaves_and_not_before() {
        let mut model = model();
        open(&mut model);
        rest(&mut model, 10, 600, 392);
        assert_eq!(model.depth(), Depth::Open, "still open at 392 ms");
        rest(&mut model, 10, 600, 8);
        assert_eq!(model.depth(), Depth::Collapsed, "closed at 400 ms");
        assert!(model.is_passthrough());
    }

    #[test]
    fn coming_back_within_400_ms_keeps_it_open() {
        let mut model = model();
        let strip = open(&mut model);
        rest(&mut model, 10, 600, 300);
        rest(&mut model, strip.x + 5, strip.y + 5, 8);
        rest(&mut model, 10, 600, 300);
        assert_eq!(model.depth(), Depth::Open);
    }

    #[test]
    fn the_open_strip_is_211_by_56_and_centred_on_the_tab() {
        let mut model = model();
        let tab = model.tab_rect();
        let strip = open(&mut model);
        assert_eq!((strip.width, strip.height), (211, 56));
        assert_eq!(strip.y, 0);
        assert!((strip.x + strip.width / 2 - (tab.x + tab.width / 2)).abs() <= 1);
    }

    #[test]
    fn on_a_side_edge_it_opens_inward_and_upright() {
        let mut model = model();
        model.set_anchor_at(10, 500, Edge::Right, 400);
        let strip = open(&mut model);
        assert_eq!((strip.width, strip.height), (56, 211));
        assert_eq!(strip.right(), 1920);
        let (_, first) = model.button_rects()[0];
        let (_, last) = model.button_rects()[3];
        assert!(last.y > first.y, "buttons run down the strip");
    }

    #[test]
    fn the_strip_is_kept_inside_the_screen_at_a_corner() {
        let mut model = model();
        model.set_anchor_at(10, 0, Edge::Top, 0);
        let strip = open(&mut model);
        assert_eq!(strip.x, 0);
    }

    // ---- buttons and the tab ----

    #[test]
    fn each_button_fires_its_action() {
        for action in BUTTONS {
            let mut model = model();
            open(&mut model);
            let (x, y) = button_centre(&model, action);
            let effects = click_at(&mut model, x, y);
            assert_eq!(effects.action, Some(action), "{action:?}");
        }
    }

    #[test]
    fn clicking_the_tab_itself_opens_focus_mode() {
        let mut model = model();
        let tab = model.tab_rect();
        let effects = click_at(&mut model, tab.x + 50, tab.y + 8);
        assert_eq!(effects.action, Some(DrawerAction::FocusMode));
    }

    #[test]
    fn clicking_the_open_strip_off_any_button_is_the_tab() {
        let mut model = model();
        let strip = open(&mut model);
        // The gap at the divider.
        let effects = click_at(&mut model, strip.x + DIVIDER_AT, strip.y + 28);
        assert_eq!(effects.action, Some(DrawerAction::FocusMode));
        assert_eq!(model.depth(), Depth::Collapsed);
    }

    #[test]
    fn the_overlay_toggle_leaves_the_strip_open() {
        let mut model = model();
        open(&mut model);
        let (x, y) = button_centre(&model, DrawerAction::ToggleOverlay);
        click_at(&mut model, x, y);
        assert_eq!(model.depth(), Depth::Open);
    }

    #[test]
    fn a_click_that_jitters_a_pixel_or_two_is_still_a_click() {
        let mut model = model();
        open(&mut model);
        let (x, y) = button_centre(&model, DrawerAction::NewNote);
        model.pointer_down(x, y);
        model.pointer_moved(x + 2, y - 1);
        let effects = model.pointer_up(x + 2, y - 1);
        assert_eq!(effects.action, Some(DrawerAction::NewNote));
        assert!(!effects.anchors_changed);
    }

    #[test]
    fn hovering_a_button_names_it_for_the_tooltip() {
        let mut model = model();
        open(&mut model);
        let (x, y) = button_centre(&model, DrawerAction::FocusMode);
        rest(&mut model, x, y, 8);
        let (action, rect) = model.hovered_button().unwrap();
        assert_eq!(action, DrawerAction::FocusMode);
        assert!(rect.contains(x, y));
    }

    #[test]
    fn labels_and_keycaps() {
        assert_eq!(
            DrawerAction::FocusMode.keys(),
            ["Ctrl", "Shift", "Alt", "G"]
        );
        // New note has a shortcut too.
        assert_eq!(DrawerAction::NewNote.keys(), ["Ctrl", "Shift", "Alt", "N"]);
        assert!(DrawerAction::OpenPinlo.keys().is_empty());
        assert_eq!(DrawerAction::ToggleOverlay.label(true), "Desktop notes: on");
        assert_eq!(
            DrawerAction::ToggleOverlay.label(false),
            "Desktop notes: off"
        );
    }

    // ---- held open by the quick paper ----

    #[test]
    fn a_held_drawer_stays_open_until_released_then_closes_400_ms_later() {
        let mut model = model();
        open(&mut model);
        model.set_held(true);
        rest(&mut model, 10, 600, 2000);
        assert_eq!(model.depth(), Depth::Open);
        model.set_held(false);
        rest(&mut model, 10, 600, 392);
        assert_eq!(model.depth(), Depth::Open);
        rest(&mut model, 10, 600, 8);
        assert_eq!(model.depth(), Depth::Collapsed);
    }

    // ---- dragging ----

    #[test]
    fn dragging_to_the_left_of_the_screen_stands_it_upright_on_the_left_edge() {
        let mut model = model();
        let tab = model.tab_rect();
        model.pointer_moved(tab.x + 50, tab.y + 8);
        model.pointer_down(tab.x + 50, tab.y + 8);
        model.pointer_moved(4, 500);
        let effects = model.pointer_up(4, 500);

        assert!(effects.anchors_changed);
        assert_eq!(effects.action, None);
        assert_eq!(model.anchor().edge, Edge::Left);
        assert_eq!(model.bounds(), Rect::new(0, 444, 16, 112));
    }

    #[test]
    fn dragging_from_a_button_is_a_move_not_a_click() {
        let mut model = model();
        open(&mut model);
        let (x, y) = button_centre(&model, DrawerAction::OpenPinlo);
        model.pointer_down(x, y);
        model.pointer_moved(1900, 600);
        let effects = model.pointer_up(1900, 600);
        assert_eq!(effects.action, None);
        assert_eq!(model.anchor().edge, Edge::Right);
        assert_eq!(model.depth(), Depth::Collapsed);
    }

    #[test]
    fn a_held_click_is_still_a_click_even_though_the_real_host_polls_it_repeatedly() {
        let mut model = model();
        let tab = model.tab_rect();
        let (x, y) = (tab.x + 2, tab.y + 2);
        model.pointer_down(x, y);
        for _ in 0..10 {
            model.pointer_moved(x, y);
        }
        let effects = model.pointer_up(x, y);
        assert_eq!(effects.action, Some(DrawerAction::FocusMode));
        assert_eq!(model.anchor().edge, Edge::Top, "a click must not re-anchor");
    }

    #[test]
    fn dragging_the_drawer_onto_another_monitor_moves_it_there() {
        let mut model = model();
        let tab = model.tab_rect();
        model.pointer_down(tab.x + 50, tab.y + 8);
        model.pointer_moved(-2500, 200);
        model.pointer_up(-2500, 200);

        assert_eq!(model.current_monitor(), "DISPLAY2");
        assert_eq!(model.anchor().edge, Edge::Left);
        assert!(Rect::new(-2560, -521, 2560, 1600).intersects(&model.bounds()));
    }

    #[test]
    fn dragging_across_a_screen_does_not_move_the_drawers_place_on_it() {
        // From the right screen's top to the left screen's: on the way the
        // tab passes over the right screen's top-left corner, which must not
        // become its place there.
        let mut model = model();
        let before = model.anchor();
        let tab = model.tab_rect();
        model.pointer_down(tab.x + 56, tab.y + 8);
        for (x, y) in [(600, 4), (100, 4), (8, 4), (-300, -500), (-1280, -500)] {
            model.pointer_moved(x, y);
        }
        model.pointer_up(-1280, -500);

        assert_eq!(model.current_monitor(), "DISPLAY2");
        assert!(
            !model.anchors().contains_key("DISPLAY1"),
            "the screen it crossed gained no anchor: {:?}",
            model.anchors()
        );
        model.set_current_monitor("DISPLAY1");
        assert_eq!(model.anchor(), before, "still centred on the top edge");
    }

    #[test]
    fn it_comes_back_on_the_screen_it_was_last_on_if_that_screen_is_attached() {
        let mut model = model();
        model.set_current_monitor("DISPLAY2");
        assert_eq!(model.current_monitor(), "DISPLAY2");
        assert!(Rect::new(-2560, -521, 2560, 1600).intersects(&model.bounds()));

        let mut single = DrawerModel::new();
        single.set_monitors(vec![monitor(
            "DISPLAY1",
            Rect::new(0, 0, 1920, 1080),
            1.0,
            true,
        )]);
        assert_eq!(single.set_current_monitor("DISPLAY2"), Effects::default());
        assert_eq!(single.current_monitor(), "DISPLAY1");
    }

    #[test]
    fn the_drawer_remembers_a_different_position_on_each_monitor() {
        let mut model = model();
        model.set_anchor_at(100, 100, Edge::Left, 200);
        model.set_anchor_at(-2000, 0, Edge::Bottom, 400);

        assert_eq!(model.anchors().len(), 2);
        assert_eq!(model.anchors()["DISPLAY1"].edge, Edge::Left);
        assert_eq!(model.anchors()["DISPLAY2"].edge, Edge::Bottom);
    }

    #[test]
    fn unplugging_the_drawers_monitor_moves_it_to_the_primary_rather_than_losing_it() {
        let mut model = model();
        model.set_anchor_at(-2000, 0, Edge::Left, 200);
        assert_eq!(model.current_monitor(), "DISPLAY2");

        model.set_monitors(vec![monitor(
            "DISPLAY1",
            Rect::new(0, 0, 1920, 1080),
            1.0,
            true,
        )]);
        assert_eq!(model.current_monitor(), "DISPLAY1");
        assert!(Rect::new(0, 0, 1920, 1080).intersects(&model.bounds()));
    }

    #[test]
    fn an_anchor_for_a_detached_monitor_is_kept_for_when_it_comes_back() {
        let mut model = model();
        model.set_anchor_at(-2000, 0, Edge::Top, 300);
        model.set_monitors(vec![monitor(
            "DISPLAY1",
            Rect::new(0, 0, 1920, 1080),
            1.0,
            true,
        )]);
        assert!(model.anchors().contains_key("DISPLAY2"));
    }

    /// Two screens with device paths, named as Windows numbers them.
    fn named(first: &str, second: &str) -> Vec<Monitor> {
        let mut screens = two_screens();
        screens[0].name = first.into();
        screens[0].id = "PATH-PRIMARY".into();
        screens[1].name = second.into();
        screens[1].id = "PATH-LEFT".into();
        screens
    }

    /// Windows renumbers `\\.\DISPLAYn` when a screen is switched
    /// on or off; the Drawer stays on its screen, at its place.
    #[test]
    fn the_drawer_keeps_its_screen_and_place_when_windows_renumbers_them() {
        let mut model = DrawerModel::new();
        model.set_monitors(named("DISPLAY1", "DISPLAY2"));
        model.set_anchor_at(-2000, 0, Edge::Left, 200);
        assert_eq!(model.current_monitor(), "PATH-LEFT");
        let before = model.bounds();

        model.set_monitors(named("DISPLAY2", "DISPLAY1"));
        assert_eq!(model.current_monitor(), "PATH-LEFT");
        assert_eq!(model.bounds(), before);
        assert!(!model.anchors().contains_key("DISPLAY2"));
    }

    /// What older builds saved, keyed by `DISPLAYn`, is taken over once by
    /// the screen that has that name now, and saved under its path.
    #[test]
    fn a_place_saved_under_a_display_number_moves_to_that_screens_path() {
        let mut model = DrawerModel::new();
        model.set_monitors(named("DISPLAY1", "DISPLAY2"));
        let old = Anchor {
            edge: Edge::Left,
            offset: 200,
        };
        let effects = model.set_anchors(BTreeMap::from([("DISPLAY2".to_string(), old)]));
        assert!(effects.anchors_changed, "saved under the new key at once");
        model.set_current_monitor("DISPLAY2");
        assert_eq!(model.current_monitor(), "PATH-LEFT");
        assert_eq!(model.anchors().get("PATH-LEFT"), Some(&old));
        assert!(!model.anchors().contains_key("DISPLAY2"));
        assert_eq!(model.anchor(), old);

        // A screen that is not attached keeps its old key until it is.
        let mut model = DrawerModel::new();
        model.set_monitors(named("DISPLAY1", "DISPLAY2"));
        model.set_anchors(BTreeMap::from([("DISPLAY7".to_string(), old)]));
        assert!(model.anchors().contains_key("DISPLAY7"));
    }

    #[test]
    fn a_drawer_dragged_past_the_bottom_of_the_screen_is_pulled_back() {
        let mut model = model();
        model.set_anchor_at(100, 100, Edge::Right, 99_999);
        assert!(model.bounds().bottom() <= 1080);
    }

    // ---- hidden ----

    #[test]
    fn hiding_the_drawer_collapses_it_and_hands_the_pointer_back() {
        let mut model = model();
        open(&mut model);
        assert!(!model.is_passthrough());
        let effects = model.set_visible(false);
        assert_eq!(effects.set_passthrough, Some(true));
        assert_eq!(model.depth(), Depth::Collapsed);
        assert!(model.bounds().is_empty());
    }

    #[test]
    fn a_full_screen_app_hides_it_and_it_comes_back_after() {
        let mut model = model();
        model.set_suppressed(true);
        assert!(model.bounds().is_empty());
        assert_eq!(model.pointer_moved(960, 4), Effects::default());
        assert!(
            model.wants_pointer_polling(),
            "kept polling, or nothing sees the app go"
        );
        model.set_suppressed(false);
        assert_eq!(model.bounds(), Rect::new(904, 0, 112, 16));

        model.set_visible(false);
        assert!(!model.wants_pointer_polling(), "hidden by choice: no poll");
    }
}
