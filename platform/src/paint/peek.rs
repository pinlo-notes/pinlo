//! The hover peek: the whole note beside its square, read-only.
//!
//! What it shows mirrors `ui/src/components/overlay/HoverPeek.tsx`: the band
//! (where the note lives, Pinned, its next reminder), the title, the content
//! formatted, then — from the drawing — the summary line and the footer. Where
//! it sits and how it is laid out follow `References/NativeSurfaces/unfocused-
//! peek-drag-*` (÷ 1.5625): 280 wide, a 30 px band, 20 px rows, a 33 px footer,
//! 30 px beside its square with a tail pointing at it.
//!
//! Layout and painting are separate so the host can learn the peek's size —
//! which it needs for hit-testing — before anything is drawn.
//!
//! A long title takes two lines before its
//! ellipsis, and a note of pictures shows its first three in a
//! strip under the title, the third dimmed under "+N" for the rest.

use std::sync::Arc;

use crate::geometry::Rect;
use crate::paint::canvas::{Bounds, Canvas, Color};
use crate::paint::clay::Clay;
use crate::paint::fonts::{Face, FontSet};
use crate::paint::markdown::{self, BlockKind, Style};
use crate::paint::note::{cap_height, Picture};
use crate::paint::palette::{paper_ink_at, paper_strip, InkStep};
use crate::paint::text::{draw_run, measure, trim_partial_emoji, Font, ELLIPSIS, ITALIC_SLANT};

/// Everything a peek can show, as plain data the shell builds from a note.
/// Markdown is kept as source and parsed only when a peek opens.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PeekSource {
    /// The band across the top: "Kept on desktop", "Today, 6:30 pm", …
    pub band: Vec<BandPart>,
    pub title: String,
    pub content: PeekContent,
    /// The line under the content: "2 of 4 left · #home".
    pub summary: String,
    /// All the note's pictures, in order (none for a locked note): the strip
    /// shows the first three and counts the rest.
    pub pictures: Vec<Picture>,
}

impl PeekSource {
    /// The note's text with no formatting, for a square's initials when it
    /// has no title.
    pub fn plain_body(&self) -> String {
        match &self.content {
            PeekContent::Simple { body, checklist } => {
                if body.trim().is_empty() {
                    checklist
                        .first()
                        .map(|i| i.text.clone())
                        .unwrap_or_default()
                } else {
                    body.clone()
                }
            }
            PeekContent::Complex { markdown } => markdown.clone(),
            PeekContent::Locked => String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct BandPart {
    pub icon: Option<BandIcon>,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BandIcon {
    /// A monitor: kept on desktop.
    Desktop,
}

#[derive(Debug, Clone, PartialEq)]
pub enum PeekContent {
    /// A Simple note: its text, then its checklist.
    Simple {
        body: String,
        checklist: Vec<PeekItem>,
    },
    /// A Complex note: Markdown, as the View overlay renders it.
    Complex { markdown: String },
    /// Locked with a PIN: no content at all.
    Locked,
}

impl Default for PeekContent {
    fn default() -> Self {
        PeekContent::Simple {
            body: String::new(),
            checklist: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct PeekItem {
    pub text: String,
    pub done: bool,
    pub depth: u8,
}

/// The peek's measurements at 100 %, from the drawing ÷ 1.5625.
mod size {
    pub const WIDTH: f32 = 280.0;
    pub const RADIUS: f32 = 10.0;
    pub const BAND: f32 = 30.0;
    pub const BAND_TEXT: f32 = 13.0;
    pub const BAND_GAP: f32 = 8.0;
    pub const PAD_X: f32 = 15.0;
    pub const TITLE: f32 = 18.0;
    /// From the band's foot to the title's cap top.
    pub const TITLE_TOP: f32 = 14.5;
    /// From one title line's baseline to the next's.
    pub const TITLE_LINE: f32 = 23.0;
    /// The picture strip: three tiles across the inner width,
    /// `TILE_GAP` apart, `TILE_H` tall, then `STRIP_GAP` to the content.
    pub const TILES: usize = 3;
    pub const TILE_H: f32 = 64.0;
    pub const TILE_GAP: f32 = 8.0;
    pub const TILE_RADIUS: f32 = 6.0;
    pub const STRIP_GAP: f32 = 10.0;
    /// "+N" over the third tile, and the dimming under it: white on the
    /// picture at most 45 % bright, 4.7:1 over a white picture.
    pub const MORE_TEXT: f32 = 18.0;
    pub const MORE_DIM: u8 = 140;
    pub const BODY: f32 = 16.0;
    pub const ROW: f32 = 20.0;
    pub const BOX: f32 = 11.0;
    pub const BOX_GAP: f32 = 8.5;
    pub const CHECK_INDENT: f32 = 18.0;
    pub const LIST_INDENT: f32 = 22.0;
    pub const BLOCK_GAP: f32 = 6.0;
    pub const SUMMARY: f32 = 13.0;
    /// From the content's foot to the summary's baseline.
    pub const SUMMARY_DROP: f32 = 16.0;
    pub const BOTTOM: f32 = 17.0;
    pub const FOOTER: f32 = 33.0;
    pub const FOOTER_TEXT: f32 = 13.5;
    pub const FOOTER_PAD: f32 = 12.0;
    /// Content taller than this fades out at its foot.
    pub const MAX_BODY: f32 = 300.0;
    pub const FADE: f32 = 36.0;
    /// Between the square and the peek's edge; the tail spans part of it.
    pub const GAP: f32 = 30.0;
    pub const TAIL: f32 = 12.0;
    /// The tail's centre, down from the peek's top (in the band).
    pub const TAIL_Y: f32 = 28.0;
    /// The peek's top sits this far above its square's.
    pub const ABOVE: f32 = 10.0;
}

/// One run of text on a laid-out line.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Run {
    text: String,
    x: f32,
    width: f32,
    face: Face,
    size: f32,
    style: Style,
    ink: Ink,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Ink {
    Title,
    Body,
    Label,
}

/// Something drawn at a line's left before its text.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Lead {
    None,
    Marker { text: String, x: f32 },
    Box { x: f32, done: bool },
    QuoteBar { x: f32 },
    CodeTint,
    Rule,
}

/// A laid-out line of the peek's content, top-down from the content's top.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct LineBox {
    top: f32,
    height: f32,
    /// Distance from `top` to the baseline.
    baseline: f32,
    lead: Lead,
    runs: Vec<Run>,
}

/// One tile of the picture strip: the picture, and — once the host has read
/// it ([`PeekLayout::with_thumbs`]) — its thumbnail at the tile's size with
/// its corners rounded. `None` leaves the tile in the band's colour.
#[derive(Clone)]
pub(super) struct Tile {
    picture: Picture,
    thumb: Option<Arc<Canvas>>,
}

impl PartialEq for Tile {
    fn eq(&self, other: &Self) -> bool {
        self.picture == other.picture
            && match (&self.thumb, &other.thumb) {
                (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                (None, None) => true,
                _ => false,
            }
    }
}

impl std::fmt::Debug for Tile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Tile({}, {})",
            self.picture.path.display(),
            if self.thumb.is_some() {
                "read"
            } else {
                "unread"
            }
        )
    }
}

/// A peek, measured: what goes where, at one scale.
#[derive(Debug, Clone, PartialEq)]
pub struct PeekLayout {
    scale: f32,
    pub width: f32,
    pub height: f32,
    /// One line, or two when it is long, the second cut with an
    /// ellipsis if it is longer still.
    title: Vec<String>,
    band: Vec<BandPart>,
    /// The first pictures, and how many more there are.
    strip: Vec<Tile>,
    more: usize,
    lines: Vec<LineBox>,
    /// The content's full height and the part of it shown.
    content_height: f32,
    shown_height: f32,
    summary: String,
    locked: bool,
}

impl PeekLayout {
    pub fn overflows(&self) -> bool {
        self.content_height > self.shown_height + 0.5
    }

    /// Where the picture strip starts, down from the peek's top: under the
    /// title's last line.
    fn strip_top(&self) -> f32 {
        let s = self.scale;
        let extra = self.title.len().saturating_sub(1) as f32 * size::TITLE_LINE * s;
        size::BAND * s + size::TITLE_TOP * s + size::TITLE * s * 0.78 + 10.0 * s + extra
    }

    /// Where the content starts, down from the peek's top: under the strip,
    /// when there is one.
    fn content_top(&self) -> f32 {
        let s = self.scale;
        if self.strip.is_empty() {
            return self.strip_top();
        }
        // With nothing under the strip, the summary's own drop is gap enough.
        let gap = if self.content_height > 0.0 {
            size::STRIP_GAP * s
        } else {
            2.0 * s
        };
        self.strip_top() + size::TILE_H * s + gap
    }

    /// The width of one of the strip's tiles.
    fn tile_width(&self) -> f32 {
        let s = self.scale;
        let tiles = size::TILES as f32;
        (self.width - size::PAD_X * s * 2.0 - size::TILE_GAP * s * (tiles - 1.0)) / tiles
    }

    /// The strip's tile `index`, relative to the peek's top-left corner.
    pub(super) fn tile(&self, index: usize) -> Bounds {
        let s = self.scale;
        let w = self.tile_width();
        Bounds::new(
            size::PAD_X * s + index as f32 * (w + size::TILE_GAP * s),
            self.strip_top(),
            w,
            size::TILE_H * s,
        )
    }

    /// Reads the strip's pictures: `thumb` (which the host backs with
    /// `crate::picture::thumbnail`) gives each one filling `width` × `height`
    /// px, the tile's size; one it cannot read leaves its tile empty.
    pub fn with_thumbs(
        mut self,
        mut thumb: impl FnMut(&Picture, u32, u32) -> Option<Arc<Canvas>>,
    ) -> Self {
        let width = self.tile_width().round().max(1.0) as u32;
        let height = (size::TILE_H * self.scale).round().max(1.0) as u32;
        let radius = size::TILE_RADIUS * self.scale;
        for tile in &mut self.strip {
            tile.thumb = thumb(&tile.picture, width, height).map(|picture| {
                // The store keeps the square-cornered one; this copy is the
                // tile's own.
                let mut own = picture.cropped(0, 0, picture.width(), picture.height());
                own.round_corners(radius, true, true);
                Arc::new(own)
            });
        }
        self
    }

    /// "+3": what the third tile says when there are more.
    fn more_label(&self) -> Option<String> {
        (self.more > 0).then(|| format!("+{}", self.more))
    }

    /// Every piece of text the peek writes, for tests and the glyph check.
    pub fn texts(&self) -> Vec<String> {
        let mut out = self.title.clone();
        out.extend(self.more_label());
        out.extend(self.band.iter().map(|b| b.text.clone()));
        for line in &self.lines {
            if let Lead::Marker { text, .. } = &line.lead {
                out.push(text.clone());
            }
            out.extend(line.runs.iter().map(|r| r.text.clone()));
        }
        out.push(self.summary.clone());
        out
    }
}

/// Lays a peek out for `source` at `scale`.
pub fn layout_peek(source: &PeekSource, fonts: &FontSet, scale: f32) -> PeekLayout {
    let s = scale;
    let width = size::WIDTH * s;
    let inner = width - size::PAD_X * s * 2.0;
    let locked = matches!(source.content, PeekContent::Locked);
    let (lines, y) = layout_content(
        &source.content,
        fonts,
        s,
        inner,
        size::BODY * s,
        size::ROW * s,
    );

    let content_height = y;
    let shown_height = content_height.min(size::MAX_BODY * s);
    let summary = if locked {
        String::new()
    } else {
        source.summary.clone()
    };
    let band = fit_band(
        &source.band,
        width - band_inset(s) * 2.0,
        &band_metrics(fonts, s),
    );
    let title = title_lines(
        &source.title,
        inner,
        fonts.face(Face::Display),
        size::TITLE * s,
    );
    // A locked note shows nothing of itself, its pictures included.
    let pictures: &[Picture] = if locked { &[] } else { &source.pictures };
    let strip = pictures
        .iter()
        .take(size::TILES)
        .map(|picture| Tile {
            picture: picture.clone(),
            thumb: None,
        })
        .collect();
    let mut layout = PeekLayout {
        scale,
        width,
        height: 0.0,
        title,
        band,
        strip,
        more: pictures.len().saturating_sub(size::TILES),
        lines,
        content_height,
        shown_height,
        summary,
        locked,
    };
    let mut height = layout.content_top() + shown_height;
    if !layout.summary.is_empty() {
        height += size::SUMMARY_DROP * s;
    }
    height += size::BOTTOM * s + size::FOOTER * s;
    layout.height = height.ceil();
    layout
}

/// How a band's parts are set: the face and size of their text, the room a
/// separating dot takes with its gaps, and the room the desktop icon takes.
pub(super) struct BandMetrics<'a> {
    pub font: &'a Font,
    pub size: f32,
    pub separator: f32,
    pub icon: f32,
}

impl BandMetrics<'_> {
    /// The width `parts` take in a row.
    pub fn width(&self, parts: &[BandPart]) -> f32 {
        let gaps = parts.len().saturating_sub(1) as f32 * self.separator;
        gaps + parts.iter().map(|part| self.part_width(part)).sum::<f32>()
    }

    fn part_width(&self, part: &BandPart) -> f32 {
        let icon = if part.icon.is_some() { self.icon } else { 0.0 };
        icon + measure(&part.text, self.font, self.size)
    }
}

/// The peek's band: 13 px text, a dot with 8 px either side, the icon's 17.
fn band_metrics(fonts: &FontSet, s: f32) -> BandMetrics<'_> {
    BandMetrics {
        font: fonts.face(Face::Body),
        size: size::BAND_TEXT * s,
        separator: (size::BAND_GAP * 2.0 + 3.0) * s,
        icon: 17.0 * s,
    }
}

/// The footer's left hint: what a click on the peek does. A locked note's
/// asks for its PIN first.
fn footer_hint(locked: bool) -> &'static str {
    if locked {
        "Click to unlock"
    } else {
        "Click to edit"
    }
}

/// The band's text starts this far in from either side of the peek.
fn band_inset(s: f32) -> f32 {
    13.0 * s
}

/// `parts` as they fit `room`. The last part, the reminder's time
/// when there is one, is what the band is read for, so it stays whole: it was
/// being cut ("Today, 2:01 p…"). The parts before it give way first. A place
/// with an icon loses its words and keeps the icon ("Kept on d…" said less
/// than the screen icon alone); one without is shortened while a
/// few letters of it still show. Then the parts between it and the last
/// (Pinned) go, then the place itself. Only a last part that cannot fit
/// alone is cut.
pub(super) fn fit_band(parts: &[BandPart], room: f32, metrics: &BandMetrics) -> Vec<BandPart> {
    let mut parts = parts.to_vec();
    if parts.len() > 1 && metrics.width(&parts) > room {
        let first = measure(&parts[0].text, metrics.font, metrics.size);
        let left = room - (metrics.width(&parts) - first);
        if parts[0].icon.is_none() && left >= metrics.size * 4.0 {
            parts[0].text = fit(&parts[0].text, left, metrics.font, metrics.size);
            return parts;
        }
        if parts[0].icon.is_some() {
            parts[0].text.clear();
        } else {
            parts.remove(0);
        }
        while parts.len() > 1 && metrics.width(&parts) > room {
            parts.remove(parts.len() - 2);
        }
    }
    if let Some(last) = parts.last_mut() {
        let icon = metrics.part_width(last) - measure(&last.text, metrics.font, metrics.size);
        if metrics.part_width(last) > room {
            last.text = fit(&last.text, room - icon, metrics.font, metrics.size);
        }
    }
    parts
}

/// Lays out a note's content — its text and checklist, or its Markdown — in
/// lines `inner` wide, set at `em` px on `row` px rows: the peek's, and
/// an open card's on the desktop. Returns the lines and their height.
pub(super) fn layout_content(
    content: &PeekContent,
    fonts: &FontSet,
    s: f32,
    inner: f32,
    em: f32,
    row: f32,
) -> (Vec<LineBox>, f32) {
    let mut lines: Vec<LineBox> = Vec::new();
    let mut y = 0.0f32;
    match content {
        PeekContent::Locked => {
            push_wrapped(
                &mut lines,
                &mut y,
                fonts,
                &[styled("Locked", Style::default())],
                Ink::Label,
                Face::Body,
                em,
                row,
                0.0,
                inner,
                Lead::None,
            );
        }
        PeekContent::Simple { body, checklist } => {
            if !body.trim().is_empty() {
                push_wrapped(
                    &mut lines,
                    &mut y,
                    fonts,
                    &[styled(body.trim_end(), Style::default())],
                    Ink::Body,
                    Face::Body,
                    em,
                    row,
                    0.0,
                    inner,
                    Lead::None,
                );
            }
            if !body.trim().is_empty() && !checklist.is_empty() {
                // HoverPeek's dashed rule between the text and the list.
                lines.push(LineBox {
                    top: y,
                    height: 14.0 * s,
                    baseline: 7.0 * s,
                    lead: Lead::Rule,
                    runs: Vec::new(),
                });
                y += 14.0 * s;
            }
            for item in checklist {
                let indent = size::CHECK_INDENT * s * item.depth as f32;
                let text_x = indent + (size::BOX + size::BOX_GAP) * s;
                let style = Style {
                    strike: item.done,
                    ..Style::default()
                };
                push_wrapped(
                    &mut lines,
                    &mut y,
                    fonts,
                    &[styled(&item.text, style)],
                    if item.done { Ink::Label } else { Ink::Body },
                    Face::Body,
                    em,
                    row,
                    text_x,
                    inner,
                    Lead::Box {
                        x: indent,
                        done: item.done,
                    },
                );
            }
        }
        PeekContent::Complex { markdown } => {
            let blocks = markdown::parse(markdown);
            let mut previous: Option<&BlockKind> = None;
            for block in &blocks {
                let listy = |k: &BlockKind| matches!(k, BlockKind::Item(_) | BlockKind::Task(_));
                let continues = matches!(
                    (previous, &block.kind),
                    (Some(a), b) if (listy(a) && listy(b))
                        || (*a == BlockKind::Code && *b == BlockKind::Code)
                        || (*a == BlockKind::Quote && *b == BlockKind::Quote)
                );
                if previous.is_some() && !continues {
                    y += size::BLOCK_GAP * s;
                }
                previous = Some(&block.kind);
                let spans: Vec<(String, Style)> = block
                    .spans
                    .iter()
                    .map(|span| (span.text.clone(), span.style))
                    .collect();
                let depth = block.depth as f32;
                match &block.kind {
                    BlockKind::Heading(level) => {
                        let factor = match level {
                            1 => 1.4,
                            2 => 1.2,
                            3 => 1.05,
                            _ => 1.0,
                        };
                        let size = em * factor;
                        push_wrapped(
                            &mut lines,
                            &mut y,
                            fonts,
                            &spans,
                            Ink::Title,
                            Face::DisplaySemibold,
                            size,
                            size * 1.3,
                            0.0,
                            inner,
                            Lead::None,
                        );
                    }
                    BlockKind::Paragraph => push_wrapped(
                        &mut lines,
                        &mut y,
                        fonts,
                        &spans,
                        Ink::Body,
                        Face::Body,
                        em,
                        row,
                        size::LIST_INDENT * s * depth,
                        inner,
                        Lead::None,
                    ),
                    BlockKind::Item(marker) => {
                        let indent = size::LIST_INDENT * s * depth;
                        push_wrapped(
                            &mut lines,
                            &mut y,
                            fonts,
                            &spans,
                            Ink::Body,
                            Face::Body,
                            em,
                            row,
                            indent + size::LIST_INDENT * s,
                            inner,
                            Lead::Marker {
                                text: marker.clone(),
                                x: indent + 4.0 * s,
                            },
                        );
                    }
                    BlockKind::Task(done) => {
                        let indent = size::CHECK_INDENT * s * depth;
                        let spans: Vec<(String, Style)> = spans
                            .into_iter()
                            .map(|(t, st)| {
                                (
                                    t,
                                    Style {
                                        strike: st.strike || *done,
                                        ..st
                                    },
                                )
                            })
                            .collect();
                        push_wrapped(
                            &mut lines,
                            &mut y,
                            fonts,
                            &spans,
                            if *done { Ink::Label } else { Ink::Body },
                            Face::Body,
                            em,
                            row,
                            indent + (size::BOX + size::BOX_GAP) * s,
                            inner,
                            Lead::Box {
                                x: indent,
                                done: *done,
                            },
                        );
                    }
                    BlockKind::Quote => push_wrapped(
                        &mut lines,
                        &mut y,
                        fonts,
                        &spans,
                        Ink::Body,
                        Face::Body,
                        em,
                        row,
                        13.0 * s,
                        inner,
                        Lead::QuoteBar { x: 0.0 },
                    ),
                    BlockKind::Code => push_wrapped(
                        &mut lines,
                        &mut y,
                        fonts,
                        &spans,
                        Ink::Title,
                        Face::Body,
                        em * 0.88,
                        row,
                        8.0 * s,
                        inner - 8.0 * s,
                        Lead::CodeTint,
                    ),
                    BlockKind::Rule => {
                        lines.push(LineBox {
                            top: y,
                            height: 12.0 * s,
                            baseline: 6.0 * s,
                            lead: Lead::Rule,
                            runs: Vec::new(),
                        });
                        y += 12.0 * s;
                    }
                }
            }
        }
    }

    (lines, y)
}

fn styled(text: &str, style: Style) -> (String, Style) {
    (text.to_string(), style)
}

/// The face a span is set in, given the block's own face.
fn face_for(block: Face, style: Style) -> Face {
    if block == Face::DisplaySemibold {
        block
    } else if style.bold {
        Face::BodyBold
    } else {
        block
    }
}

/// Wraps styled text into line boxes from `left` to `width`, honouring
/// `"\n"` as a break, and advances `y`.
#[allow(clippy::too_many_arguments)]
fn push_wrapped(
    lines: &mut Vec<LineBox>,
    y: &mut f32,
    fonts: &FontSet,
    spans: &[(String, Style)],
    ink: Ink,
    face: Face,
    size: f32,
    row: f32,
    left: f32,
    width: f32,
    lead: Lead,
) {
    let row = row.max(size * 1.2);
    let baseline = row / 2.0 + cap_height(fonts.face(Face::Body), size) / 2.0;
    let mut current: Vec<Run> = Vec::new();
    let mut x = left;
    let mut first = true;
    let mut lead = Some(lead);

    let mut finish = |current: &mut Vec<Run>, y: &mut f32, lead: &mut Option<Lead>| {
        lines.push(LineBox {
            top: *y,
            height: row,
            baseline,
            lead: lead.take().unwrap_or(Lead::None),
            runs: std::mem::take(current),
        });
        *y += row;
    };

    // A newline anywhere in a span is a line break (a Simple note's text, or
    // markdown-it's `breaks: true`).
    let pieces: Vec<(String, Style)> = spans
        .iter()
        .flat_map(|(text, style)| {
            let mut parts = Vec::new();
            for (i, part) in text.split('\n').enumerate() {
                if i > 0 {
                    parts.push(("\n".to_string(), *style));
                }
                if !part.is_empty() {
                    parts.push((part.to_string(), *style));
                }
            }
            parts
        })
        .collect();
    for (text, style) in &pieces {
        if text == "\n" {
            finish(&mut current, y, &mut lead);
            x = left;
            first = false;
            continue;
        }
        let run_face = face_for(face, *style);
        let font = fonts.face(run_face);
        let run_size = if style.code { size * 0.88 } else { size };
        // Words with the space after each kept on them.
        for word in split_words(text) {
            let w = measure(&word, font, run_size);
            if x + w > width && x > left && !word.trim().is_empty() {
                finish(&mut current, y, &mut lead);
                x = left;
            }
            let word = if x == left {
                word.trim_start().to_string()
            } else {
                word
            };
            if word.is_empty() {
                continue;
            }
            let mut w = measure(&word, font, run_size);
            let mut word = word;
            // A word longer than the line is cut and ellipsised: a peek is
            // read at a glance, and a pasted URL should not take five lines.
            if w > width - left {
                word = ellipsise(&word, width - left, font, run_size);
                w = measure(&word, font, run_size);
            }
            match current.last_mut() {
                Some(last)
                    if last.style == *style
                        && last.face == run_face
                        && (last.x + last.width - x).abs() < 0.01 =>
                {
                    last.text.push_str(&word);
                    last.width += w;
                }
                _ => current.push(Run {
                    text: word,
                    x,
                    width: w,
                    face: run_face,
                    size: run_size,
                    style: *style,
                    ink,
                }),
            }
            x += w;
        }
        first = false;
    }
    let _ = first;
    if !current.is_empty() || lead.is_some() {
        finish(&mut current, y, &mut lead);
    }
}

/// Splits text into words, each keeping the spaces that follow it.
fn split_words(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut in_space = false;
    for ch in text.chars() {
        if ch == ' ' {
            in_space = true;
            word.push(ch);
        } else {
            if in_space {
                words.push(std::mem::take(&mut word));
                in_space = false;
            }
            word.push(ch);
        }
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

fn ellipsise(text: &str, width: f32, font: &Font, size: f32) -> String {
    let budget = width - font.advance(ELLIPSIS, size);
    let mut out = String::new();
    let mut used = 0.0;
    for ch in text.chars() {
        let w = font.advance(ch, size);
        if used + w > budget {
            break;
        }
        used += w;
        out.push(ch);
    }
    // "review…", never "review …", nor half an emoji sequence before it.
    trim_partial_emoji(&mut out);
    out.push(ELLIPSIS);
    out
}

/// Which side of its square a peek opens on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    /// The peek is left of the square (the drawing's case), tail on its right.
    Left,
    Right,
}

/// Where a peek of `width` × `height` goes beside `square`, inside
/// `work_area`: on the left as drawn, or the right when the left has no room.
pub fn place_peek(
    square: Rect,
    work_area: Rect,
    width: f32,
    height: f32,
    scale: f32,
) -> (Rect, Side) {
    let gap = (size::GAP * scale).round() as i32;
    let (w, h) = (width.ceil() as i32, height.ceil() as i32);
    let left_x = square.x - gap - w;
    let (x, side) = if left_x >= work_area.x || square.right() + gap + w > work_area.right() {
        (left_x.max(work_area.x), Side::Left)
    } else {
        (square.right() + gap, Side::Right)
    };
    let mut y = square.y - (size::ABOVE * scale).round() as i32;
    y = y.min(work_area.bottom() - h).max(work_area.y);
    (Rect::new(x, y, w, h), side)
}

/// A peek to draw: its layout, where it goes and whose paper it is.
pub struct PeekPlacement<'a> {
    pub layout: &'a PeekLayout,
    pub paper: Color,
    pub rect: Rect,
    pub side: Side,
    /// The square it belongs to, which the tail points at.
    pub square: Rect,
}

/// Draws a laid-out peek.
pub fn paint_peek(
    canvas: &mut Canvas,
    origin: (i32, i32),
    peek: &PeekPlacement,
    clay: &Clay,
    fonts: &FontSet,
) {
    let layout = peek.layout;
    let s = layout.scale;
    let paper = peek.paper;
    let x0 = (peek.rect.x - origin.0) as f32;
    let y0 = (peek.rect.y - origin.1) as f32;
    let (w, h) = (peek.rect.width as f32, peek.rect.height as f32);
    let r = size::RADIUS * s;
    let band_h = size::BAND * s;
    let footer_h = size::FOOTER * s;
    let strip = paper_strip(paper);

    // Shadow: HoverPeek's drop-shadow(0 18px 30px / 0.35), softened.
    canvas.fill_soft_rect(
        Bounds::new(x0, y0 + 8.0 * s, w, h),
        r,
        24.0 * s,
        Color::rgba(0, 0, 0, 72),
    );

    // The tail, in the band's colour, toward the square.
    let tail = size::TAIL * s;
    let tail_x = match peek.side {
        Side::Left => x0 + w,
        Side::Right => x0,
    };
    let tail_y = y0 + size::TAIL_Y * s;
    diamond(canvas, (tail_x, tail_y), tail * 0.72, strip);

    // Footer colour first (the whole card), then the paper and band over it,
    // so the rounded corners at both ends come out right.
    canvas.fill_rounded_rect(Bounds::new(x0, y0, w, h), r, clay.button);
    canvas.fill_rounded_rect(Bounds::new(x0, y0, w, h - footer_h + r), r, paper);
    canvas.fill_rounded_rect(Bounds::new(x0, y0 + h - footer_h, w, r), 0.0, clay.button);
    canvas.fill_rounded_rect(Bounds::new(x0, y0, w, band_h), r, strip);
    canvas.fill_rounded_rect(Bounds::new(x0, y0 + band_h - r, w, r), 0.0, strip);

    // Band: icon, then the parts with bullets between.
    let band_font = fonts.face(Face::Body);
    let band_size = size::BAND_TEXT * s;
    let band_ink = paper_ink_at(paper, InkStep::Label);
    let band_base = y0 + band_h / 2.0 + cap_height(band_font, band_size) / 2.0;
    let mut x = x0 + band_inset(s);
    for (i, part) in layout.band.iter().enumerate() {
        if i > 0 {
            x += size::BAND_GAP * s;
            let dot = 3.0 * s;
            canvas.fill_rounded_rect(
                Bounds::new(x, y0 + band_h / 2.0 - dot / 2.0, dot, dot),
                dot / 2.0,
                band_ink,
            );
            x += dot + size::BAND_GAP * s;
        }
        if part.icon == Some(BandIcon::Desktop) {
            monitor_icon(canvas, (x, y0 + band_h / 2.0), s, band_ink);
            x += 17.0 * s;
        }
        x = draw_run(
            canvas,
            &part.text,
            x,
            band_base.round(),
            band_font,
            band_size,
            band_ink,
            0.0,
        );
    }

    // Title.
    let title_font = fonts.face(Face::Display);
    let title_size = size::TITLE * s;
    let pad = size::PAD_X * s;
    let title_base = y0 + band_h + size::TITLE_TOP * s + cap_height(title_font, title_size);
    let title_ink = paper_ink_at(paper, InkStep::Title);
    for (i, line) in layout.title.iter().enumerate() {
        // Already fitted to this width by the layout.
        draw_run(
            canvas,
            line,
            x0 + pad,
            (title_base + i as f32 * size::TITLE_LINE * s).round(),
            title_font,
            title_size,
            title_ink,
            0.0,
        );
    }

    // The picture strip.
    for (i, tile) in layout.strip.iter().enumerate() {
        let at = layout.tile(i);
        let (tx, ty) = ((x0 + at.x).round(), (y0 + at.y).round());
        let bounds = Bounds::new(tx, ty, at.width.round(), at.height.round());
        let radius = size::TILE_RADIUS * s;
        match &tile.thumb {
            Some(thumb) => canvas.composite(thumb, tx as i32, ty as i32, 1.0),
            None => canvas.fill_rounded_rect(bounds, radius, strip),
        }
        let last = i + 1 == layout.strip.len();
        if let (true, Some(label)) = (last, layout.more_label()) {
            canvas.fill_rounded_rect(bounds, radius, Color::rgba(0, 0, 0, size::MORE_DIM));
            let size = size::MORE_TEXT * s;
            let lw = measure(&label, title_font, size);
            draw_run(
                canvas,
                &label,
                (tx + (bounds.width - lw) / 2.0).round(),
                (ty + bounds.height / 2.0 + cap_height(title_font, size) / 2.0).round(),
                title_font,
                size,
                Color::rgba(255, 255, 255, 255),
                0.0,
            );
        }
    }

    // Content, clipped to what is shown.
    let top = y0 + layout.content_top();
    let shown = layout.shown_height;
    let left = x0 + pad;
    paint_lines(
        canvas,
        &layout.lines,
        (left, top),
        shown,
        w - pad * 2.0,
        paper,
        fonts,
        s,
        size::BODY * s,
    );
    if layout.overflows() {
        // More below: the paper fades over the last lines, as HoverPeek's does.
        let fade = size::FADE * s;
        let bottom = top + shown;
        let steps = fade.ceil() as i32;
        for i in 0..steps {
            let t = (i as f32 + 1.0) / steps as f32;
            canvas.fill_rounded_rect(
                Bounds::new(x0, bottom - fade + i as f32, w, 1.0),
                0.0,
                paper.with_opacity(t * t),
            );
        }
    }

    // Summary.
    let mut y = top + shown;
    if !layout.summary.is_empty() {
        y += size::SUMMARY_DROP * s;
        let font = fonts.face(Face::Body);
        let size = size::SUMMARY * s;
        let text = fit(&layout.summary, w - pad * 2.0, font, size);
        draw_run(
            canvas,
            &text,
            x0 + pad,
            y.round(),
            font,
            size,
            paper_ink_at(paper, InkStep::Label),
            0.0,
        );
    }
    // Footer.
    let font = fonts.face(Face::Body);
    let size = size::FOOTER_TEXT * s;
    let fy = y0 + h - footer_h;
    let base = (fy + footer_h / 2.0 + cap_height(font, size) / 2.0).round();
    let fpad = size::FOOTER_PAD * s;
    draw_run(
        canvas,
        footer_hint(layout.locked),
        x0 + fpad,
        base,
        font,
        size,
        clay.ink_muted,
        0.0,
    );
    let right = "Drag to move";
    let rw = measure(right, font, size);
    draw_run(
        canvas,
        right,
        x0 + w - fpad - rw,
        base,
        font,
        size,
        clay.ink_muted,
        0.0,
    );
}

/// Draws laid-out content lines from (`left`, `top`), down to `shown` px of
/// them, `inner` wide, on `paper`, at `body` px (the peek's and an
/// open card's).
#[allow(clippy::too_many_arguments)]
pub(super) fn paint_lines(
    canvas: &mut Canvas,
    lines: &[LineBox],
    (left, top): (f32, f32),
    shown: f32,
    inner: f32,
    paper: Color,
    fonts: &FontSet,
    s: f32,
    body: f32,
) {
    let ink_of = |ink: Ink| match ink {
        Ink::Title => paper_ink_at(paper, InkStep::Title),
        Ink::Body => paper_ink_at(paper, InkStep::Body),
        Ink::Label => paper_ink_at(paper, InkStep::Label),
    };
    for line in lines {
        if line.top >= shown {
            break;
        }
        let ly = top + line.top;
        let base = (ly + line.baseline).round();
        match &line.lead {
            Lead::None => {}
            Lead::Marker { text, x } => {
                draw_run(
                    canvas,
                    text,
                    left + x,
                    base,
                    fonts.face(Face::Body),
                    body,
                    paper_ink_at(paper, InkStep::Body),
                    0.0,
                );
            }
            Lead::Box { x, done } => {
                let b = size::BOX * s;
                let bx = left + x;
                let by = ly + (line.height - b) / 2.0;
                let ink = paper_ink_at(paper, InkStep::Title);
                if *done {
                    canvas.fill_rounded_rect(
                        Bounds::new(bx, by, b, b),
                        2.0 * s,
                        ink.with_opacity(0.55),
                    );
                } else {
                    canvas.fill_rounded_rect(Bounds::new(bx, by, b, b), 2.4 * s, ink);
                    canvas.fill_rounded_rect(
                        Bounds::new(bx, by, b, b).inset(1.4 * s),
                        1.2 * s,
                        paper,
                    );
                }
            }
            Lead::QuoteBar { x } => {
                canvas.fill_rounded_rect(
                    Bounds::new(left + x, ly + 2.0 * s, 3.0 * s, line.height - 4.0 * s),
                    0.0,
                    paper_ink_at(paper, InkStep::Rule),
                );
            }
            Lead::CodeTint => {
                canvas.fill_rounded_rect(
                    Bounds::new(left, ly, inner, line.height),
                    0.0,
                    tint_ink(paper).with_opacity(0.08),
                );
            }
            Lead::Rule => {
                let ry = ly + line.height / 2.0;
                let mut dx = 0.0;
                let rule = paper_ink_at(paper, InkStep::Underline);
                while dx < inner {
                    canvas.fill_rounded_rect(
                        Bounds::new(left + dx, ry, (4.0 * s).min(inner - dx), s.max(1.0)),
                        0.0,
                        rule,
                    );
                    dx += 7.0 * s;
                }
            }
        }
        for run in &line.runs {
            let font = fonts.face(run.face);
            let ink = ink_of(run.ink);
            let ink = if run.style.bold || run.style.code || run.style.link {
                // `strong`, `code`, links: the title ink (`--lp-title`).
                paper_ink_at(paper, InkStep::Title)
            } else {
                ink
            };
            let rx = left + run.x;
            if run.style.highlight || run.style.code {
                let tint = if run.style.highlight { 0.16 } else { 0.09 };
                let cap = cap_height(font, run.size);
                canvas.fill_rounded_rect(
                    Bounds::new(
                        rx - 2.0 * s,
                        base - cap - 3.0 * s,
                        run.width + 4.0 * s,
                        cap + 7.0 * s,
                    ),
                    3.0 * s,
                    tint_ink(paper).with_opacity(tint),
                );
            }
            let slant = if run.style.italic { ITALIC_SLANT } else { 0.0 };
            draw_run(
                canvas,
                run.text.trim_end(),
                rx,
                base,
                font,
                run.size,
                ink,
                slant,
            );
            let text_w = measure(run.text.trim_end(), font, run.size);
            let thick = (s * 1.1).max(1.0);
            if run.style.strike {
                let mid = base - cap_height(font, run.size) * 0.42;
                canvas.fill_rounded_rect(Bounds::new(rx, mid, text_w, thick), 0.0, ink);
            }
            if run.style.link {
                canvas.fill_rounded_rect(
                    Bounds::new(rx, base + 2.5 * s, text_w, thick),
                    0.0,
                    paper_ink_at(paper, InkStep::Label),
                );
            }
        }
    }
}

/// What a highlight or a code tint is made of: the paper's ink, which darkens
/// a light paper — and black on a dark one (Ink paper, light ink), where the
/// ink would lighten the ground under light text and lose contrast (measured:
/// 3.66:1 for a highlight, 4.17:1 for code; with black, both clear AA).
pub fn tint_ink(paper: Color) -> Color {
    let ink = paper_ink_at(paper, InkStep::Title);
    if ink.relative_luminance() > paper.relative_luminance() {
        Color::rgb(0, 0, 0)
    } else {
        ink
    }
}

/// A title as the peek sets it: one line if it fits; otherwise
/// broken after the last word that fits (or, for one word too long, after
/// the last character), the rest on a second line cut with an ellipsis.
/// One pass, so a hostile title costs no more than its length.
fn title_lines(title: &str, width: f32, font: &Font, size: f32) -> Vec<String> {
    let title = title.trim();
    if measure(title, font, size) <= width {
        return vec![title.to_string()];
    }
    let mut used = 0.0;
    let mut last_space = None;
    let mut last_char = 0;
    for (at, ch) in title.char_indices() {
        if ch == ' ' && at > 0 {
            last_space = Some(at);
        }
        used += font.advance(ch, size);
        if used > width {
            break;
        }
        last_char = at + ch.len_utf8();
    }
    // At least one character on the first line, whatever its width.
    let first_char = title.chars().next().map_or(0, char::len_utf8);
    let end = last_space.unwrap_or(last_char.max(first_char));
    let (first, rest) = title.split_at(end);
    let mut first = first.to_string();
    trim_partial_emoji(&mut first);
    vec![first, fit(rest.trim_start(), width, font, size)]
}

/// `text`, cut with an ellipsis if it is wider than `width`.
pub(super) fn fit(text: &str, width: f32, font: &Font, size: f32) -> String {
    if measure(text, font, size) <= width {
        text.to_string()
    } else {
        ellipsise(text, width, font, size)
    }
}

/// A filled diamond (a square turned 45°) centred on `c`, `r` from centre to
/// tip — the peek's tail.
fn diamond(canvas: &mut Canvas, (cx, cy): (f32, f32), r: f32, color: Color) {
    let x0 = (cx - r - 1.0).floor() as i32;
    let x1 = (cx + r + 1.0).ceil() as i32;
    let y0 = (cy - r - 1.0).floor() as i32;
    let y1 = (cy + r + 1.0).ceil() as i32;
    let premul = |c: Color| {
        let a = c.a as u32;
        let m = |v: u8| (v as u32 * a + 127) / 255;
        (a << 24) | (m(c.r) << 16) | (m(c.g) << 8) | m(c.b)
    };
    let p = premul(color);
    for y in y0..y1 {
        for x in x0..x1 {
            let d = ((x as f32 + 0.5 - cx).abs() + (y as f32 + 0.5 - cy).abs() - r)
                / std::f32::consts::SQRT_2;
            canvas.blend(x, y, p, (0.5 - d).clamp(0.0, 1.0));
        }
    }
}

/// A small monitor: a rounded screen outline on a stand.
pub(super) fn monitor_icon(canvas: &mut Canvas, (x, cy): (f32, f32), s: f32, ink: Color) {
    let (w, h) = (12.0 * s, 8.5 * s);
    let top = cy - h / 2.0 - 1.5 * s;
    let stroke = 1.2 * s;
    // The screen as four strokes: a fill can't be hollowed on a sheet that is
    // transparent behind it.
    let (l, r, t, b) = (x, x + w, top, top + h);
    canvas.fill_capsule((l, t), (r, t), stroke, ink);
    canvas.fill_capsule((r, t), (r, b), stroke, ink);
    canvas.fill_capsule((r, b), (l, b), stroke, ink);
    canvas.fill_capsule((l, b), (l, t), stroke, ink);
    let mid = x + w / 2.0;
    canvas.fill_capsule((mid, top + h), (mid, top + h + 2.2 * s), stroke, ink);
    canvas.fill_capsule(
        (mid - 2.6 * s, top + h + 2.4 * s),
        (mid + 2.6 * s, top + h + 2.4 * s),
        stroke,
        ink,
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appearance::{ResolvedTheme, Typeface};

    fn fonts() -> Option<FontSet> {
        FontSet::load(Typeface::Comfortaa, None).ok()
    }

    fn groceries() -> PeekSource {
        PeekSource {
            band: vec![
                BandPart {
                    icon: Some(BandIcon::Desktop),
                    text: "Kept on desktop".into(),
                },
                BandPart {
                    icon: None,
                    text: "Today, 6:30 pm".into(),
                },
            ],
            title: "Groceries".into(),
            content: PeekContent::Simple {
                body: String::new(),
                checklist: ["Milk", "Bread", "Eggs", "Coffee"]
                    .iter()
                    .enumerate()
                    .map(|(i, t)| PeekItem {
                        text: (*t).into(),
                        done: i < 2,
                        depth: 0,
                    })
                    .collect(),
            },
            summary: "2 of 4 left \u{b7} #home".into(),
            pictures: Vec::new(),
        }
    }

    /// A full band cut its reminder's time ("Today, 2:01 p…"). The
    /// time stays whole and the band fits; the place gives way first.
    #[test]
    fn a_full_band_keeps_the_reminders_time_whole() {
        let Some(fonts) = fonts() else { return };
        let part = |icon, text: &str| BandPart {
            icon,
            text: text.into(),
        };
        let bands = [
            vec![
                part(None, "Attached to Visual Studio Code"),
                part(None, "Today, 2:01 pm"),
            ],
            vec![
                part(Some(BandIcon::Desktop), "Kept on desktop"),
                part(None, "Pinned"),
                part(None, "Wed 14 Oct 2027, 12:30 pm"),
            ],
        ];
        for scale in [1.0, 1.5] {
            for band in &bands {
                let source = PeekSource {
                    band: band.clone(),
                    ..groceries()
                };
                let layout = layout_peek(&source, &fonts, scale);
                let time = band.last().unwrap();
                assert_eq!(
                    layout.band.last(),
                    Some(time),
                    "at {scale}: {:?}",
                    layout.band
                );
                let metrics = band_metrics(&fonts, scale);
                assert!(
                    metrics.width(&layout.band) <= layout.width - band_inset(scale) * 2.0,
                    "at {scale}: {:?}",
                    layout.band
                );
            }
        }
    }

    #[test]
    fn a_place_with_an_icon_is_whole_or_just_its_icon() {
        // "Kept on d… • Pinned • Today, 6:55 pm". Where the words
        // don't fit whole, the screen icon says it alone.
        let Some(fonts) = fonts() else { return };
        let part = |icon, text: &str| BandPart {
            icon,
            text: text.into(),
        };
        let band = vec![
            part(Some(BandIcon::Desktop), "Kept on desktop"),
            part(None, "Pinned"),
            part(None, "Today, 6:55 pm"),
        ];
        for scale in [1.0, 1.5] {
            let source = PeekSource {
                band: band.clone(),
                ..groceries()
            };
            let layout = layout_peek(&source, &fonts, scale);
            let first = &layout.band[0];
            assert_eq!(first.icon, Some(BandIcon::Desktop), "at {scale}");
            assert!(
                first.text.is_empty() || first.text == "Kept on desktop",
                "at {scale}: {:?}",
                first.text
            );
        }
    }

    #[test]
    fn a_band_that_fits_is_left_as_it_is() {
        let Some(fonts) = fonts() else { return };
        let layout = layout_peek(&groceries(), &fonts, 1.0);
        assert_eq!(layout.band, groceries().band);
    }

    #[test]
    fn the_drawings_peek_measures_as_drawn() {
        let Some(fonts) = fonts() else { return };
        let layout = layout_peek(&groceries(), &fonts, 1.0);
        assert_eq!(layout.width, 280.0);
        // The drawing's Groceries peek is 335 tall ÷ 1.5625 = 214.
        assert!(
            (layout.height - 214.0).abs() <= 6.0,
            "height {}",
            layout.height
        );
        assert_eq!(layout.lines.len(), 4, "one row per item");
        assert_eq!(layout.lines[1].top - layout.lines[0].top, 20.0);
    }

    #[test]
    #[ignore = "writes images for a person to compare with the drawings"]
    fn snapshot_locked_peek() {
        let Some(fonts) = fonts() else { return };
        let mut source = groceries();
        source.title = "Bank details".into();
        source.content = PeekContent::Locked;
        source.summary = String::new();
        let layout = layout_peek(&source, &fonts, 1.0);
        let paper = Color::parse_hex("#C3B7AC").unwrap();
        let square = Rect::new(380, 40, 56, 56);
        let (rect, side) = place_peek(
            square,
            Rect::new(0, 0, 460, 260),
            layout.width,
            layout.height,
            1.0,
        );
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let mut canvas = Canvas::new(460, 260);
            paint_peek(
                &mut canvas,
                (0, 0),
                &PeekPlacement {
                    layout: &layout,
                    paper,
                    rect,
                    side,
                    square,
                },
                &Clay::for_theme(theme),
                &fonts,
            );
            crate::paint::snapshot::write_bmp(
                &canvas,
                (0xdc, 0xdc, 0xe6),
                &format!(
                    "peek-locked-{}-painter",
                    format!("{theme:?}").to_lowercase()
                ),
            );
        }
    }

    #[test]
    fn a_locked_note_shows_only_that_it_is_locked() {
        let Some(fonts) = fonts() else { return };
        let mut source = groceries();
        source.content = PeekContent::Locked;
        let layout = layout_peek(&source, &fonts, 1.0);
        let texts = layout.texts();
        assert!(texts.contains(&"Locked".to_string()));
        assert!(!texts
            .iter()
            .any(|t| t.contains("Milk") || t.contains("2 of 4")));
    }

    #[test]
    fn a_locked_peek_says_a_click_unlocks_it() {
        // It said "Click to edit", and a click asks for the PIN.
        assert_eq!(footer_hint(true), "Click to unlock");
        assert_eq!(footer_hint(false), "Click to edit");
    }

    #[test]
    fn complex_notes_lay_out_headings_lists_tasks_and_styles() {
        let Some(fonts) = fonts() else { return };
        let source = PeekSource {
            title: "Plan".into(),
            content: PeekContent::Complex {
                markdown: "# Trip\nPack **light** and *early*\n\n- tickets\n- ==passport==\n\n1. book\n2. go\n\n- [x] done\n- [ ] todo".into(),
            },
            ..PeekSource::default()
        };
        let layout = layout_peek(&source, &fonts, 1.0);
        let texts = layout.texts().join("|");
        for word in [
            "Trip", "light", "early", "tickets", "passport", "1.", "2.", "\u{2022}", "todo",
        ] {
            assert!(texts.contains(word), "{word} missing from {texts}");
        }
        let heading = &layout.lines[0].runs[0];
        assert_eq!(heading.face, Face::DisplaySemibold);
        assert!(layout
            .lines
            .iter()
            .flat_map(|l| &l.runs)
            .any(|r| r.text.contains("light") && r.face == Face::BodyBold));
        assert!(layout
            .lines
            .iter()
            .any(|l| matches!(l.lead, Lead::Box { done: true, .. })));
    }

    #[test]
    fn a_long_note_is_cut_off_and_faded_rather_than_grown_without_end() {
        let Some(fonts) = fonts() else { return };
        let mut source = groceries();
        source.content = PeekContent::Simple {
            body: (0..60)
                .map(|i| format!("line {i}"))
                .collect::<Vec<_>>()
                .join("\n"),
            checklist: vec![],
        };
        let layout = layout_peek(&source, &fonts, 1.0);
        assert!(layout.overflows());
        assert!(layout.height < 450.0, "height {}", layout.height);
    }

    #[test]
    fn text_wraps_inside_the_peek() {
        let Some(fonts) = fonts() else { return };
        let mut source = groceries();
        source.content = PeekContent::Simple {
            body: "a sentence long enough that it cannot possibly fit on one line of a peek this narrow".into(),
            checklist: vec![],
        };
        let layout = layout_peek(&source, &fonts, 1.0);
        assert!(layout.lines.len() >= 2);
        for line in &layout.lines {
            for run in &line.runs {
                assert!(run.x + run.width <= 250.0 + 1.0, "{run:?}");
            }
        }
    }

    #[test]
    fn a_peek_opens_left_of_its_square_and_flips_right_at_the_edge() {
        let work = Rect::new(0, 0, 1920, 1032);
        let (rect, side) = place_peek(Rect::new(1000, 200, 56, 56), work, 280.0, 214.0, 1.0);
        assert_eq!(side, Side::Left);
        assert_eq!(rect, Rect::new(1000 - 30 - 280, 190, 280, 214));

        let (rect, side) = place_peek(Rect::new(40, 200, 56, 56), work, 280.0, 214.0, 1.0);
        assert_eq!(side, Side::Right);
        assert_eq!(rect.x, 96 + 30);

        let (rect, _) = place_peek(Rect::new(1000, 950, 56, 56), work, 280.0, 214.0, 1.0);
        assert_eq!(rect.bottom(), 1032, "kept inside the work area");
    }

    #[test]
    fn painting_a_peek_draws_its_band_paper_and_footer() {
        let Some(fonts) = fonts() else { return };
        let layout = layout_peek(&groceries(), &fonts, 1.0);
        let paper = Color::parse_hex("#E8C86A").unwrap();
        let square = Rect::new(400, 30, 56, 56);
        let (rect, side) = place_peek(
            square,
            Rect::new(0, 0, 480, 400),
            layout.width,
            layout.height,
            1.0,
        );
        let mut canvas = Canvas::new(480, 400);
        let clay = Clay::for_theme(ResolvedTheme::Dark);
        paint_peek(
            &mut canvas,
            (0, 0),
            &PeekPlacement {
                layout: &layout,
                paper,
                rect,
                side,
                square,
            },
            &clay,
            &fonts,
        );
        let rgb = |x: i32, y: i32| {
            let p = canvas.pixel_at(x as u32, y as u32);
            ((p >> 16) as u8, (p >> 8) as u8, p as u8)
        };
        let mid = rect.x + 140;
        assert_eq!(
            rgb(rect.right() - 4, rect.y + 120),
            (0xE8, 0xC8, 0x6A),
            "paper"
        );
        assert_eq!(rgb(mid, rect.bottom() - 3), (0x3a, 0x31, 0x32), "footer");
        let strip = paper_strip(paper);
        assert_eq!(
            rgb(rect.right() - 4, rect.y + 4),
            (strip.r, strip.g, strip.b),
            "band"
        );

        crate::paint::snapshot::write_bmp(&canvas, (0xdc, 0xdc, 0xe6), "peek-groceries");
    }

    /// An emoji in a peek's title or lines is
    /// drawn in colour, as its square's is, not as a box.
    #[cfg(windows)]
    #[test]
    fn an_emoji_in_a_peeks_title_and_lines_is_drawn_in_colour() {
        let Some(fonts) = fonts() else { return };
        let mut source = groceries();
        source.title = "Gifts 💙 for the team".into();
        if let PeekContent::Simple { checklist, .. } = &mut source.content {
            checklist[2].text = "Wrap the 🎁 tonight".into();
            checklist[3].text = "Thank you 👍🏽 card ❤\u{FE0F}".into();
        }
        for scale in [1.0, 1.5] {
            let layout = layout_peek(&source, &fonts, scale);
            let paper = Color::parse_hex("#E8C86A").unwrap();
            let (w, h) = (
                layout.width.ceil() as u32 + 20,
                layout.height.ceil() as u32 + 20,
            );
            let rect = Rect::new(10, 10, layout.width as i32, layout.height as i32);
            let mut canvas = Canvas::new(w, h);
            let clay = Clay::for_theme(ResolvedTheme::Dark);
            paint_peek(
                &mut canvas,
                (0, 0),
                &PeekPlacement {
                    layout: &layout,
                    paper,
                    rect,
                    side: Side::Left,
                    square: Rect::new(w as i32 + 30, 10, 56, 56),
                },
                &clay,
                &fonts,
            );
            // The paper is yellow and the ink near black: only the heart is blue.
            let blue = canvas.pixels().iter().any(|p| {
                let (a, r, g, b) = (p >> 24, (p >> 16) & 0xFF, (p >> 8) & 0xFF, p & 0xFF);
                a == 0xFF && b > r + 60 && b > g + 30
            });
            assert!(blue, "the blue heart is drawn at {scale}");
            if scale > 1.0 {
                crate::paint::snapshot::write_bmp(&canvas, (0xdc, 0xdc, 0xe6), "peek-emoji");
            }
        }
    }

    fn trip_photos(count: usize) -> PeekSource {
        PeekSource {
            band: vec![BandPart {
                icon: Some(BandIcon::Desktop),
                text: "Kept on desktop".into(),
            }],
            title: "Trip photos to sort".into(),
            content: PeekContent::default(),
            summary: format!("{count} pictures"),
            pictures: (0..count)
                .map(|i| Picture {
                    path: format!("{i}.png").into(),
                    width: 1600,
                    height: 900,
                })
                .collect(),
        }
    }

    #[test]
    fn a_long_title_takes_two_lines_then_the_ellipsis() {
        // "Q4 planning — roadmap, hiri…" said
        // too little of the note.
        let Some(fonts) = fonts() else { return };
        let title_font = fonts.face(Face::Display);
        for scale in [1.0, 1.5] {
            let short = layout_peek(&groceries(), &fonts, scale);
            assert_eq!(short.title, ["Groceries"], "a short title is one line");
            let source = PeekSource {
                title:
                    "Q4 planning \u{2014} roadmap, hiring and the budget review we keep postponing"
                        .into(),
                ..groceries()
            };
            let long = layout_peek(&source, &fonts, scale);
            assert_eq!(long.title.len(), 2, "at {scale}: {:?}", long.title);
            assert!(long.title[0].starts_with("Q4 planning"), "{:?}", long.title);
            assert!(!long.title[0].ends_with(ELLIPSIS), "{:?}", long.title);
            assert!(long.title[1].ends_with(ELLIPSIS), "{:?}", long.title);
            let inner = long.width - size::PAD_X * scale * 2.0;
            for line in &long.title {
                assert!(
                    measure(line, title_font, size::TITLE * scale) <= inner,
                    "at {scale}: {line:?} is wider than the peek"
                );
            }
            let grown = long.height - short.height;
            assert!(
                (grown - size::TITLE_LINE * scale).abs() <= 1.0,
                "at {scale}: grew {grown}"
            );
        }
    }

    #[test]
    fn a_cut_leaves_no_space_before_its_ellipsis() {
        // Seen live on U-012's second line: "hiring and the budget review …".
        let Some(fonts) = fonts() else { return };
        let font = fonts.face(Face::Display);
        let width = measure("planning review ", font, 18.0) + font.advance(ELLIPSIS, 18.0) + 1.0;
        assert_eq!(
            fit("planning review postponed", width, font, 18.0),
            "planning review\u{2026}"
        );
    }

    #[test]
    fn a_word_too_long_for_a_line_is_broken_inside_it() {
        let Some(fonts) = fonts() else { return };
        let source = PeekSource {
            title: "x".repeat(400),
            ..groceries()
        };
        let layout = layout_peek(&source, &fonts, 1.0);
        assert_eq!(layout.title.len(), 2, "{:?}", layout.title);
        assert!(layout.title[0].len() > 5, "{:?}", layout.title);
        assert!(layout.title[1].ends_with(ELLIPSIS), "{:?}", layout.title);
    }

    #[test]
    fn a_note_of_pictures_peeks_as_its_first_three_then_the_rest_counted() {
        // "6 pictures" showed none of them.
        let Some(fonts) = fonts() else { return };
        for scale in [1.0, 1.5] {
            let none = layout_peek(&trip_photos(0), &fonts, scale);
            assert!(none.strip.is_empty());
            let six = layout_peek(&trip_photos(6), &fonts, scale);
            assert_eq!(six.strip.len(), 3, "at {scale}");
            assert_eq!(six.more, 3, "at {scale}");
            assert!(six.texts().contains(&"+3".to_string()), "{:?}", six.texts());
            assert!(
                six.height - none.height >= size::TILE_H * scale,
                "at {scale}: {} then {}",
                none.height,
                six.height
            );
            let two = layout_peek(&trip_photos(2), &fonts, scale);
            assert_eq!(two.strip.len(), 2, "at {scale}");
            assert_eq!(two.more, 0, "at {scale}");
            assert!(!two.texts().iter().any(|t| t.starts_with('+')));
            assert_eq!(
                two.height, six.height,
                "at {scale}: the strip is one height"
            );
            // Three tiles fill the peek's inner width, side by side.
            let (first, last) = (six.tile(0), six.tile(2));
            assert!((first.x - size::PAD_X * scale).abs() < 0.01);
            let right = last.x + last.width;
            assert!((right - (six.width - size::PAD_X * scale)).abs() <= 1.0);
        }
    }

    #[test]
    fn a_locked_note_shows_no_pictures() {
        let Some(fonts) = fonts() else { return };
        let mut source = trip_photos(6);
        source.content = PeekContent::Locked;
        let layout = layout_peek(&source, &fonts, 1.0);
        assert!(layout.strip.is_empty());
        assert_eq!(layout.more, 0);
    }

    #[test]
    fn each_tile_is_asked_for_at_its_drawn_size() {
        let Some(fonts) = fonts() else { return };
        let mut asked = Vec::new();
        let _ = layout_peek(&trip_photos(6), &fonts, 1.5).with_thumbs(|picture, w, h| {
            asked.push((picture.path.to_string_lossy().into_owned(), w, h));
            None
        });
        let (w, h) = (
            ((size::WIDTH - size::PAD_X * 2.0 - size::TILE_GAP * 2.0) / 3.0 * 1.5).round() as u32,
            (size::TILE_H * 1.5).round() as u32,
        );
        assert_eq!(
            asked,
            [
                ("0.png".to_string(), w, h),
                ("1.png".to_string(), w, h),
                ("2.png".to_string(), w, h)
            ]
        );
    }

    #[test]
    fn painting_the_strip_shows_three_pictures_the_last_dimmed_under_its_count() {
        let Some(fonts) = fonts() else { return };
        let red = 0xffd0_2020u32;
        let layout = layout_peek(&trip_photos(6), &fonts, 1.0).with_thumbs(|_, w, h| {
            Some(Arc::new(Canvas::from_pixels(
                w,
                h,
                vec![red; (w * h) as usize],
            )))
        });
        let paper = Color::parse_hex("#9FB5C4").unwrap();
        let square = Rect::new(400, 30, 56, 56);
        let (rect, side) = place_peek(
            square,
            Rect::new(0, 0, 480, 400),
            layout.width,
            layout.height,
            1.0,
        );
        let mut canvas = Canvas::new(480, 400);
        paint_peek(
            &mut canvas,
            (0, 0),
            &PeekPlacement {
                layout: &layout,
                paper,
                rect,
                side,
                square,
            },
            &Clay::for_theme(ResolvedTheme::Dark),
            &fonts,
        );
        let rgb = |x: f32, y: f32| {
            let p = canvas.pixel_at((rect.x as f32 + x) as u32, (rect.y as f32 + y) as u32);
            ((p >> 16) as u8, (p >> 8) as u8, p as u8)
        };
        for i in 0..2 {
            let tile = layout.tile(i);
            let centre = rgb(tile.x + tile.width / 2.0, tile.y + tile.height / 2.0);
            assert_eq!(centre, (0xd0, 0x20, 0x20), "picture {i}");
        }
        // The third, dimmed under "+3": darker, still the picture's colour.
        let tile = layout.tile(2);
        let (r, g, b) = rgb(tile.x + 4.0, tile.y + tile.height / 2.0);
        assert!(r < 0x80 && r > g && r > b, "dimmed: {:?}", (r, g, b));
        // The paper between the tiles is the paper.
        let between = layout.tile(1).x - size::TILE_GAP / 2.0;
        assert_eq!(rgb(between, tile.y + tile.height / 2.0), (0x9f, 0xb5, 0xc4));

        crate::paint::snapshot::write_bmp(&canvas, (0xdc, 0xdc, 0xe6), "peek-trip-photos");
    }
}
