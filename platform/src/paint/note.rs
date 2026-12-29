//! The Unfocused overlay's vocabulary (ADR 0012 amending ADR 0001).
//!
//! A note on the desktop is a **56 px paper square** (× its monitor's scale):
//! the paper with its glue strip, the title's initials in the paper's own ink
//! and the display face, and up to three badges — an ink dot (kept on
//! desktop), a bell (a reminder is set) and a code badge (attached to an app,
//! directly or through an attachment tag). The whole note is read in the hover
//! peek (`paint::peek`); nothing on the desktop is edited.
//!
//! Sizes are the drawings' (`References/NativeSurfaces/`) divided by 1.5625,
//! at 100 %; [`SquareMetrics::at`] scales them with the square.

use std::sync::Arc;

use crate::geometry::Rect;
use crate::paint::canvas::{Bounds, Canvas, Color};
use crate::paint::card::{
    paint_card, paint_picture_card, CardLayout, CardPaint, PictureLayout, PicturePaint,
};
use crate::paint::clay::Clay;
use crate::paint::fonts::{Face, FontSet};
use crate::paint::palette::{paper_ink, paper_strip};
use crate::paint::peek::{paint_peek, PeekPlacement, PeekSource};
use crate::paint::status::{paint_status_card, StatusCard};
use crate::paint::text::{draw_run, measure, Font};

/// A square's side at 100 % scale, in physical pixels (the maintainer's brief).
pub const SQUARE_SIZE: i32 = 56;

/// What a square's furniture measures at one scale. The drawing's values
/// (÷ 1.5625) at 100 %.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SquareMetrics {
    pub radius: f32,
    pub strip: f32,
    pub initials_size: f32,
    pub dot: f32,
    /// The ink dot's centre, in from the right edge and down from the top.
    pub dot_in: (f32, f32),
    pub badge: f32,
    /// A badge's centre, in from the square's corner (both axes).
    pub badge_in: f32,
    pub ring: f32,
    pub shadow_drop: f32,
    pub shadow_soft: f32,
}

impl SquareMetrics {
    pub fn at(scale: f32) -> SquareMetrics {
        SquareMetrics {
            radius: 6.0 * scale,
            strip: 9.0 * scale,
            initials_size: 14.5 * scale,
            dot: 5.6 * scale,
            dot_in: (9.0 * scale, 17.0 * scale),
            badge: 19.0 * scale,
            badge_in: 4.0 * scale,
            ring: 2.0 * scale,
            shadow_drop: 4.0 * scale,
            shadow_soft: 12.0 * scale,
        }
    }
}

/// One note as the overlay draws it.
#[derive(Debug, Clone, PartialEq)]
pub struct NoteVisual {
    pub id: String,
    /// Physical virtual-screen pixels — the same space the cursor is polled
    /// in. Square, [`SQUARE_SIZE`] × the scale of the monitor it is on.
    pub rect: Rect,
    /// The paper.
    pub color: Color,
    pub opacity: f32,
    pub title: String,
    /// The ink dot: Show on desktop is on.
    pub kept_on_desktop: bool,
    /// The bell: the note has a reminder that has not been completed.
    pub reminder: bool,
    /// The code badge: attached to an app, directly or through a tag.
    pub attached: bool,
    /// Everything the hover peek shows. Shared, so a refresh does not copy
    /// note bodies around.
    pub peek: Arc<PeekSource>,
    /// The note's emoji, drawn in place of the two letters;
    /// `None` draws the letters. Rendered by the host ([`crate::emoji`]) at
    /// [`emoji_px`] for this square, so painting stays free of system calls.
    pub emoji: Option<EmojiImage>,
    /// Kept open on the desktop as its whole card rather than a square.
    ///  `None` is a square.
    pub card: Option<OpenCard>,
    /// The note's pictures, in order, for an open picture card;
    /// empty for a note without (or locked).
    pub pictures: Vec<Picture>,
    /// The first picture as this square's thumbnail, decoded by the shell
    /// for the paper below the strip; it wins over the emoji and the letters.
    pub thumb: Option<EmojiImage>,
}

/// One of a note's pictures: its file and its own size in pixels.
#[derive(Debug, Clone, PartialEq)]
pub struct Picture {
    pub path: std::path::PathBuf,
    pub width: u32,
    pub height: u32,
}

/// A note kept open on the desktop: the shell says so, the host lays
/// it out (it has the fonts) and sets the note's `rect` to its size.
#[derive(Debug, Clone, PartialEq)]
pub struct OpenCard {
    /// The scale of the monitor it is on.
    pub scale: f32,
    /// Its size at 100 % once the user has resized it; `None` fits its
    /// content.
    pub size: Option<(i32, i32)>,
    /// The layout, once the host has made it.
    pub layout: Option<Arc<CardLayout>>,
    /// A picture card's layout: a note with pictures shows only
    /// them when open. Made by the host, as `layout` is.
    pub pictures: Option<Arc<PictureLayout>>,
    /// One picture's shape (height ÷ width): a resize keeps it.
    pub aspect: Option<f32>,
    /// Stays at full strength while the user types, where the rest of the
    /// desktop fades (`Note::overlay_full`).
    pub full_strength: bool,
    /// How many pictures the note has; 0 for none, or a locked note.
    pub picture_count: usize,
    /// Which of them the card shows, from 0 (`Note::overlay_picture`).
    pub picture_index: usize,
}

/// An emoji drawn for a square, shared: two are equal when they are the same
/// image (the renderer keeps one per emoji and size).
#[derive(Clone)]
pub struct EmojiImage(pub Arc<Canvas>);

impl PartialEq for EmojiImage {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl std::fmt::Debug for EmojiImage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "EmojiImage({}x{})", self.0.width(), self.0.height())
    }
}

/// The box a `width` × `height` square draws its emoji in: most of the paper
/// below the strip, as the letters take its middle; a longer square's face
/// gets its width less a margin.
pub fn emoji_box(width: i32, height: i32) -> (u32, u32) {
    let scale = height as f32 / SQUARE_SIZE as f32;
    let below = height as f32 - 9.0 * scale;
    let tall = (below * 0.74).round().max(1.0) as u32;
    if width > height {
        let wide = (width as f32 - 8.0 * scale).round().max(1.0) as u32;
        (wide.max(tall), tall)
    } else {
        (tall, tall)
    }
}

/// Part of a colour emoji rather than text: the emoji blocks, joiners,
/// presentation selectors, keycaps and tags.
fn is_emoji_part(c: char) -> bool {
    matches!(
        c as u32,
        0x200D | 0x20E3 | 0xFE0E | 0xFE0F | 0x00A9 | 0x00AE | 0x2122 | 0x3030 | 0x303D
            | 0x2300..=0x23FF
            | 0x2600..=0x27BF
            | 0x2B00..=0x2BFF
            | 0x1F000..=0x1FAFF
            | 0xE0020..=0xE007F
    )
}

/// How many characters of `face` are text — a kaomoji's or a classic
/// `:-)`'s — rather than a colour emoji's. Zero for an emoji.
pub fn text_chars(face: &str) -> usize {
    face.chars()
        .filter(|&c| !is_emoji_part(c) && !c.is_whitespace())
        .count()
}

/// Whether `face` is drawn as text, bold in the paper's ink,
///  rather than as a colour emoji.
pub fn is_text_face(face: &str) -> bool {
    text_chars(face) > 0
}

/// How wide a square `side` px tall is for its face:
///  square for an emoji, the two letters or a short `:-)`; longer
/// for a kaomoji — about 1.7 squares up to seven characters, 2.5 beyond, so
/// the face stays readable instead of shrinking to a smudge.
pub fn square_width(face: Option<&str>, side: i32) -> i32 {
    let ratio = match face.map(text_chars).unwrap_or(0) {
        0..=3 => return side,
        4..=7 => 96.0 / SQUARE_SIZE as f32,
        _ => 140.0 / SQUARE_SIZE as f32,
    };
    (side as f32 * ratio).round() as i32
}

/// How much of the typing fade `note` takes: none when it is hovered (it
/// comes back at once, "or as soon as you hover one") or when it is an
/// open card kept at full strength; otherwise the scene's.
pub fn note_fade(note: &NoteVisual, hovered: bool, scene_fade: f32) -> f32 {
    let full = note.card.as_ref().is_some_and(|card| card.full_strength);
    if hovered || full {
        1.0
    } else {
        scene_fade
    }
}

impl NoteVisual {
    /// The scale this square is drawn at, from its height (a kaomoji's square
    /// is longer than it is tall); an open card's is its monitor's.
    pub fn scale(&self) -> f32 {
        match &self.card {
            Some(card) => card.scale.max(0.1),
            None => (self.rect.height as f32 / SQUARE_SIZE as f32).max(0.1),
        }
    }
}

/// The two letters on a square: the title's first two, its first upper
/// cased ("Groceries" → "Gr"), or the body's when there is no title.
pub fn initials(title: &str, body: &str) -> String {
    let source = [title, body]
        .into_iter()
        .map(str::trim)
        .find(|s| s.chars().any(char::is_alphanumeric))
        .unwrap_or("Untitled");
    let mut letters = source
        .chars()
        .skip_while(|c| !c.is_alphanumeric())
        .take_while(|c| c.is_alphanumeric());
    let mut out = String::new();
    if let Some(first) = letters.next() {
        out.extend(first.to_uppercase());
    }
    if let Some(second) = letters.next() {
        out.push(second);
    }
    out
}

/// Everything on the overlay this frame.
pub struct OverlayScene<'a> {
    pub notes: &'a [NoteVisual],
    pub hovered: Option<&'a str>,
    /// The square being dragged and where it was picked up from: the dashed
    /// outline is drawn there.
    pub dragging: Option<(&'a str, Rect)>,
    /// The peek, once the pointer has rested on a square long enough.
    pub peek: Option<PeekPlacement<'a>>,
    pub status: Option<&'a StatusCard>,
    /// The typing fade: 1.0, or 0.3 while the user types.
    pub fade: f32,
    pub clay: Clay,
    pub fonts: Option<&'a FontSet>,
}

/// The desktop's notes from bottom to top: squares in their list order, then
/// open cards in theirs, so an open card is never under a square (found on
/// Mint, 2026-11-26: a card resized over a later square was drawn, and
/// clicked, under it). The painter draws in this order and the overlay's hit
/// test reads it backwards, so what is on top is what a click reaches.
pub fn bottom_to_top(notes: &[NoteVisual]) -> impl DoubleEndedIterator<Item = &NoteVisual> {
    let square = |note: &&NoteVisual| note.card.is_none();
    notes
        .iter()
        .filter(square)
        .chain(notes.iter().filter(move |note| !square(note)))
}

/// Draws a frame of the overlay onto `canvas`, whose top-left pixel is
/// `origin` in physical virtual-screen coordinates.
pub fn paint_notes(canvas: &mut Canvas, origin: (i32, i32), scene: &OverlayScene) {
    canvas.clear();

    if let Some((id, from)) = scene.dragging {
        // A square's scale is its size; an open card's is its monitor's.
        let scale = scene
            .notes
            .iter()
            .find(|n| n.id == id)
            .map(NoteVisual::scale)
            .unwrap_or(from.height as f32 / SQUARE_SIZE as f32);
        paint_outline(canvas, origin, from, scale, &scene.clay);
    }

    // The hovered and the dragged square draw last, on top of any they
    // overlap; the rest keep their stacking order ([`bottom_to_top`]).
    let lifted = |note: &&NoteVisual| {
        scene.hovered == Some(note.id.as_str())
            || scene.dragging.map(|(id, _)| id) == Some(note.id.as_str())
    };
    let (top, rest): (Vec<&NoteVisual>, Vec<&NoteVisual>) =
        bottom_to_top(scene.notes).partition(lifted);
    for note in rest.into_iter().chain(top) {
        let hovered = scene.hovered == Some(note.id.as_str());
        let fade = note_fade(note, hovered, scene.fade);
        if let Some(layout) = note.card.as_ref().and_then(|card| card.pictures.as_deref()) {
            paint_picture_card(
                canvas,
                origin,
                &PicturePaint {
                    layout,
                    paper: note.color,
                    rect: note.rect,
                    hovered,
                    alpha: (note.opacity * fade).clamp(0.0, 1.0),
                    steps: note
                        .card
                        .as_ref()
                        .map(|card| (card.picture_index, card.picture_count))
                        .filter(|&(_, count)| count > 1),
                },
                &scene.clay,
            );
            continue;
        }
        if let (Some(layout), Some(fonts)) = (
            note.card.as_ref().and_then(|card| card.layout.as_deref()),
            scene.fonts,
        ) {
            paint_card(
                canvas,
                origin,
                &CardPaint {
                    layout,
                    paper: note.color,
                    rect: note.rect,
                    hovered,
                    alpha: (note.opacity * fade).clamp(0.0, 1.0),
                },
                &scene.clay,
                fonts,
            );
            continue;
        }
        paint_square(
            canvas,
            origin,
            note,
            hovered,
            fade,
            &scene.clay,
            scene.fonts,
        );
    }

    if let (Some(peek), Some(fonts)) = (&scene.peek, scene.fonts) {
        paint_peek(canvas, origin, peek, &scene.clay, fonts);
    }
    if let (Some(status), Some(fonts)) = (scene.status, scene.fonts) {
        paint_status_card(canvas, origin, status, &scene.clay, fonts);
    }
}

/// The dashed outline where a dragged square was picked up from.
fn paint_outline(canvas: &mut Canvas, origin: (i32, i32), from: Rect, scale: f32, clay: &Clay) {
    let scale = scale.max(0.1);
    let m = SquareMetrics::at(scale);
    let bounds = Bounds::new(
        (from.x - origin.0) as f32 + 0.5,
        (from.y - origin.1) as f32 + 0.5,
        from.width as f32 - 1.0,
        from.height as f32 - 1.0,
    );
    // As drawn: dashes about 4 on, 4 off. Round caps eat into each gap by
    // half the stroke, so the halo is kept thin enough to leave one.
    let (dash, gap) = (4.0 * scale, 4.0 * scale);
    canvas.stroke_dashed_rounded_rect(bounds, m.radius, 2.4 * scale, dash, gap, clay.outline_halo);
    canvas.stroke_dashed_rounded_rect(bounds, m.radius, 1.2 * scale, dash, gap, clay.outline);
}

fn paint_square(
    canvas: &mut Canvas,
    origin: (i32, i32),
    note: &NoteVisual,
    hovered: bool,
    fade: f32,
    clay: &Clay,
    fonts: Option<&FontSet>,
) {
    if note.rect.is_empty() {
        return;
    }
    let alpha = (note.opacity * fade).clamp(0.0, 1.0);
    if alpha == 0.0 {
        return;
    }
    let scale = note.scale();
    let m = SquareMetrics::at(scale);
    // A kaomoji's square is longer than it is tall; everything else
    // is square.
    let (width, size) = (note.rect.width as f32, note.rect.height as f32);

    // Room around the square in its own sheet for the ring and the badges
    // that sit over its corners.
    let margin = (m.badge / 2.0 + m.ring + 2.0).ceil();
    let mut sheet = Canvas::new(
        (width + margin * 2.0).ceil() as u32,
        (size + margin * 2.0).ceil() as u32,
    );
    let square = Bounds::new(margin, margin, width, size);

    if hovered {
        sheet.fill_rounded_rect(
            Bounds::new(
                square.x - m.ring,
                square.y - m.ring,
                width + m.ring * 2.0,
                size + m.ring * 2.0,
            ),
            m.radius + m.ring,
            clay.ring,
        );
    }

    // The strip is the whole square in the strip colour, then the paper over
    // all but its top: the paper's own top corners are squared off so the
    // join is a straight line, as on a card.
    sheet.fill_rounded_rect(square, m.radius, paper_strip(note.color));
    let below = Bounds::new(square.x, square.y + m.strip, width, size - m.strip);
    sheet.fill_rounded_rect(below, m.radius, note.color);
    sheet.fill_rounded_rect(
        Bounds::new(below.x, below.y, width, m.radius.min(below.height)),
        0.0,
        note.color,
    );

    let ink = paper_ink(note.color);
    if let Some(EmojiImage(thumb)) = &note.thumb {
        // The first picture fills the paper below the strip,
        // its foot rounded with the square.
        let mut picture =
            thumb.resampled(width.round() as u32, below.height.round().max(1.0) as u32);
        picture.round_corners(m.radius, false, true);
        sheet.composite(
            &picture,
            square.x.round() as i32,
            below.y.round() as i32,
            1.0,
        );
    } else if let Some(EmojiImage(image)) = &note.emoji {
        // The emoji, centred on the paper below the strip.
        let x = square.x + (width - image.width() as f32) / 2.0;
        let y = below.y + (below.height - image.height() as f32) / 2.0;
        sheet.composite(image, x.round() as i32, y.round() as i32, 1.0);
    } else if let Some(fonts) = fonts {
        let text = initials(&note.title, &note.peek.plain_body());
        let font = fonts.face(Face::Display);
        let text_width = measure(&text, font, m.initials_size);
        // The letters sit centred on the paper below the strip, by their
        // cap height rather than the line box, as the drawing has them.
        let cap = cap_height(font, m.initials_size);
        let centre_y = below.y + below.height / 2.0;
        draw_run(
            &mut sheet,
            &text,
            square.x + (width - text_width) / 2.0,
            (centre_y + cap / 2.0).round(),
            font,
            m.initials_size,
            ink,
            0.0,
        );
    }

    if note.kept_on_desktop {
        let (cx, cy) = (square.x + width - m.dot_in.0, square.y + m.dot_in.1);
        sheet.fill_rounded_rect(
            Bounds::new(cx - m.dot / 2.0, cy - m.dot / 2.0, m.dot, m.dot),
            m.dot / 2.0,
            ink,
        );
    }
    if note.attached {
        let centre = (square.x + width - m.badge_in, square.y + m.badge_in);
        paint_badge(&mut sheet, centre, &m, clay, Badge::Code, scale);
    }
    if note.reminder {
        let centre = (square.x + width - m.badge_in, square.y + size - m.badge_in);
        paint_badge(&mut sheet, centre, &m, clay, Badge::Bell, scale);
    }

    // The shadow goes straight onto the overlay (it is soft, so it needs no
    // sheet of its own), then the square over it.
    let x = (note.rect.x - origin.0) as f32;
    let y = (note.rect.y - origin.1) as f32;
    canvas.fill_soft_rect(
        Bounds::new(x, y + m.shadow_drop, width, size),
        m.radius,
        m.shadow_soft,
        Color::rgba(0, 0, 0, 56).with_opacity(alpha),
    );
    canvas.composite(
        &sheet,
        (x - margin).round() as i32,
        (y - margin).round() as i32,
        alpha,
    );
}

/// A face's cap height at `size`, from its own 'H'.
pub fn cap_height(font: &Font, size: f32) -> f32 {
    let glyph = font.rasterise('H', size);
    let rows = if glyph.width == 0 {
        0
    } else {
        glyph.mask.len() / glyph.width as usize
    };
    if rows == 0 {
        size * 0.7
    } else {
        rows as f32
    }
}

#[derive(Clone, Copy)]
enum Badge {
    Bell,
    Code,
}

/// A round badge over a square's corner: the panel colour with a line icon.
fn paint_badge(
    canvas: &mut Canvas,
    (cx, cy): (f32, f32),
    m: &SquareMetrics,
    clay: &Clay,
    badge: Badge,
    scale: f32,
) {
    let r = m.badge / 2.0;
    canvas.fill_rounded_rect(Bounds::new(cx - r, cy - r, m.badge, m.badge), r, clay.panel);
    let stroke = 1.3 * scale;
    let ink = clay.icon;
    match badge {
        Badge::Code => {
            let (w, h) = (2.6 * scale, 3.0 * scale);
            let gap = 1.5 * scale;
            canvas.fill_capsule((cx - gap, cy - h), (cx - gap - w, cy), stroke, ink);
            canvas.fill_capsule((cx - gap - w, cy), (cx - gap, cy + h), stroke, ink);
            canvas.fill_capsule((cx + gap, cy - h), (cx + gap + w, cy), stroke, ink);
            canvas.fill_capsule((cx + gap + w, cy), (cx + gap, cy + h), stroke, ink);
        }
        Badge::Bell => paint_bell(canvas, (cx, cy), 1.0 * scale, stroke, ink),
    }
}

/// A line bell, about 9 × 10 at `unit` 1: a dome on two straight sides, a
/// flared rim, and the clapper under it.
pub fn paint_bell(canvas: &mut Canvas, (cx, cy): (f32, f32), unit: f32, stroke: f32, ink: Color) {
    let r = 3.0 * unit;
    let top = cy - 1.2 * unit;
    let rim = cy + 2.6 * unit;
    // The dome: a half circle in short strokes.
    let steps = 8;
    let mut last = (cx - r, top);
    for i in 1..=steps {
        let angle = std::f32::consts::PI * (1.0 + i as f32 / steps as f32);
        let next = (cx + r * angle.cos(), top + r * angle.sin());
        canvas.fill_capsule(last, next, stroke, ink);
        last = next;
    }
    canvas.fill_capsule((cx - r, top), (cx - r - 0.2 * unit, rim), stroke, ink);
    canvas.fill_capsule((cx + r, top), (cx + r + 0.2 * unit, rim), stroke, ink);
    canvas.fill_capsule(
        (cx - r - 1.3 * unit, rim),
        (cx + r + 1.3 * unit, rim),
        stroke,
        ink,
    );
    canvas.fill_capsule(
        (cx - 0.9 * unit, rim + 1.6 * unit),
        (cx + 0.9 * unit, rim + 1.6 * unit),
        stroke,
        ink,
    );
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::appearance::{ResolvedTheme, Typeface};

    pub(crate) fn note(rect: Rect, color: Color) -> NoteVisual {
        NoteVisual {
            id: "n1".into(),
            rect,
            color,
            opacity: 1.0,
            title: "Groceries".into(),
            kept_on_desktop: false,
            reminder: false,
            attached: false,
            peek: Arc::new(PeekSource::default()),
            emoji: None,
            card: None,
            pictures: Vec::new(),
            thumb: None,
        }
    }

    fn saffron() -> Color {
        Color::parse_hex("#E8C86A").unwrap()
    }

    fn scene<'a>(notes: &'a [NoteVisual], fonts: Option<&'a FontSet>) -> OverlayScene<'a> {
        OverlayScene {
            notes,
            hovered: None,
            dragging: None,
            peek: None,
            status: None,
            fade: 1.0,
            clay: Clay::for_theme(ResolvedTheme::Dark),
            fonts,
        }
    }

    fn rgb(pixel: u32) -> (u8, u8, u8) {
        ((pixel >> 16) as u8, (pixel >> 8) as u8, pixel as u8)
    }

    #[test]
    fn initials_are_the_titles_first_two_letters() {
        assert_eq!(initials("Groceries", ""), "Gr");
        assert_eq!(initials("flat viewing", ""), "Fl");
        assert_eq!(initials("  #42 tasks", ""), "42");
        assert_eq!(initials("x", ""), "X");
        assert_eq!(initials("", "buy milk"), "Bu");
        assert_eq!(initials("", ""), "Un");
    }

    #[test]
    fn a_square_is_drawn_at_its_position_minus_the_canvas_origin() {
        // A monitor at negative coordinates, the M0 spike's arrangement.
        let mut canvas = Canvas::new(200, 200);
        let notes = [note(Rect::new(-2500, -500, 56, 56), saffron())];
        paint_notes(&mut canvas, (-2560, -521), &scene(&notes, None));
        // The square's origin lands at (60, 21); its middle is paper.
        assert_eq!(rgb(canvas.pixel_at(88, 60)), (0xE8, 0xC8, 0x6A));
        assert_eq!(canvas.pixel_at(190, 190) >> 24, 0, "well clear of it");
    }

    #[test]
    fn the_strip_is_paper_strip_and_the_rest_is_paper() {
        let mut canvas = Canvas::new(100, 100);
        let notes = [note(Rect::new(20, 20, 56, 56), saffron())];
        paint_notes(&mut canvas, (0, 0), &scene(&notes, None));
        assert_eq!(rgb(canvas.pixel_at(48, 24)), (0xCE, 0xAE, 0x50), "strip");
        assert_eq!(rgb(canvas.pixel_at(48, 60)), (0xE8, 0xC8, 0x6A), "paper");
    }

    #[test]
    fn painting_clears_the_previous_frame_so_a_moved_square_leaves_no_ghost() {
        let mut canvas = Canvas::new(300, 200);
        let first = [note(Rect::new(10, 10, 56, 56), saffron())];
        paint_notes(&mut canvas, (0, 0), &scene(&first, None));
        assert!(canvas.pixel_at(38, 50) >> 24 > 0);

        let moved = [note(Rect::new(200, 120, 56, 56), saffron())];
        paint_notes(&mut canvas, (0, 0), &scene(&moved, None));
        assert_eq!(canvas.pixel_at(38, 50) >> 24, 0, "old position cleared");
        assert!(canvas.pixel_at(228, 150) >> 24 > 0, "new position drawn");
    }

    #[test]
    fn opacity_and_the_typing_fade_fade_the_whole_square_as_one_sheet() {
        let rect = Rect::new(20, 20, 56, 56);
        let mut solid = Canvas::new(100, 100);
        paint_notes(&mut solid, (0, 0), &scene(&[note(rect, saffron())], None));

        let notes = [note(rect, saffron())];
        let mut faded = Canvas::new(100, 100);
        let mut typing = scene(&notes, None);
        typing.fade = 0.3;
        paint_notes(&mut faded, (0, 0), &typing);

        let paper = faded.pixel_at(48, 60) >> 24;
        let strip = faded.pixel_at(48, 24) >> 24;
        assert_eq!(solid.pixel_at(48, 60) >> 24, 255);
        // 30% of the square, over a little of its own (faded) shadow.
        assert!((72..=95).contains(&paper), "about 30%, got {paper}");
        assert!(
            // Layered, the paper would add ~50 over the strip; the shadow under
            // them differs by a few.
            paper.abs_diff(strip) <= 8,
            "the strip does not show through the paper: {paper} vs {strip}"
        );
    }

    #[test]
    fn a_hovered_square_ignores_the_typing_fade_and_gains_its_ring() {
        let rect = Rect::new(20, 20, 56, 56);
        let notes = [note(rect, saffron())];
        let mut canvas = Canvas::new(100, 100);
        let mut typing = scene(&notes, None);
        typing.fade = 0.3;
        typing.hovered = Some("n1");
        paint_notes(&mut canvas, (0, 0), &typing);
        assert_eq!(canvas.pixel_at(48, 60) >> 24, 255, "back at once");
        // The ring sits just outside the paper's left edge.
        assert_eq!(rgb(canvas.pixel_at(19, 48)), (0xff, 0xfd, 0xf8));
    }

    #[test]
    fn an_open_card_at_full_strength_ignores_the_typing_fade_and_a_square_does_not() {
        let square = note(Rect::new(20, 20, 56, 56), saffron());
        let mut card = square.clone();
        card.card = Some(OpenCard {
            scale: 1.0,
            size: None,
            layout: None,
            pictures: None,
            aspect: None,
            full_strength: false,
            picture_count: 0,
            picture_index: 0,
        });
        // Off, the card fades with the rest; on, it stays whole.
        assert_eq!(note_fade(&card, false, 0.3), 0.3);
        card.card.as_mut().unwrap().full_strength = true;
        assert_eq!(note_fade(&card, false, 0.3), 1.0);
        // A square never carries the flag; a hovered one comes back anyway.
        assert_eq!(note_fade(&square, false, 0.3), 0.3);
        assert_eq!(note_fade(&square, true, 0.3), 1.0);
        assert_eq!(note_fade(&square, false, 1.0), 1.0);
    }

    #[test]
    fn a_fully_transparent_note_draws_nothing_at_all() {
        let mut canvas = Canvas::new(100, 100);
        let mut ghost = note(Rect::new(20, 20, 56, 56), saffron());
        ghost.opacity = 0.0;
        paint_notes(&mut canvas, (0, 0), &scene(&[ghost], None));
        assert!(canvas.pixels().iter().all(|&p| p >> 24 == 0));
    }

    #[test]
    fn each_badge_appears_only_when_its_flag_is_set() {
        let rect = Rect::new(20, 20, 56, 56);
        let at = |canvas: &Canvas, x: u32, y: u32| rgb(canvas.pixel_at(x, y));
        let paint = |n: NoteVisual| {
            let mut canvas = Canvas::new(110, 110);
            paint_notes(&mut canvas, (0, 0), &scene(&[n], None));
            canvas
        };
        let plain = paint(note(rect, saffron()));
        let mut all = note(rect, saffron());
        all.kept_on_desktop = true;
        all.reminder = true;
        all.attached = true;
        let badged = paint(all);

        let m = SquareMetrics::at(1.0);
        // Dot: in from the top-right; it is the paper's ink.
        let (dx, dy) = (76 - m.dot_in.0 as u32, 20 + m.dot_in.1 as u32);
        assert_eq!(at(&badged, dx, dy), (0x2B, 0x21, 0x09));
        assert_ne!(at(&plain, dx, dy), at(&badged, dx, dy));
        // Badges: the panel colour at each corner's badge, off the icon.
        let panel = (0x28, 0x22, 0x27);
        let edge = (m.badge / 2.0 - 1.5) as u32;
        assert_eq!(at(&badged, 76 - 4 + edge, 20 + 4), panel, "code badge");
        assert_eq!(at(&badged, 76 - 4 + edge, 76 - 4), panel, "bell badge");
        assert_ne!(at(&plain, 76 - 4 + edge, 20 + 4), panel);
    }

    #[test]
    fn the_dashed_outline_marks_where_a_dragged_square_was() {
        let notes = [note(Rect::new(150, 20, 56, 56), saffron())];
        let mut canvas = Canvas::new(240, 100);
        let mut dragging = scene(&notes, None);
        dragging.dragging = Some(("n1", Rect::new(20, 20, 56, 56)));
        paint_notes(&mut canvas, (0, 0), &dragging);
        let top_edge: Vec<u32> = (30..66).map(|x| canvas.pixel_at(x, 20) >> 24).collect();
        assert!(top_edge.iter().any(|&a| a > 100), "dashes");
        assert!(top_edge.iter().any(|&a| a < 40), "gaps");
        assert_eq!(canvas.pixel_at(48, 48) >> 24, 0, "not filled");
    }

    #[test]
    fn the_initials_are_drawn_in_the_papers_ink_and_the_display_face() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let rect = Rect::new(20, 20, 56, 56);
        let mut with = Canvas::new(100, 100);
        let notes = [note(rect, saffron())];
        paint_notes(&mut with, (0, 0), &scene(&notes, Some(&fonts)));
        // Near the paper's ink (#2B2109) rather than exactly it: Comfortaa's
        // strokes are thin, so few pixels are fully covered.
        let near_ink = |(r, g, b): (u8, u8, u8)| r < 0x70 && g < 0x60 && b < 0x40;
        let inked = (29..67)
            .flat_map(|y| (24..72).map(move |x| (x, y)))
            .filter(|&(x, y)| near_ink(rgb(with.pixel_at(x, y))))
            .count();
        assert!(inked > 25, "ink pixels in the letters: {inked}");
    }

    #[test]
    fn an_emoji_is_drawn_in_place_of_the_letters() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let rect = Rect::new(20, 20, 56, 56);
        // A stand-in for a rendered emoji: a solid blue block, its size the
        // square's emoji size.
        let (side, tall) = emoji_box(rect.width, rect.height);
        assert_eq!((side, tall), (35, 35));
        let blue = 0xFF20_40E0u32;
        let image = Canvas::from_pixels(side, side, vec![blue; (side * side) as usize]);
        let mut with_emoji = note(rect, saffron());
        with_emoji.emoji = Some(EmojiImage(Arc::new(image)));
        let mut canvas = Canvas::new(100, 100);
        paint_notes(&mut canvas, (0, 0), &scene(&[with_emoji], Some(&fonts)));

        // Centred on the paper below the strip (9 px): its middle is blue.
        let centre = canvas.pixel_at(20 + 28, 20 + 9 + 23);
        assert_eq!(rgb(centre), (0x20, 0x40, 0xE0));
        // And no letter ink anywhere on the paper.
        let near_ink = |(r, g, b): (u8, u8, u8)| r < 0x70 && g < 0x60 && b < 0x40;
        let inked = (29..67)
            .flat_map(|y| (24..72).map(move |x| (x, y)))
            .filter(|&(x, y)| near_ink(rgb(canvas.pixel_at(x, y))))
            .count();
        assert_eq!(inked, 0, "the letters are not drawn under the emoji");
    }

    #[test]
    fn a_picture_fills_the_square_below_its_strip_over_the_emoji() {
        let rect = Rect::new(20, 20, 56, 56);
        let mut square = note(rect, saffron());
        square.thumb = Some(EmojiImage(Arc::new(Canvas::from_pixels(
            56,
            47,
            vec![0xFF20_A040; 56 * 47],
        ))));
        square.emoji = Some(EmojiImage(Arc::new(Canvas::from_pixels(
            35,
            35,
            vec![0xFF20_40E0; 35 * 35],
        ))));
        let mut canvas = Canvas::new(100, 100);
        paint_notes(&mut canvas, (0, 0), &scene(&[square], None));
        assert_eq!(
            rgb(canvas.pixel_at(48, 52)),
            (0x20, 0xA0, 0x40),
            "the picture, not the emoji"
        );
        assert_ne!(
            rgb(canvas.pixel_at(48, 23)),
            (0x20, 0xA0, 0x40),
            "the strip stays"
        );
    }

    #[test]
    fn a_kaomoji_gets_a_longer_square_and_nothing_else_does() {
        // An emoji, the letters and a short classic stay square.
        assert_eq!(square_width(None, 56), 56);
        assert_eq!(square_width(Some("🛒"), 56), 56);
        assert_eq!(square_width(Some("👨‍👩‍👧"), 56), 56);
        assert_eq!(square_width(Some(":-D"), 56), 56);
        assert_eq!(square_width(Some("<3"), 84), 84);
        // A kaomoji is longer, by how much text it has, at the monitor's scale.
        assert_eq!(square_width(Some("(^o^)"), 56), 96);
        assert_eq!(square_width(Some("(｀・ω・´)"), 56), 96);
        assert_eq!(square_width(Some("(╯°□°)╯︵ ┻━┻"), 56), 140);
        assert_eq!(square_width(Some("(^o^)"), 84), 144);
        // Text faces are the bold ones; an emoji keeps its own drawing.
        assert!(is_text_face(":-)"));
        assert!(is_text_face("¯\\_(ツ)_/¯"));
        assert!(!is_text_face("🛒"));
        assert!(!is_text_face("❤️"));
        // Its face's box: the square's width less a margin, the usual height.
        assert_eq!(emoji_box(96, 56), (88, 35));
    }

    #[test]
    fn a_longer_square_draws_its_paper_and_badges_across_its_width() {
        let rect = Rect::new(20, 20, 140, 56);
        let mut long = note(rect, saffron());
        long.reminder = true;
        let mut canvas = Canvas::new(200, 100);
        paint_notes(&mut canvas, (0, 0), &scene(&[long], None));
        // Paper well past a square's width…
        assert_eq!(rgb(canvas.pixel_at(20 + 120, 20 + 30)), (0xE8, 0xC8, 0x6A));
        // …and the bell on its far corner, not at 56 px.
        assert_ne!(
            rgb(canvas.pixel_at(20 + 140 - 4, 20 + 56 - 4)),
            (0xE8, 0xC8, 0x6A)
        );
        assert_eq!(
            rgb(canvas.pixel_at(20 + 56 - 4, 20 + 56 - 4)),
            (0xE8, 0xC8, 0x6A)
        );
    }

    #[test]
    #[ignore = "writes images for a person to compare with the drawings"]
    fn snapshot_squares() {
        let Ok(fonts) = FontSet::load(Typeface::Comfortaa, None) else {
            return;
        };
        let papers = [
            "#E8C86A", "#DFA08C", "#B5BE8C", "#C9A0B8", "#9FB5C4", "#6D5B57",
        ];
        let titles = [
            "Groceries",
            "Packing",
            "Watering",
            "Concert",
            "Flat viewing",
            "Ideas",
        ];
        let mut notes = Vec::new();
        for (i, (paper, title)) in papers.iter().zip(titles).enumerate() {
            let mut n = note(
                Rect::new(20 + i as i32 * 90, 30, 56, 56),
                Color::parse_hex(paper).unwrap(),
            );
            n.id = format!("n{i}");
            n.title = title.into();
            n.kept_on_desktop = i % 2 == 0;
            n.reminder = i == 1 || i == 3;
            n.attached = i >= 3;
            notes.push(n);
        }
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let mut canvas = Canvas::new(560, 120);
            let mut s = scene(&notes, Some(&fonts));
            s.clay = Clay::for_theme(theme);
            s.hovered = Some("n0");
            paint_notes(&mut canvas, (0, 0), &s);
            crate::paint::snapshot::write_bmp(
                &canvas,
                (0xdc, 0xdc, 0xe6),
                &format!("squares-{theme:?}"),
            );
        }
    }

    #[test]
    fn metrics_scale_with_the_monitor() {
        let one = SquareMetrics::at(1.0);
        let big = SquareMetrics::at(1.5);
        assert_eq!(big.radius, one.radius * 1.5);
        assert_eq!(big.badge, one.badge * 1.5);
        let mut square = note(Rect::new(0, 0, 84, 84), saffron());
        assert_eq!(square.scale(), 1.5);
        square.rect = Rect::new(0, 0, 56, 56);
        assert_eq!(square.scale(), 1.0);
    }
}
