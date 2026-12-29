//! Geometry in the one coordinate space that survives a mixed-DPI,
//! multi-monitor desktop: **physical virtual-screen pixels**.
//!
//! The M0 spike established this and
//! ADR 0001 kept it: `GetCursorPos` already reports this space, every monitor
//! lives in it regardless of its scale factor, and a monitor to the left of the
//! primary has negative coordinates. Nothing here converts DPI, because no
//! conversion is the correct amount of conversion once everything is physical.

use serde::{Deserialize, Serialize};

/// A rectangle in physical virtual-screen pixels.
///
/// Half-open on the far edges: `contains` is `x <= p < x + width`. Two notes
/// sharing an edge must not both claim the pixel on it, or the passthrough flag
/// flickers as the pointer crosses.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub const ZERO: Rect = Rect {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
    };

    pub const fn new(x: i32, y: i32, width: i32, height: i32) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    pub const fn right(&self) -> i32 {
        self.x + self.width
    }

    pub const fn bottom(&self) -> i32 {
        self.y + self.height
    }

    pub const fn is_empty(&self) -> bool {
        self.width <= 0 || self.height <= 0
    }

    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }

    pub fn intersects(&self, other: &Rect) -> bool {
        !self.is_empty()
            && !other.is_empty()
            && self.x < other.right()
            && other.x < self.right()
            && self.y < other.bottom()
            && other.y < self.bottom()
    }

    /// Smallest rectangle containing both. An empty operand is ignored rather
    /// than dragging the union back to the origin.
    pub fn union(&self, other: &Rect) -> Rect {
        if self.is_empty() {
            return *other;
        }
        if other.is_empty() {
            return *self;
        }
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Rect::new(
            x,
            y,
            self.right().max(other.right()) - x,
            self.bottom().max(other.bottom()) - y,
        )
    }

    pub fn translate(&self, dx: i32, dy: i32) -> Rect {
        Rect::new(self.x + dx, self.y + dy, self.width, self.height)
    }

    /// Moves `self` so it lies wholly inside `bounds`, shrinking only if it
    /// cannot fit. Used when a monitor is unplugged underneath a note: the note
    /// must come back into view rather than sit at coordinates that no longer
    /// exist.
    pub fn clamp_into(&self, bounds: &Rect) -> Rect {
        if bounds.is_empty() {
            return *self;
        }
        let width = self.width.min(bounds.width);
        let height = self.height.min(bounds.height);
        let x = self.x.clamp(bounds.x, bounds.right() - width);
        let y = self.y.clamp(bounds.y, bounds.bottom() - height);
        Rect::new(x, y, width, height)
    }
}

/// One display, as the windowing system reports it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Monitor {
    /// The device name (`\\.\DISPLAY1`). Windows renumbers it when a screen
    /// is switched on or off, so nothing is remembered by it.
    pub name: String,
    /// The screen's device path (`\\?\DISPLAY#GSM5B09#…`), which keeps across
    /// a renumbering; empty where the system gives none.
    #[serde(default)]
    pub id: String,
    /// Full monitor bounds in physical virtual-screen pixels.
    pub bounds: Rect,
    /// Bounds minus the taskbar and any other appbar.
    pub work_area: Rect,
    /// 1.0 at 100%, 1.5 at 150%. Carried for the drawer's own sizing; the
    /// overlay never needs it, which is the point of a physical space.
    pub scale: f64,
    pub is_primary: bool,
}

impl Monitor {
    /// What the Drawer remembers this screen by (`drawer.anchors`,
    /// `drawer.monitor`): its device path, or its name where it has none.
    pub fn key(&self) -> &str {
        if self.id.is_empty() {
            &self.name
        } else {
            &self.id
        }
    }
}

/// The bounding box of every monitor — the coordinate space the overlay window
/// spans, per ADR 0001's "one window rather than one per monitor".
pub fn virtual_bounds(monitors: &[Monitor]) -> Rect {
    monitors
        .iter()
        .fold(Rect::ZERO, |acc, monitor| acc.union(&monitor.bounds))
}

/// The monitor a point falls on, or the primary when it falls in a gap between
/// monitors whose union is not a rectangle.
pub fn monitor_at(monitors: &[Monitor], x: i32, y: i32) -> Option<&Monitor> {
    monitors
        .iter()
        .find(|m| m.bounds.contains(x, y))
        .or_else(|| monitors.iter().find(|m| m.is_primary))
        .or_else(|| monitors.first())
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

    /// The arrangement the M0 spike was measured on, and the reason the whole
    /// crate works in physical pixels: mixed DPI *and* negative coordinates.
    fn spike_bed() -> Vec<Monitor> {
        vec![
            monitor("DISPLAY1", Rect::new(0, 0, 1920, 1080), 1.0, true),
            monitor("DISPLAY5", Rect::new(1920, 9, 1920, 1080), 1.0, false),
            monitor("DISPLAY2", Rect::new(-2560, -521, 2560, 1600), 1.5, false),
        ]
    }

    #[test]
    fn the_far_edges_are_exclusive() {
        let r = Rect::new(100, 100, 200, 50);
        assert!(r.contains(100, 100), "top-left corner is inside");
        assert!(!r.contains(300, 120));
        assert!(!r.contains(150, 150));
    }

    #[test]
    fn negative_coordinates_work_for_monitors_left_of_the_primary() {
        let r = Rect::new(-1720, 40, 200, 50);
        assert!(r.contains(-1700, 60));
        assert!(!r.contains(20, 60));
    }

    #[test]
    fn the_virtual_bounds_span_every_monitor_including_negative_origins() {
        let bounds = virtual_bounds(&spike_bed());
        assert_eq!(bounds, Rect::new(-2560, -521, 6400, 1610));
    }

    #[test]
    fn virtual_bounds_of_nothing_is_empty_rather_than_a_pixel_at_the_origin() {
        assert!(virtual_bounds(&[]).is_empty());
    }

    #[test]
    fn a_union_ignores_an_empty_operand() {
        let r = Rect::new(10, 10, 5, 5);
        assert_eq!(r.union(&Rect::ZERO), r);
        assert_eq!(Rect::ZERO.union(&r), r);
    }

    #[test]
    fn a_point_finds_the_scaled_monitor_it_is_on() {
        let bed = spike_bed();
        let found = monitor_at(&bed, -1000, 0).unwrap();
        assert_eq!(found.name, "DISPLAY2");
        assert_eq!(found.scale, 1.5);
    }

    #[test]
    fn a_point_in_a_gap_falls_back_to_the_primary() {
        // DISPLAY5 starts at y = 9, so (2000, 2) is inside the virtual bounds
        // but on no monitor at all.
        let bed = spike_bed();
        assert!(bed.iter().all(|m| !m.bounds.contains(2000, 2)));
        assert!(monitor_at(&bed, 2000, 2).unwrap().is_primary);
    }

    #[test]
    fn unplugging_a_monitor_pulls_its_notes_back_into_view() {
        // A note that lived on DISPLAY2 at negative coordinates, after DISPLAY2
        // goes away and only the primary is left.
        let stranded = Rect::new(-2400, -400, 240, 160);
        let remaining = Rect::new(0, 0, 1920, 1080);

        let rescued = stranded.clamp_into(&remaining);
        assert_eq!(rescued, Rect::new(0, 0, 240, 160));
        assert!(remaining.contains(rescued.x, rescued.y));
    }

    #[test]
    fn clamping_leaves_a_note_that_is_already_visible_exactly_where_it_was() {
        let note = Rect::new(300, 200, 240, 160);
        assert_eq!(note.clamp_into(&Rect::new(0, 0, 1920, 1080)), note);
    }

    #[test]
    fn a_note_larger_than_the_screen_shrinks_rather_than_escaping_it() {
        let huge = Rect::new(-50, -50, 4000, 3000);
        let screen = Rect::new(0, 0, 1920, 1080);
        assert_eq!(huge.clamp_into(&screen), screen);
    }
}
