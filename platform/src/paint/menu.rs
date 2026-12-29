//! A desktop square's right-click menu, drawn in Pinlo's own look
//!  rather than Windows' grey one: the overlay panel colour, a
//! hairline border, rounded rows that light under the pointer, hairline
//! separators — the main window's card menu (`NoteContextMenu.tsx`) in the
//! native surfaces' vocabulary.
//!
//! Layout and painting are separate, as the peek's are: the host needs the
//! menu's rows to hit-test before it draws.

use crate::geometry::Rect;
use crate::paint::canvas::{Bounds, Canvas, Color};
use crate::paint::clay::Clay;
use crate::paint::fonts::{Face, FontSet};
use crate::paint::note::cap_height;
use crate::paint::text::{draw_run, measure};

/// The menu's measurements at 100 %.
mod size {
    pub const PAD: f32 = 6.0;
    pub const ROW: f32 = 32.0;
    pub const TEXT: f32 = 13.5;
    pub const TEXT_X: f32 = 12.0;
    pub const MIN_WIDTH: f32 = 196.0;
    pub const SEPARATOR: f32 = 9.0;
    pub const RADIUS: f32 = 10.0;
    pub const ROW_RADIUS: f32 = 7.0;
    pub const SHADOW: f32 = 18.0;
    /// Room around the panel in its window for the shadow.
    pub const MARGIN: f32 = 16.0;
}

/// One row: its words, an id the host gives it, a hairline above it, and a
/// tick at its right end when it is a setting that is on.
#[derive(Debug, Clone, PartialEq)]
pub struct MenuItem {
    pub label: String,
    pub id: usize,
    pub separator_before: bool,
    pub checked: bool,
}

/// A menu laid out at a spot: its window, its panel inside it, each row's box.
#[derive(Debug, Clone, PartialEq)]
pub struct MenuLayout {
    pub scale: f32,
    /// The whole window, shadow room included, in physical screen pixels.
    pub window: Rect,
    /// The panel, in the same pixels.
    pub panel: Rect,
    pub items: Vec<MenuItem>,
    /// Each row's box, in the same pixels.
    pub rows: Vec<Rect>,
}

impl MenuLayout {
    /// The row under (`x`, `y`), by its index.
    pub fn row_at(&self, x: i32, y: i32) -> Option<usize> {
        self.rows.iter().position(|row| row.contains(x, y))
    }
}

/// Lays `items` out with the panel's top-left at the pointer (`at`), moved
/// to stay inside `work_area` (up and left of the pointer near an edge).
pub fn layout_menu(
    items: Vec<MenuItem>,
    fonts: &FontSet,
    scale: f32,
    at: (i32, i32),
    work_area: Rect,
) -> MenuLayout {
    let s = scale;
    let font = fonts.face(Face::Body);
    let widest = items
        .iter()
        .map(|item| measure(&item.label, font, size::TEXT * s))
        .fold(0.0f32, f32::max);
    let width = (widest + (size::TEXT_X * 2.0 + size::PAD * 2.0 + 20.0) * s)
        .max(size::MIN_WIDTH * s)
        .ceil() as i32;
    let separators = items.iter().skip(1).filter(|i| i.separator_before).count() as f32;
    let height = ((size::PAD * 2.0 + size::ROW * items.len() as f32 + size::SEPARATOR * separators)
        * s)
        .ceil() as i32;

    // Below-right of the pointer, flipped up or left where the screen ends.
    let mut x = at.0;
    let mut y = at.1;
    if x + width > work_area.right() {
        x = (at.0 - width).max(work_area.x);
    }
    if y + height > work_area.bottom() {
        y = (at.1 - height).max(work_area.y);
    }
    let panel = Rect::new(x, y, width, height);
    let margin = (size::MARGIN * s).ceil() as i32;
    let window = Rect::new(
        x - margin,
        y - margin,
        width + margin * 2,
        height + margin * 2,
    );

    let mut rows = Vec::with_capacity(items.len());
    let mut top = y as f32 + size::PAD * s;
    for (i, item) in items.iter().enumerate() {
        if i > 0 && item.separator_before {
            top += size::SEPARATOR * s;
        }
        rows.push(Rect::new(
            x + (size::PAD * s).round() as i32,
            top.round() as i32,
            width - (size::PAD * 2.0 * s).round() as i32,
            (size::ROW * s).round() as i32,
        ));
        top += size::ROW * s;
    }
    MenuLayout {
        scale,
        window,
        panel,
        items,
        rows,
    }
}

/// Draws the menu onto `canvas` (its own window, top-left at `origin`), the
/// row `hovered` lit.
pub fn paint_menu(
    canvas: &mut Canvas,
    origin: (i32, i32),
    menu: &MenuLayout,
    hovered: Option<usize>,
    clay: &Clay,
    fonts: &FontSet,
) {
    canvas.clear();
    let s = menu.scale;
    let at = |r: Rect| {
        Bounds::new(
            (r.x - origin.0) as f32,
            (r.y - origin.1) as f32,
            r.width as f32,
            r.height as f32,
        )
    };
    let panel = at(menu.panel);
    canvas.fill_soft_rect(
        Bounds::new(panel.x, panel.y + 6.0 * s, panel.width, panel.height),
        size::RADIUS * s,
        size::SHADOW * s,
        Color::rgba(0, 0, 0, 90),
    );
    // The hairline border, then the panel inside it.
    canvas.fill_rounded_rect(panel, size::RADIUS * s, clay.line);
    let hair = s.max(1.0);
    canvas.fill_rounded_rect(panel.inset(hair), size::RADIUS * s - hair, clay.panel);

    let font = fonts.face(Face::Body);
    let text = size::TEXT * s;
    let cap = cap_height(font, text);
    for (i, (item, row)) in menu.items.iter().zip(&menu.rows).enumerate() {
        let b = at(*row);
        if i > 0 && item.separator_before {
            let y = b.y - size::SEPARATOR * s / 2.0;
            canvas.fill_rounded_rect(
                Bounds::new(
                    panel.x + size::PAD * s,
                    y.round(),
                    panel.width - size::PAD * 2.0 * s,
                    hair,
                ),
                0.0,
                clay.line,
            );
        }
        if hovered == Some(i) {
            canvas.fill_rounded_rect(b, size::ROW_RADIUS * s, clay.button);
        }
        draw_run(
            canvas,
            &item.label,
            b.x + size::TEXT_X * s,
            (b.y + b.height / 2.0 + cap / 2.0).round(),
            font,
            text,
            clay.ink,
            0.0,
        );
        if item.checked {
            // Two strokes, as the peek draws its ticks; inside the 20 px the
            // layout keeps past the widest label.
            let cx = b.x + b.width - size::TEXT_X * s - 5.0 * s;
            let cy = b.y + b.height / 2.0;
            let stroke = 1.8 * s;
            canvas.fill_capsule(
                (cx - 5.0 * s, cy),
                (cx - 1.5 * s, cy + 3.5 * s),
                stroke,
                clay.ink,
            );
            canvas.fill_capsule(
                (cx - 1.5 * s, cy + 3.5 * s),
                (cx + 5.0 * s, cy - 4.0 * s),
                stroke,
                clay.ink,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appearance::{ResolvedTheme, Typeface};

    fn items() -> Vec<MenuItem> {
        ["Open note", "Keep open on desktop", "Set emoji…"]
            .iter()
            .enumerate()
            .map(|(i, label)| MenuItem {
                label: label.to_string(),
                id: i,
                separator_before: i == 1,
                checked: false,
            })
            .collect()
    }

    #[test]
    fn the_menu_opens_at_the_pointer_and_flips_at_the_screens_edge() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let screen = Rect::new(0, 0, 1920, 1040);
        let menu = layout_menu(items(), &fonts, 1.0, (100, 100), screen);
        assert_eq!((menu.panel.x, menu.panel.y), (100, 100));
        assert!(menu.panel.width >= 196);
        // 3 rows of 32, one separator of 9, padding 6 above and below.
        assert_eq!(menu.panel.height, 3 * 32 + 9 + 12);
        assert_eq!(menu.row_at(150, 100 + 6 + 10), Some(0));
        assert_eq!(menu.row_at(150, 100 + 6 + 32 + 9 + 10), Some(1));
        assert_eq!(menu.row_at(150, 100 + 6 + 32 + 4), None, "the separator");
        // At the bottom-right corner it opens up and to the left.
        let corner = layout_menu(items(), &fonts, 1.0, (1910, 1030), screen);
        assert!(corner.panel.right() <= 1910 && corner.panel.bottom() <= 1030);
        assert!(screen.contains(corner.panel.x, corner.panel.y));
    }

    #[test]
    fn a_checked_row_draws_its_tick_and_an_unchecked_one_does_not() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let clay = Clay::for_theme(ResolvedTheme::Dark);
        let mut rows = items();
        rows[0].checked = false;
        let menu = layout_menu(
            rows.clone(),
            &fonts,
            1.0,
            (40, 40),
            Rect::new(0, 0, 800, 600),
        );
        rows[0].checked = true;
        let ticked = layout_menu(rows, &fonts, 1.0, (40, 40), Rect::new(0, 0, 800, 600));
        assert_eq!(
            menu.panel, ticked.panel,
            "the tick takes no room of its own"
        );
        let (w, h) = (menu.window.width as u32, menu.window.height as u32);
        let origin = (menu.window.x, menu.window.y);
        let mut plain = Canvas::new(w, h);
        paint_menu(&mut plain, origin, &menu, None, &clay, &fonts);
        let mut tick = Canvas::new(w, h);
        paint_menu(&mut tick, origin, &ticked, None, &clay, &fonts);
        // The tick sits at the row's right end.
        let row = menu.rows[0];
        let changed = (row.right() - 30..row.right())
            .flat_map(|x| (row.y..row.bottom()).map(move |y| (x, y)))
            .filter(|&(x, y)| {
                let (px, py) = ((x - origin.0) as u32, (y - origin.1) as u32);
                plain.pixel_at(px, py) != tick.pixel_at(px, py)
            })
            .count();
        assert!(changed > 10, "a tick was drawn ({changed} pixels)");
    }

    #[test]
    fn painting_lights_the_hovered_row_only() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let clay = Clay::for_theme(ResolvedTheme::Dark);
        let menu = layout_menu(items(), &fonts, 1.0, (40, 40), Rect::new(0, 0, 800, 600));
        let (w, h) = (menu.window.width as u32, menu.window.height as u32);
        let origin = (menu.window.x, menu.window.y);
        let mut plain = Canvas::new(w, h);
        paint_menu(&mut plain, origin, &menu, None, &clay, &fonts);
        let mut lit = Canvas::new(w, h);
        paint_menu(&mut lit, origin, &menu, Some(0), &clay, &fonts);
        let row = menu.rows[0];
        let inside = (
            (row.right() - 4 - origin.0) as u32,
            (row.y + 4 - origin.1) as u32,
        );
        assert_ne!(
            plain.pixel_at(inside.0, inside.1),
            lit.pixel_at(inside.0, inside.1)
        );
        let other = menu.rows[2];
        let elsewhere = (
            (other.right() - 4 - origin.0) as u32,
            (other.y + 4 - origin.1) as u32,
        );
        assert_eq!(
            plain.pixel_at(elsewhere.0, elsewhere.1),
            lit.pixel_at(elsewhere.0, elsewhere.1)
        );
    }
}
