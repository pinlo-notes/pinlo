//! An open card on the Unfocused desktop: a note
//! kept open as its whole card, for quick reference, among the squares.
//!
//! It is drawn as the Focused board draws a card (`ui/src/components/focus/
//! BoardCard.tsx`): the paper with its band in the strip colour, the title in
//! the display face, the note's content, and the footer's chips. The content
//! is the hover peek's, formatted (`paint::peek::layout_content`). The card
//! fits its content until the user resizes it from its bottom-right corner;
//! then it keeps that size, and content past it fades out.
//!
//! Layout and painting are separate, as the peek's are: the host lays the
//! card out (it has the fonts) and the overlay hit-tests the size it gets.

use std::sync::Arc;

use crate::geometry::Rect;
use crate::paint::canvas::{Bounds, Canvas, Color};
use crate::paint::clay::Clay;
use crate::paint::fonts::{Face, FontSet};
use crate::paint::note::cap_height;
use crate::paint::palette::{paper_ink_at, paper_strip, InkStep};
use crate::paint::peek::{
    fit, fit_band, layout_content, monitor_icon, paint_lines, BandIcon, BandMetrics, BandPart,
    LineBox, PeekContent, PeekSource,
};
use crate::paint::text::{draw_run, measure};

/// The board card's measurements at 100 % (BoardCard.tsx).
mod size {
    pub const DEFAULT_WIDTH: f32 = 240.0;
    /// The board's resize floor and ceiling.
    pub const MIN: (f32, f32) = (160.0, 110.0);
    pub const MAX: (f32, f32) = (520.0, 440.0);
    pub const RADIUS: f32 = 10.0;
    pub const BAND: f32 = 29.0;
    pub const BAND_TEXT: f32 = 12.0;
    pub const BAND_PAD: f32 = 9.0;
    pub const PAD_X: f32 = 13.0;
    pub const TITLE: f32 = 17.0;
    pub const TITLE_TOP: f32 = 7.0;
    pub const TITLE_ROW: f32 = 22.0;
    pub const BODY_GAP: f32 = 3.0;
    pub const BODY: f32 = 13.5;
    pub const ROW: f32 = 19.0;
    pub const FOOTER_TOP: f32 = 4.0;
    pub const FOOTER_BOTTOM: f32 = 9.0;
    pub const FOOTER_X: f32 = 10.0;
    pub const CHIP: f32 = 19.0;
    pub const CHIP_TEXT: f32 = 12.0;
    pub const CHIP_PAD: f32 = 7.0;
    pub const CHIP_GAP: f32 = 5.0;
    pub const CHIP_RADIUS: f32 = 6.0;
    /// The corner that resizes the card, from its bottom-right.
    pub const GRIP: f32 = 16.0;
    pub const FADE: f32 = 28.0;
    pub const RING: f32 = 2.0;
}

/// An open card's smallest and largest size at `scale`, in pixels.
pub fn limits(scale: f32) -> ((f32, f32), (f32, f32)) {
    (
        (size::MIN.0 * scale, size::MIN.1 * scale),
        (size::MAX.0 * scale, size::MAX.1 * scale),
    )
}

/// A picture card's ‹ and ›: round buttons at its sides, halfway
/// down, 8 px in from the edge, 28 px across (at 100 %).
const ARROW: f32 = 28.0;
const ARROW_INSET: f32 = 8.0;

/// The centres of a picture card's ‹ and ›, in the card's own pixels.
fn arrow_centres(rect: Rect, scale: f32) -> ((f32, f32), (f32, f32), f32) {
    let r = ARROW * scale / 2.0;
    let inset = ARROW_INSET * scale;
    let cy = rect.y as f32 + rect.height as f32 / 2.0;
    (
        (rect.x as f32 + inset + r, cy),
        (rect.right() as f32 - inset - r, cy),
        r,
    )
}

/// Which of a picture card's arrows (`x`, `y`) is on: `-1` for ‹ (the
/// previous picture), `1` for › (the next), `None` elsewhere, or when the
/// note has fewer than two pictures.
pub fn picture_arrow_at(rect: Rect, scale: f32, count: usize, x: i32, y: i32) -> Option<i32> {
    if count < 2 {
        return None;
    }
    let (left, right, r) = arrow_centres(rect, scale);
    let near = |(cx, cy): (f32, f32)| {
        let (dx, dy) = (x as f32 - cx, y as f32 - cy);
        dx * dx + dy * dy <= r * r
    };
    if near(left) {
        Some(-1)
    } else if near(right) {
        Some(1)
    } else {
        None
    }
}

/// Whether (`x`, `y`) is on the corner of an open card at `rect` that
/// resizes it.
pub fn on_grip(rect: Rect, scale: f32, x: i32, y: i32) -> bool {
    let grip = (size::GRIP * scale).round() as i32;
    rect.contains(x, y) && x >= rect.right() - grip && y >= rect.bottom() - grip
}

/// An open card, measured: what goes where, at one scale.
#[derive(Debug, Clone, PartialEq)]
pub struct CardLayout {
    scale: f32,
    pub width: f32,
    pub height: f32,
    title: String,
    band: Vec<BandPart>,
    lines: Vec<LineBox>,
    content_height: f32,
    shown_height: f32,
    chips: Vec<String>,
}

impl CardLayout {
    /// Content runs past the card's foot (it was made smaller than it).
    pub fn overflows(&self) -> bool {
        self.content_height > self.shown_height + 0.5
    }

    fn content_top(&self) -> f32 {
        let s = self.scale;
        (size::BAND + size::TITLE_TOP + size::TITLE_ROW + size::BODY_GAP) * s
    }

    fn footer_height(&self) -> f32 {
        let chips = if self.chips.is_empty() {
            0.0
        } else {
            size::CHIP
        };
        (size::FOOTER_TOP + chips + size::FOOTER_BOTTOM) * self.scale
    }
}

/// Lays an open card out for `source` at `scale`: `size` (px at 100 %) when
/// the user has resized it, otherwise the board's width and as tall as its
/// content, inside the board's limits.
/// The card's band: 12 px text, a dot with 6 px either side, the icon's 16.
fn band_metrics(fonts: &FontSet, s: f32) -> BandMetrics<'_> {
    BandMetrics {
        font: fonts.face(Face::Body),
        size: size::BAND_TEXT * s,
        separator: (6.0 * 2.0 + 3.0) * s,
        icon: 16.0 * s,
    }
}

pub fn layout_card(
    source: &PeekSource,
    fonts: &FontSet,
    scale: f32,
    size: Option<(i32, i32)>,
) -> CardLayout {
    let s = scale;
    let ((min_w, min_h), (max_w, max_h)) = limits(s);
    let width = size
        .map(|(w, _)| w as f32 * s)
        .unwrap_or(size::DEFAULT_WIDTH * s)
        .clamp(min_w, max_w)
        .round();
    let inner = width - size::PAD_X * s * 2.0;
    let (lines, content_height) = layout_content(
        &source.content,
        fonts,
        s,
        inner,
        size::BODY * s,
        size::ROW * s,
    );
    let locked = matches!(source.content, PeekContent::Locked);
    // The footer's chips: the peek's summary line, "2 of 4 left · #home",
    // one chip a part, and one a tag where a part lists several
    // ("#errands #reading").
    let chips = if locked {
        Vec::new()
    } else {
        source
            .summary
            .split(" · ")
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .flat_map(|part| {
                if part.starts_with('#') {
                    part.split_whitespace().map(str::to_string).collect()
                } else {
                    vec![part.to_string()]
                }
            })
            .collect()
    };
    let band = fit_band(
        &source.band,
        width - size::BAND_PAD * s * 2.0,
        &band_metrics(fonts, s),
    );
    let mut layout = CardLayout {
        scale,
        width,
        height: 0.0,
        title: source.title.clone(),
        band,
        lines,
        content_height,
        shown_height: 0.0,
        chips,
    };
    let natural = layout.content_top() + content_height + layout.footer_height();
    let height = size
        .map(|(_, h)| h as f32 * s)
        .unwrap_or(natural)
        .clamp(min_h, max_h)
        .round();
    layout.height = height;
    layout.shown_height = (height - layout.content_top() - layout.footer_height())
        .max(0.0)
        .min(content_height);
    layout
}

/// What [`paint_card`] draws an open card with.
pub struct CardPaint<'a> {
    pub layout: &'a CardLayout,
    pub paper: Color,
    /// Where it is, in physical virtual-screen pixels.
    pub rect: Rect,
    pub hovered: bool,
    /// The note's opacity, times the typing fade.
    pub alpha: f32,
}

/// Draws a laid-out open card onto `canvas`, whose top-left pixel is
/// `origin` in physical virtual-screen coordinates.
pub fn paint_card(
    canvas: &mut Canvas,
    origin: (i32, i32),
    card: &CardPaint,
    clay: &Clay,
    fonts: &FontSet,
) {
    let layout = card.layout;
    let s = layout.scale;
    let paper = card.paper;
    let (w, h) = (card.rect.width as f32, card.rect.height as f32);
    if w <= 0.0 || h <= 0.0 || card.alpha <= 0.0 {
        return;
    }
    let r = size::RADIUS * s;
    let ring = size::RING * s;
    let margin = (ring + 2.0).ceil();
    let mut sheet = Canvas::new(
        (w + margin * 2.0).ceil() as u32,
        (h + margin * 2.0).ceil() as u32,
    );
    let (x0, y0) = (margin, margin);

    if card.hovered {
        sheet.fill_rounded_rect(
            Bounds::new(x0 - ring, y0 - ring, w + ring * 2.0, h + ring * 2.0),
            r + ring,
            clay.ring,
        );
    }
    // The band is the whole card in the strip colour, then the paper over
    // all but its top, squared off where they meet, as on the board.
    let band_h = size::BAND * s;
    sheet.fill_rounded_rect(Bounds::new(x0, y0, w, h), r, paper_strip(paper));
    sheet.fill_rounded_rect(Bounds::new(x0, y0 + band_h, w, h - band_h), r, paper);
    sheet.fill_rounded_rect(
        Bounds::new(x0, y0 + band_h, w, r.min(h - band_h)),
        0.0,
        paper,
    );

    // The band: where the note lives, Pinned, its reminder — the peek's band,
    // smaller, in the preview ink.
    let preview = paper_ink_at(paper, InkStep::Preview);
    let band_font = fonts.face(Face::Body);
    let band_size = size::BAND_TEXT * s;
    let band_base = (y0 + band_h / 2.0 + cap_height(band_font, band_size) / 2.0).round();
    let band_right = x0 + w - size::BAND_PAD * s;
    let mut x = x0 + size::BAND_PAD * s;
    for (i, part) in layout.band.iter().enumerate() {
        if i > 0 {
            x += 6.0 * s;
            let dot = 3.0 * s;
            sheet.fill_rounded_rect(
                Bounds::new(x, y0 + band_h / 2.0 - dot / 2.0, dot, dot),
                dot / 2.0,
                preview,
            );
            x += dot + 6.0 * s;
        }
        if part.icon == Some(BandIcon::Desktop) {
            monitor_icon(&mut sheet, (x, y0 + band_h / 2.0), s * 0.9, preview);
            x += 16.0 * s;
        }
        if x >= band_right {
            break;
        }
        let text = fit(&part.text, band_right - x, band_font, band_size);
        x = draw_run(
            &mut sheet, &text, x, band_base, band_font, band_size, preview, 0.0,
        );
    }

    // The title.
    let pad = size::PAD_X * s;
    let title_font = fonts.face(Face::Display);
    let title_size = size::TITLE * s;
    let title_row_top = y0 + band_h + size::TITLE_TOP * s;
    let title_base =
        (title_row_top + size::TITLE_ROW * s / 2.0 + cap_height(title_font, title_size) / 2.0)
            .round();
    let title = fit(&layout.title, w - pad * 2.0, title_font, title_size);
    draw_run(
        &mut sheet,
        &title,
        x0 + pad,
        title_base,
        title_font,
        title_size,
        paper_ink_at(paper, InkStep::Title),
        0.0,
    );

    // The content, as much as the card shows.
    let top = y0 + layout.content_top();
    let shown = layout.shown_height;
    paint_lines(
        &mut sheet,
        &layout.lines,
        (x0 + pad, top),
        shown,
        w - pad * 2.0,
        paper,
        fonts,
        s,
        size::BODY * s,
    );
    if layout.overflows() {
        // More below: the paper fades over the last lines.
        let fade = (size::FADE * s).min(shown);
        let bottom = top + shown;
        let steps = fade.ceil() as i32;
        for i in 0..steps {
            let t = (i as f32 + 1.0) / steps as f32;
            sheet.fill_rounded_rect(
                Bounds::new(x0, bottom - fade + i as f32, w, 1.0),
                0.0,
                paper.with_opacity(t * t),
            );
        }
        // Anything a line drew below the shown part is covered, down to the
        // card's foot: a line straddling it reached into the footer, under
        // the chips drawn next. Rounded as the card is, so its
        // bottom corners stay round; the cover's own top corners sit in the
        // side margins, where no text is.
        sheet.fill_rounded_rect(
            Bounds::new(x0, bottom, w, (y0 + h - bottom).max(0.0)),
            r,
            paper,
        );
    }

    // The footer's chips, as many as fit.
    if !layout.chips.is_empty() {
        let chip_h = size::CHIP * s;
        let chip_y = y0 + h - (size::FOOTER_BOTTOM * s) - chip_h;
        let chip_font = fonts.face(Face::Body);
        let chip_size = size::CHIP_TEXT * s;
        let chip_base = (chip_y + chip_h / 2.0 + cap_height(chip_font, chip_size) / 2.0).round();
        let right = x0 + w - size::FOOTER_X * s;
        let mut x = x0 + size::FOOTER_X * s;
        for chip in &layout.chips {
            let room = right - x - size::CHIP_PAD * s * 2.0;
            if room < 24.0 * s {
                break;
            }
            let text = fit(chip, room, chip_font, chip_size);
            let chip_w = measure(&text, chip_font, chip_size) + size::CHIP_PAD * s * 2.0;
            sheet.fill_rounded_rect(
                Bounds::new(x, chip_y, chip_w, chip_h),
                size::CHIP_RADIUS * s,
                Color::rgba(0, 0, 0, 18),
            );
            draw_run(
                &mut sheet,
                &text,
                x + size::CHIP_PAD * s,
                chip_base,
                chip_font,
                chip_size,
                preview,
                0.0,
            );
            x += chip_w + size::CHIP_GAP * s;
        }
    }

    // The resize grip: two short strokes in the corner.
    let grip_ink = paper_ink_at(paper, InkStep::Label).with_opacity(0.55);
    let (gx, gy) = (x0 + w - 4.0 * s, y0 + h - 4.0 * s);
    let stroke = (1.2 * s).max(1.0);
    sheet.fill_capsule((gx - 8.0 * s, gy), (gx, gy - 8.0 * s), stroke, grip_ink);
    sheet.fill_capsule((gx - 4.0 * s, gy), (gx, gy - 4.0 * s), stroke, grip_ink);

    // The board's shadow (0 6 18 / 0.22), then the card over it.
    let x = (card.rect.x - origin.0) as f32;
    let y = (card.rect.y - origin.1) as f32;
    canvas.fill_soft_rect(
        Bounds::new(x, y + 6.0 * s, w, h),
        r,
        18.0 * s,
        Color::rgba(0, 0, 0, 56).with_opacity(card.alpha),
    );
    canvas.composite(
        &sheet,
        (x - margin).round() as i32,
        (y - margin).round() as i32,
        card.alpha,
    );
}

// ---------------------------------------------------------------------------
// Picture cards: a note with pictures, kept open on the
// Unfocused desktop, shows only its pictures — references front and centre
// over the work — on a thin mat of its paper. One picture keeps its own
// shape as it is resized; several sit whole in a grid.

/// A picture card's measurements at 100 %.
mod picture_size {
    /// Smallest and largest, either side: big enough to work from.
    pub const MIN: f32 = 96.0;
    pub const MAX: f32 = 1600.0;
    /// One picture's default width; a grid's default cell.
    pub const ONE: f32 = 320.0;
    pub const CELL: f32 = 170.0;
    /// The mat around the pictures, and between them.
    pub const PAD: f32 = 4.0;
    pub const GAP: f32 = 4.0;
    pub const RADIUS: f32 = 8.0;
    pub const INNER_RADIUS: f32 = 5.0;
}

/// A picture card's smallest and largest size at `scale`, in pixels.
pub fn picture_limits(scale: f32) -> ((f32, f32), (f32, f32)) {
    let (min, max) = (picture_size::MIN * scale, picture_size::MAX * scale);
    ((min, min), (max, max))
}

/// A one-picture card's height for `width` at `scale`: the picture's own
/// `aspect` (height ÷ width) plus the mat.
pub fn locked_height(width: f32, scale: f32, aspect: f32) -> f32 {
    let pad = picture_size::PAD * scale * 2.0;
    ((width - pad).max(1.0) * aspect + pad).round()
}

/// Where a picture sits on its card: x, y, width, height, from the card's
/// top-left.
pub type PictureBox = (f32, f32, f32, f32);

/// How many columns `count` pictures sit in (as the board's cards).
pub fn picture_columns(count: usize) -> usize {
    match count {
        0 | 1 => 1,
        2..=4 => 2,
        _ => 3,
    }
}

/// Where each picture goes on a picture card: the card's size and, per
/// picture, its box (x, y, width, height) inside the card — the picture
/// whole, centred in its cell. `sizes` are the pictures' own pixel sizes;
/// `size` the card's size at 100 % once resized.
pub fn picture_geometry(
    sizes: &[(u32, u32)],
    scale: f32,
    size: Option<(i32, i32)>,
) -> (f32, f32, Vec<PictureBox>) {
    let s = scale;
    let ((min, _), (max, _)) = picture_limits(s);
    let pad = picture_size::PAD * s;
    let gap = picture_size::GAP * s;
    let n = sizes.len().max(1);
    let columns = picture_columns(n);
    let rows = n.div_ceil(columns);
    let aspect = |i: usize| {
        sizes
            .get(i)
            .map(|&(w, h)| h.max(1) as f32 / w.max(1) as f32)
            .unwrap_or(1.0)
    };
    let (width, height) = match size {
        Some((w, h)) => (w as f32 * s, h as f32 * s),
        None if n == 1 => {
            let w = (picture_size::ONE * s).clamp(min, max);
            (w, locked_height(w, s, aspect(0)))
        }
        None => {
            let cell = picture_size::CELL * s;
            (
                pad * 2.0 + cell * columns as f32 + gap * (columns - 1) as f32,
                pad * 2.0 + cell * rows as f32 + gap * (rows - 1) as f32,
            )
        }
    };
    let (width, height) = (
        width.clamp(min, max).round(),
        height.clamp(min, max).round(),
    );
    let cell_w = ((width - pad * 2.0 - gap * (columns - 1) as f32) / columns as f32).max(1.0);
    let cell_h = ((height - pad * 2.0 - gap * (rows - 1) as f32) / rows as f32).max(1.0);
    let boxes = (0..sizes.len())
        .map(|i| {
            let (col, row) = (i % columns, i / columns);
            let (cx, cy) = (
                pad + col as f32 * (cell_w + gap),
                pad + row as f32 * (cell_h + gap),
            );
            // Whole, centred in the cell.
            let a = aspect(i);
            let (w, h) = if cell_h / cell_w > a {
                (cell_w, cell_w * a)
            } else {
                (cell_h / a, cell_h)
            };
            (
                (cx + (cell_w - w) / 2.0).round(),
                (cy + (cell_h - h) / 2.0).round(),
                w.round().max(1.0),
                h.round().max(1.0),
            )
        })
        .collect();
    (width, height, boxes)
}

/// A picture card, laid out: its size, and each picture fitted to its box.
#[derive(Clone)]
pub struct PictureLayout {
    pub width: f32,
    pub height: f32,
    scale: f32,
    cells: Vec<(PictureBox, Option<Arc<Canvas>>)>,
}

impl PartialEq for PictureLayout {
    fn eq(&self, other: &Self) -> bool {
        self.width == other.width
            && self.height == other.height
            && self.cells.len() == other.cells.len()
            && self.cells.iter().zip(&other.cells).all(|(a, b)| {
                a.0 == b.0
                    && match (&a.1, &b.1) {
                        (Some(x), Some(y)) => Arc::ptr_eq(x, y),
                        (None, None) => true,
                        _ => false,
                    }
            })
    }
}

impl std::fmt::Debug for PictureLayout {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "PictureLayout({}x{}, {} pictures)",
            self.width,
            self.height,
            self.cells.len()
        )
    }
}

/// Lays a picture card out: the geometry above, and each picture's source
/// (from `source`, which the host backs with `crate::picture`) fitted to its
/// box and its corners rounded. A picture that cannot be read leaves an empty
/// cell.
pub fn layout_pictures(
    sizes: &[(u32, u32)],
    scale: f32,
    size: Option<(i32, i32)>,
    mut source: impl FnMut(usize) -> Option<Arc<Canvas>>,
) -> PictureLayout {
    let (width, height, boxes) = picture_geometry(sizes, scale, size);
    let radius = picture_size::INNER_RADIUS * scale;
    let cells = boxes
        .into_iter()
        .enumerate()
        .map(|(i, b)| {
            let fitted = source(i).map(|picture| {
                let mut fitted = picture.resampled(b.2 as u32, b.3 as u32);
                fitted.round_corners(radius, true, true);
                Arc::new(fitted)
            });
            (b, fitted)
        })
        .collect();
    PictureLayout {
        width,
        height,
        scale,
        cells,
    }
}

/// What [`paint_picture_card`] draws a picture card with.
pub struct PicturePaint<'a> {
    pub layout: &'a PictureLayout,
    pub paper: Color,
    pub rect: Rect,
    pub hovered: bool,
    pub alpha: f32,
    /// The picture shown and how many there are, when there are several:
    ///  the arrows and the dots appear while the card is hovered.
    pub steps: Option<(usize, usize)>,
}

/// Draws a laid-out picture card: its shadow, a mat of its paper, the
/// pictures, and — while the pointer is on it — the hover ring and the
/// resize grip (kept off a picture the user is working from otherwise).
pub fn paint_picture_card(
    canvas: &mut Canvas,
    origin: (i32, i32),
    card: &PicturePaint,
    clay: &Clay,
) {
    let layout = card.layout;
    let s = layout.scale;
    let (w, h) = (card.rect.width as f32, card.rect.height as f32);
    if w <= 0.0 || h <= 0.0 || card.alpha <= 0.0 {
        return;
    }
    let r = picture_size::RADIUS * s;
    let ring = size::RING * s;
    let margin = (ring + 2.0).ceil();
    let mut sheet = Canvas::new(
        (w + margin * 2.0).ceil() as u32,
        (h + margin * 2.0).ceil() as u32,
    );
    let (x0, y0) = (margin, margin);
    if card.hovered {
        sheet.fill_rounded_rect(
            Bounds::new(x0 - ring, y0 - ring, w + ring * 2.0, h + ring * 2.0),
            r + ring,
            clay.ring,
        );
    }
    sheet.fill_rounded_rect(Bounds::new(x0, y0, w, h), r, card.paper);
    let inner = picture_size::INNER_RADIUS * s;
    for ((bx, by, bw, bh), picture) in &layout.cells {
        let (px, py) = ((x0 + bx).round() as i32, (y0 + by).round() as i32);
        match picture {
            Some(picture) => sheet.composite(picture, px, py, 1.0),
            // Unreadable: a faint cell where it would be.
            None => sheet.fill_rounded_rect(
                Bounds::new(px as f32, py as f32, *bw, *bh),
                inner,
                paper_ink_at(card.paper, InkStep::Label).with_opacity(0.15),
            ),
        }
    }
    if let (true, Some((index, count))) = (card.hovered, card.steps) {
        // ‹ and ›, on discs of paper so they read over any picture, and a dot
        // per picture under it, the shown one filled.
        let ink = paper_ink_at(card.paper, InkStep::Title);
        let at = Rect::new(0, 0, w.round() as i32, h.round() as i32);
        let (left, right, radius) = arrow_centres(at, s);
        let stroke = (1.8 * s).max(1.0);
        for ((cx, cy), dir) in [(left, -1.0f32), (right, 1.0)] {
            let (cx, cy) = (x0 + cx, y0 + cy);
            sheet.fill_rounded_rect(
                Bounds::new(cx - radius, cy - radius, radius * 2.0, radius * 2.0),
                radius,
                card.paper.with_opacity(0.88),
            );
            let (tip, back) = (cx + dir * 3.0 * s, cx - dir * 2.5 * s);
            sheet.fill_capsule((back, cy - 5.5 * s), (tip, cy), stroke, ink);
            sheet.fill_capsule((tip, cy), (back, cy + 5.5 * s), stroke, ink);
        }
        let dot = 5.0 * s;
        let gap = 5.0 * s;
        let shown = count.min(12);
        let total = shown as f32 * dot + (shown.saturating_sub(1)) as f32 * gap;
        let (mut dx, dy) = (x0 + (w - total) / 2.0, y0 + h - 12.0 * s);
        sheet.fill_rounded_rect(
            Bounds::new(dx - 5.0 * s, dy - 4.0 * s, total + 10.0 * s, dot + 8.0 * s),
            (dot + 8.0 * s) / 2.0,
            card.paper.with_opacity(0.88),
        );
        for i in 0..shown {
            let color = if i == index.min(shown - 1) {
                ink
            } else {
                ink.with_opacity(0.3)
            };
            sheet.fill_rounded_rect(Bounds::new(dx, dy, dot, dot), dot / 2.0, color);
            dx += dot + gap;
        }
    }
    if card.hovered {
        // The grip, on a dot of paper so it reads over any picture.
        let (gx, gy) = (x0 + w - 4.0 * s, y0 + h - 4.0 * s);
        sheet.fill_rounded_rect(
            Bounds::new(gx - 13.0 * s, gy - 13.0 * s, 14.0 * s, 14.0 * s),
            4.0 * s,
            card.paper.with_opacity(0.85),
        );
        let ink = paper_ink_at(card.paper, InkStep::Label);
        let stroke = (1.3 * s).max(1.0);
        sheet.fill_capsule(
            (gx - 9.0 * s, gy - 1.0 * s),
            (gx - 1.0 * s, gy - 9.0 * s),
            stroke,
            ink,
        );
        sheet.fill_capsule(
            (gx - 5.0 * s, gy - 1.0 * s),
            (gx - 1.0 * s, gy - 5.0 * s),
            stroke,
            ink,
        );
    }
    let x = (card.rect.x - origin.0) as f32;
    let y = (card.rect.y - origin.1) as f32;
    canvas.fill_soft_rect(
        Bounds::new(x, y + 6.0 * s, w, h),
        r,
        18.0 * s,
        Color::rgba(0, 0, 0, 64).with_opacity(card.alpha),
    );
    canvas.composite(
        &sheet,
        (x - margin).round() as i32,
        (y - margin).round() as i32,
        card.alpha,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appearance::Typeface;
    use crate::paint::peek::PeekItem;

    #[test]
    fn a_picture_cards_arrows_sit_at_its_sides_halfway_down() {
        // ‹ at the left, › at the right, each a 28 px round button 8 in
        // from the edge, halfway down; only with more than one picture.
        let rect = Rect::new(100, 100, 300, 200);
        let mid = 200;
        assert_eq!(picture_arrow_at(rect, 1.0, 3, 100 + 8 + 14, mid), Some(-1));
        assert_eq!(picture_arrow_at(rect, 1.0, 3, 400 - 8 - 14, mid), Some(1));
        assert_eq!(picture_arrow_at(rect, 1.0, 3, 250, mid), None, "the middle");
        assert_eq!(
            picture_arrow_at(rect, 1.0, 3, 100 + 22, 110),
            None,
            "the top corner"
        );
        assert_eq!(
            picture_arrow_at(rect, 1.0, 1, 100 + 22, mid),
            None,
            "one picture: no arrows"
        );
        // At 150 % they grow with the card.
        assert_eq!(picture_arrow_at(rect, 1.5, 2, 100 + 12 + 21, mid), Some(-1));
    }

    fn source(body: &str, items: usize) -> PeekSource {
        PeekSource {
            band: vec![BandPart {
                icon: None,
                text: "Pinned".into(),
            }],
            title: "Groceries".into(),
            content: PeekContent::Simple {
                body: body.into(),
                checklist: (0..items)
                    .map(|i| PeekItem {
                        text: format!("Item {i}"),
                        done: i % 2 == 0,
                        depth: 0,
                    })
                    .collect(),
            },
            summary: "2 of 4 left · #home".into(),
            pictures: Vec::new(),
        }
    }

    fn fonts() -> Option<FontSet> {
        FontSet::load(Typeface::Comfortaa, None).ok()
    }

    /// An open card's band cut its reminder's time ("Today, 2:01 p…").
    #[test]
    fn an_open_cards_band_keeps_the_reminders_time_whole() {
        let Some(fonts) = fonts() else { return };
        let time = BandPart {
            icon: None,
            text: "Today, 2:01 pm".into(),
        };
        let band = vec![
            BandPart {
                icon: Some(BandIcon::Desktop),
                text: "Kept on desktop".into(),
            },
            BandPart {
                icon: None,
                text: "Pinned".into(),
            },
            time.clone(),
        ];
        for (scale, size) in [(1.0, None), (1.5, None), (1.0, Some((160, 110)))] {
            let source = PeekSource {
                band: band.clone(),
                ..source("milk", 0)
            };
            let card = layout_card(&source, &fonts, scale, size);
            assert_eq!(card.band.last(), Some(&time), "at {scale}: {:?}", card.band);
            assert!(
                band_metrics(&fonts, scale).width(&card.band)
                    <= card.width - size::BAND_PAD * scale * 2.0
            );
        }
    }

    #[test]
    fn a_card_fits_its_content_until_it_is_resized() {
        let Some(fonts) = fonts() else { return };
        let short = layout_card(&source("milk", 0), &fonts, 1.0, None);
        let long = layout_card(&source("milk", 8), &fonts, 1.0, None);
        assert_eq!(short.width, 240.0, "the board's width");
        assert!(long.height > short.height, "taller with more to show");
        assert!(short.height >= 110.0, "never under the board's floor");
        assert!(!long.overflows(), "all of it shows");

        // A huge note stops at the ceiling and fades.
        let huge = layout_card(&source("milk", 60), &fonts, 1.0, None);
        assert_eq!(huge.height, 440.0);
        assert!(huge.overflows());

        // Resized: that size, at the monitor's scale, inside the limits.
        let resized = layout_card(&source("milk", 8), &fonts, 1.5, Some((300, 120)));
        assert_eq!((resized.width, resized.height), (450.0, 180.0));
        assert!(resized.overflows(), "smaller than its content");
        let tiny = layout_card(&source("milk", 0), &fonts, 1.0, Some((10, 10)));
        assert_eq!((tiny.width, tiny.height), (160.0, 110.0));
    }

    #[test]
    fn the_footer_chips_come_from_the_summary() {
        let Some(fonts) = fonts() else { return };
        let card = layout_card(&source("milk", 4), &fonts, 1.0, None);
        assert_eq!(card.chips, vec!["2 of 4 left".to_string(), "#home".into()]);
        let mut locked = source("", 0);
        locked.content = PeekContent::Locked;
        assert!(layout_card(&locked, &fonts, 1.0, None).chips.is_empty());
    }

    #[test]
    fn a_live_resize_lays_out_and_paints_every_step_and_reports_its_size() {
        use crate::overlay::{OverlayModel, Pointer};
        use crate::paint::{NoteVisual, OpenCard, OverlayScene};
        use std::sync::Arc;
        let Some(fonts) = fonts() else { return };
        let lay = |note: &mut NoteVisual, size: Option<(i32, i32)>| {
            let card = note.card.as_mut().unwrap();
            let layout = layout_card(&note.peek, &fonts, card.scale, size.or(card.size));
            note.rect.width = layout.width.round() as i32;
            note.rect.height = layout.height.round() as i32;
            card.layout = Some(Arc::new(layout));
        };
        let mut note = crate::paint::note::tests::note(
            Rect::new(16, 164, 56, 56),
            Color::parse_hex("#C9A0B8").unwrap(),
        );
        note.peek = Arc::new(source("England vs Spain, happening at the weekend", 0));
        note.card = Some(OpenCard {
            scale: 1.0,
            size: Some((330, 118)),
            layout: None,
            pictures: None,
            aspect: None,
            full_strength: false,
            picture_count: 0,
            picture_index: 0,
        });
        lay(&mut note, None);
        assert_eq!(note.rect, Rect::new(16, 164, 330, 118));
        let mut model = OverlayModel::new();
        model.set_monitors(vec![crate::geometry::Monitor {
            name: "D".into(),
            id: String::new(),
            bounds: Rect::new(0, 0, 1920, 1080),
            work_area: Rect::new(0, 0, 1920, 1040),
            scale: 1.0,
            is_primary: true,
        }]);
        model.set_notes(vec![note]);
        let mut canvas = Canvas::new(1920, 1080);
        let clay = Clay::for_theme(crate::appearance::ResolvedTheme::Dark);
        let mut step = |model: &mut OverlayModel, effects: crate::overlay::Effects| {
            if effects.repaint {
                if let Some(id) = model.resizing().map(str::to_string) {
                    let note = model.note_mut(&id).unwrap();
                    let s = note.scale();
                    let size = (
                        (note.rect.width as f32 / s).round() as i32,
                        (note.rect.height as f32 / s).round() as i32,
                    );
                    lay(note, Some(size));
                }
                let scene = OverlayScene {
                    notes: model.notes(),
                    hovered: model.hovered(),
                    dragging: model.drag_origin(),
                    peek: None,
                    status: None,
                    fade: 1.0,
                    clay,
                    fonts: Some(&fonts),
                };
                crate::paint::paint_notes(&mut canvas, (0, 0), &scene);
            }
            effects
        };
        let p = |x, y| Pointer { x, y };
        let e = model.pointer_moved(p(340, 278));
        step(&mut model, e);
        let e = model.pointer_down(p(340, 278));
        step(&mut model, e);
        assert_eq!(model.resizing(), Some("n1"));
        for i in 1..=12 {
            let e = model.pointer_moved(p(340 + 5 * i, 278 + 5 * i));
            step(&mut model, e);
        }
        let e = model.pointer_up(p(400, 338));
        let e = step(&mut model, e);
        assert_eq!(e.resized, Some(("n1".into(), (390, 178))));
    }

    #[test]
    fn one_picture_keeps_its_shape_and_several_sit_whole_in_a_grid() {
        // One 2:1 picture: 320 wide by default, the mat (4) round it.
        let (w, h, boxes) = picture_geometry(&[(800, 400)], 1.0, None);
        assert_eq!((w, h), (320.0, 164.0));
        assert_eq!(boxes, vec![(4.0, 4.0, 312.0, 156.0)]);
        assert_eq!(locked_height(320.0, 1.0, 0.5), 164.0);
        // Resized at 1.5x: the size given, the picture filling it.
        let (w, h, _) = picture_geometry(&[(800, 400)], 1.5, Some((400, 204)));
        assert_eq!((w, h), (600.0, 306.0));
        // Three pictures: two columns, two rows of 170 px cells; a tall one
        // is whole in its cell, centred across.
        let (w, h, boxes) = picture_geometry(&[(100, 100), (100, 200), (300, 100)], 1.0, None);
        assert_eq!((w, h), (352.0, 352.0));
        assert_eq!(boxes[0], (4.0, 4.0, 170.0, 170.0));
        assert_eq!(boxes[1], (221.0, 4.0, 85.0, 170.0));
        // Second row (178 down), a 3:1 picture centred in its 170 px cell.
        assert_eq!(boxes[2], (4.0, 235.0, 170.0, 57.0));
        // Never under 96 or over 1600.
        let (w, h, _) = picture_geometry(&[(10, 10)], 1.0, Some((5000, 20)));
        assert_eq!((w, h), (1600.0, 96.0));
    }

    #[test]
    fn a_picture_card_paints_its_mat_and_its_pictures() {
        let red = Arc::new(Canvas::from_pixels(4, 2, vec![0xFFFF_0000; 8]));
        let layout = layout_pictures(&[(4, 2)], 1.0, Some((200, 104)), |_| Some(red.clone()));
        assert_eq!((layout.width, layout.height), (200.0, 104.0));
        let paper = Color::parse_hex("#E8C86A").unwrap();
        let mut canvas = Canvas::new(260, 160);
        let rect = Rect::new(20, 20, 200, 104);
        let clay = Clay::for_theme(crate::appearance::ResolvedTheme::Dark);
        let paint = |canvas: &mut Canvas, hovered| {
            paint_picture_card(
                canvas,
                (0, 0),
                &PicturePaint {
                    layout: &layout,
                    paper,
                    rect,
                    hovered,
                    alpha: 1.0,
                    steps: None,
                },
                &clay,
            )
        };
        paint(&mut canvas, false);
        let rgb = |p: u32| ((p >> 16) as u8, (p >> 8) as u8, p as u8);
        assert_eq!(
            rgb(canvas.pixel_at(120, 72)),
            (255, 0, 0),
            "the picture in the middle"
        );
        assert_eq!(
            rgb(canvas.pixel_at(120, 22)),
            (paper.r, paper.g, paper.b),
            "the mat"
        );
        // The grip only on hover.
        let corner = canvas.pixel_at(20 + 200 - 8, 20 + 104 - 8);
        let mut hovered = Canvas::new(260, 160);
        paint(&mut hovered, true);
        assert_ne!(hovered.pixel_at(20 + 200 - 8, 20 + 104 - 8), corner);
    }

    #[test]
    fn only_the_bottom_right_corner_resizes() {
        let rect = Rect::new(100, 100, 240, 150);
        assert!(on_grip(rect, 1.0, 335, 245));
        assert!(!on_grip(rect, 1.0, 200, 245), "the foot is a drag");
        assert!(!on_grip(rect, 1.0, 335, 120), "the side is a drag");
        assert!(!on_grip(rect, 1.0, 345, 255), "outside the card");
    }

    /// The example notes' Long document: headings, paragraphs and lists,
    /// far longer than a card holds.
    fn long_document(summary: &str) -> PeekSource {
        let markdown = (1..=8)
            .map(|n| {
                format!(
                    "## Section {n}\n\nParagraph {n} with **bold**, *italic* and a \
                     [link](https://example.com).\n\n- point a\n- point b\n"
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        PeekSource {
            content: PeekContent::Complex { markdown },
            summary: summary.into(),
            ..source("", 0)
        }
    }

    #[test]
    fn a_long_card_draws_nothing_into_its_footer() {
        // Long document drew "Section 4" over its chips.
        let paper = Color::parse_hex("#9FB5C4").unwrap();
        let rgb = |p: u32| ((p >> 16) as u8, (p >> 8) as u8, p as u8);
        for typeface in [Typeface::Comfortaa, Typeface::Outfit] {
            let Ok(fonts) = FontSet::load(typeface, None) else {
                continue;
            };
            // At some of these heights a line straddles the content's foot.
            for height in (180..=440).step_by(3) {
                let layout = layout_card(&long_document("#a"), &fonts, 1.0, Some((240, height)));
                assert!(layout.overflows(), "longer than a card");
                let rect = Rect::new(20, 20, layout.width as i32, layout.height as i32);
                let mut canvas = Canvas::new(rect.width as u32 + 40, rect.height as u32 + 40);
                paint_card(
                    &mut canvas,
                    (0, 0),
                    &CardPaint {
                        layout: &layout,
                        paper,
                        rect,
                        hovered: false,
                        alpha: 1.0,
                    },
                    &Clay::for_theme(crate::appearance::ResolvedTheme::Dark),
                    &fonts,
                );
                // Right of the one short chip, and left of the grip, the
                // footer is bare paper.
                let footer_top = (rect.bottom() as f32 - layout.footer_height()).ceil() as u32;
                let left = (rect.x + 64) as u32;
                let right = (rect.right() - 20) as u32;
                for y in footer_top..(rect.bottom() - 2) as u32 {
                    for x in left..right {
                        assert_eq!(
                            rgb(canvas.pixel_at(x, y)),
                            (paper.r, paper.g, paper.b),
                            "{typeface:?}, {height} px tall: ink at ({x}, {y}), in the footer"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn each_tag_is_its_own_chip() {
        // "#pinlo-examples #reading" came as one chip.
        let Some(fonts) = fonts() else { return };
        let card = layout_card(
            &long_document("#pinlo-examples #reading"),
            &fonts,
            1.0,
            None,
        );
        assert_eq!(card.chips, ["#pinlo-examples", "#reading"]);
        let mixed = PeekSource {
            summary: "6 of 7 left · #errands #pinlo-examples".into(),
            ..source("", 7)
        };
        let card = layout_card(&mixed, &fonts, 1.0, None);
        assert_eq!(card.chips, ["6 of 7 left", "#errands", "#pinlo-examples"]);
    }

    #[test]
    fn painting_draws_the_band_paper_and_title_ink() {
        let Some(fonts) = fonts() else { return };
        let paper = Color::parse_hex("#E8C86A").unwrap();
        let layout = layout_card(&source("milk and eggs", 2), &fonts, 1.0, None);
        let rect = Rect::new(20, 20, layout.width as i32, layout.height as i32);
        let mut canvas = Canvas::new(300, 300);
        paint_card(
            &mut canvas,
            (0, 0),
            &CardPaint {
                layout: &layout,
                paper,
                rect,
                hovered: false,
                alpha: 1.0,
            },
            &Clay::for_theme(crate::appearance::ResolvedTheme::Dark),
            &fonts,
        );
        let rgb = |p: u32| ((p >> 16) as u8, (p >> 8) as u8, p as u8);
        let strip = paper_strip(paper);
        // The band in the strip colour, the paper under it.
        assert_eq!(rgb(canvas.pixel_at(200, 25)), (strip.r, strip.g, strip.b));
        assert_eq!(
            rgb(canvas.pixel_at(250, 20 + 29 + 50)),
            (paper.r, paper.g, paper.b)
        );
        // The title's ink somewhere in its row.
        let title = paper_ink_at(paper, InkStep::Title);
        let inked = (20 + 36..20 + 58)
            .flat_map(|y| (33..150).map(move |x| (x, y)))
            .filter(|&(x, y)| {
                let (r, g, b) = rgb(canvas.pixel_at(x, y));
                r.abs_diff(title.r) < 40 && g.abs_diff(title.g) < 40 && b.abs_diff(title.b) < 40
            })
            .count();
        assert!(inked > 20, "title ink pixels: {inked}");
    }
}
