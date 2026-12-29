//! The status card: which app is in front and what the overlay is
//! showing for it, at the top right of that app's screen for 3 s.
//!
//! Measured off `References/NativeSurfaces/unfocused-smart-rules-*`
//! (÷ 1.5625): 220 wide, 24 in from the work area's top and 20 from its
//! right, radius 9; a code icon and the heading in the body face, bold; the
//! line under it in the muted ink; "● Faded while you type" while that is so.
//! It is never hit-tested: clicks pass straight through it.

use crate::geometry::Rect;
use crate::overlay::rules::status_line;
use crate::paint::canvas::{Bounds, Canvas, Color};
use crate::paint::clay::Clay;
use crate::paint::fonts::{Face, FontSet};
use crate::paint::text::{draw_run, measure, wrap};

/// What the card says, and where.
#[derive(Debug, Clone, PartialEq)]
pub struct StatusCard {
    /// The app as Pinlo names it ("Code").
    pub app: String,
    /// Notes shown because they are attached to this app.
    pub attached: usize,
    /// Notes shown because they are kept on desktop.
    pub kept: usize,
    /// "● Faded while you type", while it is so.
    pub faded: bool,
    /// The work area of the app's monitor, and that monitor's scale.
    pub work_area: Rect,
    pub scale: f32,
}

mod size {
    pub const WIDTH: f32 = 220.0;
    pub const RADIUS: f32 = 9.0;
    pub const TOP: f32 = 24.0;
    pub const RIGHT: f32 = 20.0;
    pub const PAD: f32 = 16.0;
    pub const TITLE: f32 = 15.0;
    pub const TITLE_BASE: f32 = 26.0;
    pub const ICON_TO_TEXT: f32 = 20.8;
    pub const TEXT: f32 = 14.0;
    pub const LINE: f32 = 18.0;
    /// From the title's baseline to the first line's.
    pub const FIRST_LINE: f32 = 21.0;
    /// From the last line's baseline to the faded line's.
    pub const FADED_DROP: f32 = 22.0;
    pub const BOTTOM: f32 = 15.0;
}

impl StatusCard {
    fn lines(&self, fonts: &FontSet) -> Vec<String> {
        let s = self.scale;
        let font = fonts.face(Face::Body);
        let width = (size::WIDTH - size::PAD * 2.0) * s;
        let text = status_line(self.attached, self.kept).unwrap_or_default();
        wrap(&text, width, 3, &|c| font.advance(c, size::TEXT * s))
            .into_iter()
            .map(|line| line.text)
            .collect()
    }

    /// The card's rectangle, in physical virtual-screen pixels.
    pub fn rect(&self, fonts: &FontSet) -> Rect {
        let s = self.scale;
        let lines = self.lines(fonts).len().max(1) as f32;
        let mut height = size::TITLE_BASE + size::FIRST_LINE + size::LINE * (lines - 1.0);
        if self.faded {
            height += size::FADED_DROP;
        }
        height += size::BOTTOM;
        let w = (size::WIDTH * s).round() as i32;
        let h = (height * s).round() as i32;
        Rect::new(
            self.work_area.right() - (size::RIGHT * s).round() as i32 - w,
            self.work_area.y + (size::TOP * s).round() as i32,
            w,
            h,
        )
    }
}

/// Draws the card.
pub fn paint_status_card(
    canvas: &mut Canvas,
    origin: (i32, i32),
    card: &StatusCard,
    clay: &Clay,
    fonts: &FontSet,
) {
    let s = card.scale;
    let rect = card.rect(fonts);
    let x0 = (rect.x - origin.0) as f32;
    let y0 = (rect.y - origin.1) as f32;
    let (w, h) = (rect.width as f32, rect.height as f32);
    let r = size::RADIUS * s;

    canvas.fill_soft_rect(
        Bounds::new(x0, y0 + 6.0 * s, w, h),
        r,
        20.0 * s,
        Color::rgba(0, 0, 0, 60),
    );
    canvas.fill_rounded_rect(Bounds::new(x0, y0, w, h), r, clay.line);
    canvas.fill_rounded_rect(
        Bounds::new(x0, y0, w, h).inset(s.max(1.0)),
        r - 1.0,
        clay.panel,
    );

    let pad = size::PAD * s;
    let title_base = (y0 + size::TITLE_BASE * s).round();
    // The code icon: two chevrons, as on a square's badge.
    let (cx, cy) = (x0 + pad + 5.5 * s, title_base - 5.0 * s);
    let stroke = 1.5 * s;
    let (cw, ch) = (3.0 * s, 3.4 * s);
    let gap = 1.6 * s;
    canvas.fill_capsule((cx - gap, cy - ch), (cx - gap - cw, cy), stroke, clay.ink);
    canvas.fill_capsule((cx - gap - cw, cy), (cx - gap, cy + ch), stroke, clay.ink);
    canvas.fill_capsule((cx + gap, cy - ch), (cx + gap + cw, cy), stroke, clay.ink);
    canvas.fill_capsule((cx + gap + cw, cy), (cx + gap, cy + ch), stroke, clay.ink);

    let bold = fonts.face(Face::BodyBold);
    let title_x = x0 + pad + size::ICON_TO_TEXT * s;
    let title = format!("{} is in front", card.app);
    let room = x0 + w - pad - title_x;
    let title = if measure(&title, bold, size::TITLE * s) > room {
        // A long app name gives way, the rest of the heading stays.
        let mut name: String = card.app.clone();
        while !name.is_empty()
            && measure(
                &format!("{name}\u{2026} is in front"),
                bold,
                size::TITLE * s,
            ) > room
        {
            name.pop();
        }
        format!("{name}\u{2026} is in front")
    } else {
        title
    };
    draw_run(
        canvas,
        &title,
        title_x,
        title_base,
        bold,
        size::TITLE * s,
        clay.ink,
        0.0,
    );

    let body = fonts.face(Face::Body);
    let mut base = title_base + size::FIRST_LINE * s;
    let lines = card.lines(fonts);
    for (i, line) in lines.iter().enumerate() {
        if i > 0 {
            base += size::LINE * s;
        }
        draw_run(
            canvas,
            line,
            x0 + pad,
            base.round(),
            body,
            size::TEXT * s,
            clay.ink_muted,
            0.0,
        );
    }
    if card.faded {
        base += size::FADED_DROP * s;
        let dot = 4.6 * s;
        canvas.fill_rounded_rect(
            Bounds::new(x0 + pad, base - 4.5 * s - dot / 2.0, dot, dot),
            dot / 2.0,
            clay.ink_muted,
        );
        draw_run(
            canvas,
            "Faded while you type",
            x0 + pad + 12.8 * s,
            base.round(),
            body,
            size::TEXT * s,
            clay.ink_muted,
            0.0,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appearance::{ResolvedTheme, Typeface};

    fn card(faded: bool) -> StatusCard {
        StatusCard {
            app: "Code".into(),
            attached: 3,
            kept: 2,
            faded,
            work_area: Rect::new(0, 0, 1280, 752),
            scale: 1.0,
        }
    }

    #[test]
    fn the_card_sits_at_the_top_right_and_measures_as_drawn() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let rect = card(true).rect(&fonts);
        assert_eq!(rect.width, 220);
        assert_eq!(rect.x, 1280 - 20 - 220);
        assert_eq!(rect.y, 24);
        // The drawing's card, with two lines of text and the faded line, is
        // 159 ÷ 1.5625 = 102 tall.
        assert!((rect.height - 102).abs() <= 2, "height {}", rect.height);
        assert!(card(false).rect(&fonts).height < rect.height);
    }

    #[test]
    fn painting_draws_the_panel_and_text_in_both_themes() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let clay = Clay::for_theme(theme);
            let c = StatusCard {
                work_area: Rect::new(0, 0, 300, 160),
                ..card(true)
            };
            let mut canvas = Canvas::new(300, 160);
            paint_status_card(&mut canvas, (0, 0), &c, &clay, &fonts);
            let rect = c.rect(&fonts);
            let p = canvas.pixel_at((rect.x + rect.width - 6) as u32, (rect.y + 50) as u32);
            assert_eq!(
                ((p >> 16) as u8, (p >> 8) as u8, p as u8),
                (clay.panel.r, clay.panel.g, clay.panel.b),
                "{theme:?} panel"
            );
            crate::paint::snapshot::write_bmp(
                &canvas,
                (0xdc, 0xdc, 0xe6),
                &format!("status-{theme:?}"),
            );
        }
    }
}
