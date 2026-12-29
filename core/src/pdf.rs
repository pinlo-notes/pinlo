//! A note as a PDF (the first PDF was "bland",
//! its fonts and styling not applied). Set like the Word file: the title in
//! the display face of the typeface pair picked in Settings, with the note's
//! colour as a bar beside it; a quiet line of tags and dates; the checklist
//! with drawn boxes; the pictures; and a Complex note's Markdown as real
//! headings, emphasis, lists, tasks, quotes, code and links. A document, not
//! a picture of a sticky note.
//!
//! genpdf draws text and thin lines only, so the bar, the boxes and the rules
//! are drawn from lines here. A character neither Pinlo face has (☐, a
//! kaomoji's ᴗ) falls back to DejaVu Sans, embedded only when a note needs
//! it. Pictures (PNG and JPEG) are scaled to the page and stored as JPEG, so
//! a note with a photo stays a small file.

use std::collections::HashMap;
use std::path::Path;

use genpdf::elements::{Break, Image, Paragraph, StyledElement};
use genpdf::fonts::{Font, FontData, FontFamily};
use genpdf::render::Area;
use genpdf::style::{Color, Style};
use genpdf::{Alignment, Context, Element, Margins, Mm, Position, RenderResult};

use crate::destinations::{details_line, paper_hex, title_of};
use crate::error::{Error, Result};
use crate::export::Typeface;
use crate::fonts::{
    COMFORTAA_BOLD, KARLA_BOLD, KARLA_ITALIC, KARLA_REGULAR, OUTFIT_BOLD, PLEX_BOLD, PLEX_ITALIC,
    PLEX_REGULAR,
};
use crate::model::{Note, NoteKind, Tag};

/// DejaVu Sans (`assets/fonts/LICENSE.txt`, Bitstream Vera licence: free to
/// embed): the fallback for characters the Pinlo faces don't have.
/// Regular only, in every slot: a fallback character is rare enough that
/// its bold can be regular, and a second DejaVu face is 350 KB a file.
const DEJAVU_REGULAR: &[u8] = include_bytes!("../assets/fonts/DejaVuSans.ttf");

/// Pinlo's clay palette, as in the Word file: body text clay-950, headings
/// clay-800, quiet lines clay-700, rules clay-300.
const INK: Color = Color::Rgb(0x3A, 0x2F, 0x2C);
const HEADING: Color = Color::Rgb(0x5B, 0x4B, 0x47);
const MUTED: Color = Color::Rgb(0x6D, 0x5B, 0x57);
const RULE: Color = Color::Rgb(0xD0, 0xB0, 0x8F);
const LINK: Color = Color::Rgb(0x8A, 0x4F, 0x2E);
const CODE: Color = Color::Rgb(0x7A, 0x4B, 0x3A);
/// `==highlight==`: genpdf has no background, so a highlight is bold in a
/// deep amber.
const MARKED: Color = Color::Rgb(0x8A, 0x5A, 0x00);

/// Text sizes, in points.
const BODY: u8 = 11;
const TITLE: u8 = 22;
const DETAILS: u8 = 9;

/// The page's text column: A4 less 20 mm either side.
const COLUMN_MM: f64 = 210.0 - 40.0;
/// The tallest a picture is drawn, so one always fits on a page.
const MAX_PICTURE_MM: f64 = 150.0;
/// A picture's widest, in pixels: about 180 dpi across the column.
const MAX_PICTURE_PX: u32 = 1200;
/// JPEG quality for pictures: no visible loss on a page, a fraction of the size.
const JPEG_QUALITY: u8 = 82;

fn font(bytes: &[u8]) -> Result<FontData> {
    FontData::new(bytes.to_vec(), None).map_err(|e| Error::Export(format!("loading a font: {e}")))
}

/// A family from its faces; bold italic is the bold face.
fn family(regular: &[u8], bold: &[u8], italic: &[u8]) -> Result<FontFamily<FontData>> {
    let bold = font(bold)?;
    Ok(FontFamily {
        regular: font(regular)?,
        bold: bold.clone(),
        italic: font(italic)?,
        bold_italic: bold,
    })
}

/// The pair's files: display bold, then body regular, bold and italic.
fn faces(typeface: Typeface) -> (&'static [u8], [&'static [u8]; 3]) {
    match typeface {
        Typeface::Comfortaa => (COMFORTAA_BOLD, [KARLA_REGULAR, KARLA_BOLD, KARLA_ITALIC]),
        Typeface::Outfit => (OUTFIT_BOLD, [PLEX_REGULAR, PLEX_BOLD, PLEX_ITALIC]),
    }
}

/// Which characters a face has.
struct Coverage(rusttype::Font<'static>);

impl Coverage {
    fn of(bytes: &'static [u8]) -> Result<Self> {
        rusttype::Font::from_bytes(bytes)
            .map(Coverage)
            .map_err(|e| Error::Export(format!("reading a font: {e}")))
    }

    fn has(&self, c: char) -> bool {
        c.is_whitespace() || c.is_control() || self.0.glyph(c).id().0 != 0
    }
}

/// The faces a PDF is set in, and what each one covers.
struct Faces {
    display: FontFamily<Font>,
    fallback: Option<FontFamily<Font>>,
    display_has: Coverage,
    body_has: Coverage,
}

impl Faces {
    /// Adds `text` to `p` in `style`, in the display face or the body face,
    /// with any character that face lacks in DejaVu.
    fn push(&self, p: &mut Paragraph, text: &str, style: Style, display: bool) {
        let has = if display {
            &self.display_has
        } else {
            &self.body_has
        };
        let base = if display {
            style.with_font_family(self.display)
        } else {
            style
        };
        let mut piece = String::new();
        let mut piece_covered = true;
        for c in text.chars() {
            let covered = has.has(c) || self.fallback.is_none();
            if covered != piece_covered && !piece.is_empty() {
                p.push_styled(std::mem::take(&mut piece), self.styled(base, piece_covered));
            }
            piece_covered = covered;
            piece.push(c);
        }
        if !piece.is_empty() {
            p.push_styled(piece, self.styled(base, piece_covered));
        }
    }

    /// A paragraph sized as its text: genpdf takes a line's height from the
    /// paragraph's style, not its words' ("TODO: calculate the maximum line
    /// height"), so a 22 pt title in an 11 pt paragraph overflowed its line.
    fn sized(&self, p: Paragraph, size: u8, display: bool) -> StyledElement<Paragraph> {
        let style = Style::new().with_font_size(size);
        StyledElement::new(
            p,
            if display {
                style.with_font_family(self.display)
            } else {
                style
            },
        )
    }

    fn styled(&self, base: Style, covered: bool) -> Style {
        match (&self.fallback, covered) {
            (Some(fallback), false) => base.with_font_family(*fallback),
            _ => base,
        }
    }
}

/// Every piece of text a note's PDF prints, to see if DejaVu is needed.
fn needs_fallback(note: &Note, tags: &[Tag], display: &Coverage, body: &Coverage) -> bool {
    let lacks = |text: &str, face: &Coverage| text.chars().any(|c| !face.has(c));
    lacks(title_of(note), display)
        || lacks(&details_line(note, tags), body)
        || note.checklist.iter().any(|item| lacks(&item.text, body))
        || lacks(&note.body_md, body)
        || lacks(&note.body_md, display)
}

// ---------------------------------------------------------------------------
// Drawn elements: genpdf has text and thin lines; these are made of lines.
// ---------------------------------------------------------------------------

/// A filled vertical bar `width` mm wide from `top` to `bottom`.
fn bar(area: &Area<'_>, color: Color, width: f64, top: f64, bottom: f64) {
    let mut x = 0.0;
    while x <= width {
        area.draw_line(
            vec![Position::new(x, top), Position::new(x, bottom)],
            Style::new().with_color(color),
        );
        x += 0.15;
    }
}

/// An element with a coloured bar down its left side: a note's title (in
/// the note's colour) or a quote (in the rule's).
struct Barred<E> {
    inner: E,
    color: Color,
    width: f64,
    gap: f64,
}

impl<E: Element> Element for Barred<E> {
    fn render(
        &mut self,
        context: &Context,
        area: Area<'_>,
        style: Style,
    ) -> std::result::Result<RenderResult, genpdf::error::Error> {
        let mut inner = area.clone();
        inner.add_offset(Position::new(self.gap, 0));
        inner.set_width(area.size().width - Mm::from(self.gap));
        let mut result = self.inner.render(context, inner, style)?;
        let height: f64 = result.size.height.into();
        if height > 0.0 {
            bar(&area, self.color, self.width, 0.4, height - 0.4);
        }
        result.size.width = area.size().width;
        Ok(result)
    }
}

/// A rule across the column, with room above and below.
struct Rule {
    above: f64,
    below: f64,
}

impl Element for Rule {
    fn render(
        &mut self,
        _context: &Context,
        area: Area<'_>,
        _style: Style,
    ) -> std::result::Result<RenderResult, genpdf::error::Error> {
        let width: f64 = area.size().width.into();
        area.draw_line(
            vec![
                Position::new(0, self.above),
                Position::new(width, self.above),
            ],
            Style::new().with_color(RULE),
        );
        let mut result = RenderResult::default();
        result.size.width = area.size().width;
        result.size.height = Mm::from(self.above + self.below);
        Ok(result)
    }
}

/// What sits in a list item's hanging indent.
enum Mark {
    /// A bullet or a number, as text.
    Text(String),
    /// A task's box, drawn; ticked when done.
    Box(bool),
    /// A later paragraph of the same item: nothing.
    None,
}

/// A paragraph hung from an indent, with its mark in the indent.
struct Marked {
    mark: Mark,
    indent: f64,
    inner: Paragraph,
    started: bool,
}

impl Element for Marked {
    fn render(
        &mut self,
        context: &Context,
        area: Area<'_>,
        style: Style,
    ) -> std::result::Result<RenderResult, genpdf::error::Error> {
        let mut inner = area.clone();
        inner.add_offset(Position::new(self.indent, 0));
        inner.set_width(area.size().width - Mm::from(self.indent));
        let mut result = self.inner.render(context, inner, style)?;
        let height: f64 = result.size.height.into();
        if !self.started && height > 0.0 {
            self.started = true;
            let line: f64 = Style::new()
                .with_font_size(BODY)
                .line_height(&context.font_cache)
                .into();
            match &self.mark {
                Mark::Text(text) => {
                    let mut cell = area.clone();
                    cell.add_offset(Position::new(self.indent - 7.0, 0));
                    cell.set_width(Mm::from(5.8));
                    let mut mark = Paragraph::new(text.as_str())
                        .aligned(Alignment::Right)
                        .styled(Style::new().with_color(MUTED));
                    mark.render(context, cell, style)?;
                }
                Mark::Box(done) => {
                    let side = 3.0;
                    let x = self.indent - 5.2;
                    let y = (line - side) / 2.0 + 0.2;
                    let edge = Style::new().with_color(MUTED);
                    let corners = [
                        (x, y),
                        (x + side, y),
                        (x + side, y + side),
                        (x, y + side),
                        (x, y),
                    ];
                    area.draw_line(
                        corners
                            .iter()
                            .map(|&(px, py)| Position::new(px, py))
                            .collect(),
                        edge,
                    );
                    if *done {
                        for d in [0.0, 0.12, 0.24] {
                            area.draw_line(
                                vec![
                                    Position::new(x + 0.6, y + 1.5 + d),
                                    Position::new(x + 1.3, y + 2.3 + d),
                                    Position::new(x + 2.6, y + 0.5 + d),
                                ],
                                Style::new().with_color(HEADING),
                            );
                        }
                    }
                }
                Mark::None => {}
            }
        }
        result.size.width = area.size().width;
        Ok(result)
    }
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/// A picture scaled to the page: at most `MAX_PICTURE_PX` wide, drawn at its
/// natural size up to the column's width and `MAX_PICTURE_MM` high, any
/// transparency laid on white. `None` for what can't be read (a WebP, a
/// missing file).
fn picture(path: &Path) -> Option<Image> {
    use image::GenericImageView;
    let bytes = std::fs::read(path).ok()?;
    let mut decoded = image::load_from_memory(&bytes).ok()?;
    if decoded.width() > MAX_PICTURE_PX {
        decoded = decoded.resize(
            MAX_PICTURE_PX,
            u32::MAX,
            image::imageops::FilterType::Triangle,
        );
    }
    let rgba = decoded.to_rgba8();
    let mut rgb = image::RgbImage::new(rgba.width(), rgba.height());
    for (x, y, pixel) in rgba.enumerate_pixels() {
        let [r, g, b, a] = pixel.0;
        let over = |c: u8| ((u16::from(c) * u16::from(a) + 255 * (255 - u16::from(a))) / 255) as u8;
        rgb.put_pixel(x, y, image::Rgb([over(r), over(g), over(b)]));
    }
    let (w, h) = (f64::from(rgb.width()), f64::from(rgb.height()));
    if w < 1.0 || h < 1.0 {
        return None;
    }
    // 96 pixels an inch is a picture's natural size on screen.
    let natural = w / 96.0 * 25.4;
    let width_mm = natural.min(COLUMN_MM).min(MAX_PICTURE_MM * w / h);
    let dpi = w / (width_mm / 25.4);
    Image::from_dynamic_image(image::DynamicImage::ImageRgb8(rgb))
        .ok()
        .map(|image| image.with_dpi(dpi).with_alignment(Alignment::Left))
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

/// Inline styling inside a paragraph.
#[derive(Clone, Copy, Default)]
struct Inline {
    bold: bool,
    italic: bool,
    code: bool,
    link: bool,
    strike: bool,
    marked: bool,
}

impl Inline {
    fn over(self, base: Style) -> Style {
        let mut style = base;
        if self.bold || self.marked {
            style = style.bold();
        }
        if self.italic {
            style = style.italic();
        }
        if self.code {
            style = style.with_color(CODE);
        }
        if self.link {
            style = style.with_color(LINK);
        }
        if self.strike {
            style = style.with_color(MUTED);
        }
        if self.marked {
            style = style.with_color(MARKED);
        }
        style
    }
}

/// What the paragraph being gathered will become.
#[derive(Clone, Copy, PartialEq)]
enum Block {
    Text,
    Heading(u8),
    Quote,
    Code,
}

/// A Complex note's Markdown, block by block.
struct Markdown<'a> {
    faces: &'a Faces,
    runs: Vec<(String, Style)>,
    block: Block,
    /// Each open list: the next number, or `None` for bullets.
    lists: Vec<Option<u64>>,
    mark: Mark,
    /// How many levels the note's own headings move down.
    shift: u8,
}

impl Markdown<'_> {
    fn base(&self) -> Style {
        match self.block {
            Block::Heading(1) => Style::new().bold().with_font_size(16).with_color(HEADING),
            Block::Heading(2) => Style::new().bold().with_font_size(14).with_color(HEADING),
            Block::Heading(_) => Style::new().bold().with_font_size(12).with_color(HEADING),
            Block::Quote => Style::new().italic().with_color(MUTED),
            Block::Code => Style::new().with_font_size(10).with_color(CODE),
            Block::Text => Style::new().with_color(INK),
        }
    }

    fn text(&mut self, text: &str, inline: Inline) {
        let base = self.base();
        self.runs.push((text.to_string(), inline.over(base)));
    }

    fn indent(&self) -> f64 {
        7.0 * self.lists.len() as f64
    }

    /// Ends the paragraph being gathered, as its block and list place say.
    fn flush(&mut self, doc: &mut genpdf::Document) {
        if self.runs.iter().all(|(text, _)| text.trim().is_empty()) {
            self.runs.clear();
            return;
        }
        let display = matches!(self.block, Block::Heading(1) | Block::Heading(2));
        let mut p = Paragraph::default();
        for (text, style) in self.runs.drain(..) {
            self.faces.push(&mut p, &text, style, display);
        }
        let indent = self.indent();
        match self.block {
            Block::Heading(level) => {
                let size = match level {
                    1 => 16,
                    2 => 14,
                    _ => 12,
                };
                doc.push(
                    self.faces
                        .sized(p, size, display)
                        .padded(Margins::trbl(3.5, 0, 1.2, indent)),
                );
            }
            Block::Quote => doc.push(
                Barred {
                    inner: p,
                    color: RULE,
                    width: 0.9,
                    gap: 4.0,
                }
                .padded(Margins::trbl(0, 0, 2.5, indent)),
            ),
            Block::Code => doc.push(self.faces.sized(p, 10, false).padded(Margins::trbl(
                0,
                0,
                0.6,
                indent + 5.0,
            ))),
            Block::Text if !self.lists.is_empty() => {
                let mark = std::mem::replace(&mut self.mark, Mark::None);
                doc.push(
                    Marked {
                        mark,
                        indent,
                        inner: p,
                        started: false,
                    }
                    .padded(Margins::trbl(0, 0, 1.2, 0)),
                );
            }
            Block::Text => doc.push(p.padded(Margins::trbl(0, 0, 2.5, 0))),
        }
    }

    fn write(mut self, doc: &mut genpdf::Document, markdown: &str) {
        use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag as Md, TagEnd};

        let options =
            Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_TABLES;
        let mut inline = Inline::default();
        for event in Parser::new_ext(markdown, options) {
            match event {
                Event::Start(Md::Heading { level, .. }) => {
                    self.flush(doc);
                    let level: u8 = match level {
                        HeadingLevel::H1 => 1,
                        HeadingLevel::H2 => 2,
                        _ => 3,
                    };
                    self.block = Block::Heading((level + self.shift).min(3));
                }
                Event::End(TagEnd::Heading(_)) => {
                    self.flush(doc);
                    self.block = Block::Text;
                }
                Event::End(TagEnd::Paragraph) => self.flush(doc),
                Event::Start(Md::List(first)) => {
                    self.flush(doc);
                    self.lists.push(first);
                }
                Event::End(TagEnd::List(_)) => {
                    self.flush(doc);
                    self.lists.pop();
                    if self.lists.is_empty() {
                        doc.push(Break::new(0.3));
                    }
                }
                Event::Start(Md::Item) => {
                    self.flush(doc);
                    self.mark = match self.lists.last_mut() {
                        Some(Some(n)) => {
                            let mark = Mark::Text(format!("{n}."));
                            *n += 1;
                            mark
                        }
                        _ => Mark::Text("•".to_string()),
                    };
                }
                Event::End(TagEnd::Item) => self.flush(doc),
                Event::TaskListMarker(done) => self.mark = Mark::Box(done),
                Event::Start(Md::BlockQuote(_)) => {
                    self.flush(doc);
                    self.block = Block::Quote;
                }
                Event::End(TagEnd::BlockQuote(_)) => {
                    self.flush(doc);
                    self.block = Block::Text;
                }
                Event::Start(Md::CodeBlock(_)) => {
                    self.flush(doc);
                    self.block = Block::Code;
                }
                Event::End(TagEnd::CodeBlock) => {
                    self.block = Block::Text;
                    doc.push(Break::new(0.4));
                }
                Event::Text(text) if self.block == Block::Code => {
                    for line in text.lines() {
                        self.text(if line.is_empty() { " " } else { line }, inline);
                        self.flush(doc);
                    }
                }
                Event::Start(Md::Emphasis) => inline.italic = true,
                Event::End(TagEnd::Emphasis) => inline.italic = false,
                Event::Start(Md::Strong) => inline.bold = true,
                Event::End(TagEnd::Strong) => inline.bold = false,
                Event::Start(Md::Strikethrough) => inline.strike = true,
                Event::End(TagEnd::Strikethrough) => inline.strike = false,
                Event::Start(Md::Link { .. }) => inline.link = true,
                Event::End(TagEnd::Link) => inline.link = false,
                Event::Start(Md::Image { .. }) => inline.strike = true,
                Event::End(TagEnd::Image) => inline.strike = false,
                Event::End(TagEnd::TableCell) => self.text("   ", inline),
                Event::End(TagEnd::TableRow) | Event::End(TagEnd::TableHead) => self.flush(doc),
                Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                    // `==marked==` is Pinlo's highlight: every other piece
                    // between `==` pairs (an unpaired `==` stays as written).
                    let pieces: Vec<&str> = text.split("==").collect();
                    let paired = pieces.len() % 2 == 1;
                    for (i, part) in pieces.iter().enumerate() {
                        if !paired && i > 0 {
                            self.text("==", inline);
                        }
                        if !part.is_empty() {
                            let marked = Inline {
                                marked: paired && i % 2 == 1,
                                ..inline
                            };
                            self.text(part, marked);
                        }
                    }
                }
                Event::Code(text) => self.text(
                    &text,
                    Inline {
                        code: true,
                        ..inline
                    },
                ),
                Event::SoftBreak => self.text(" ", inline),
                Event::HardBreak => self.flush(doc),
                Event::Rule => {
                    self.flush(doc);
                    doc.push(Rule {
                        above: 2.0,
                        below: 4.0,
                    });
                }
                _ => {}
            }
        }
        self.flush(doc);
    }
}

/// A note as a PDF, set in `typeface`, its pictures read from `images` (the
/// app's images folder; `None` leaves them out with a line saying so).
pub fn note_to_pdf(
    note: &Note,
    tags: &[Tag],
    images: Option<&Path>,
    typeface: Typeface,
) -> Result<Vec<u8>> {
    let (mut doc, faces) = document(title_of(note), typeface, |display, body| {
        needs_fallback(note, tags, display, body)
    })?;
    note_into(&mut doc, &faces, note, tags, images, TITLE, 0);
    finish(doc)
}

/// A note's title in a file of many: a size under the file's own title.
const NOTE_TITLE: u8 = 17;

/// Many notes in one PDF (a per-tag or one-file export): `title`
/// at the top with a line saying how many notes and when, then each note as
/// it is in its own PDF, its title a size smaller and its own headings one
/// level down, a rule between notes. The notes go in the order given.
pub fn notes_to_pdf(
    title: &str,
    notes: &[(&Note, &[Tag])],
    images: Option<&Path>,
    typeface: Typeface,
) -> Result<Vec<u8>> {
    let title = if title.trim().is_empty() {
        "Untitled"
    } else {
        title.trim()
    };
    let (mut doc, faces) = document(title, typeface, |display, body| {
        title.chars().any(|c| !display.has(c))
            || notes
                .iter()
                .any(|(note, tags)| needs_fallback(note, tags, display, body))
    })?;

    let mut heading = Paragraph::default();
    faces.push(
        &mut heading,
        title,
        Style::new()
            .bold()
            .with_font_size(TITLE)
            .with_color(HEADING),
        true,
    );
    doc.push(faces.sized(heading, TITLE, true));
    let count = match notes.len() {
        1 => "1 note".to_string(),
        n => format!("{n} notes"),
    };
    let today = crate::destinations::local_day(crate::model::now_ms());
    let mut line = Paragraph::default();
    faces.push(
        &mut line,
        &format!("{count} from Pinlo  ·  {today}"),
        Style::new().with_font_size(10).with_color(MUTED),
        false,
    );
    doc.push(
        faces
            .sized(line, 10, false)
            .padded(Margins::trbl(1.0, 0, 6.0, 0)),
    );

    for (i, (note, tags)) in notes.iter().enumerate() {
        if i > 0 {
            doc.push(Rule {
                above: 3.0,
                below: 6.0,
            });
        }
        note_into(&mut doc, &faces, note, tags, images, NOTE_TITLE, 1);
    }
    finish(doc)
}

/// Renders the document and makes it small (`shrink_pdf`).
fn finish(doc: genpdf::Document) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    doc.render(&mut bytes)
        .map_err(|e| Error::Export(format!("rendering PDF: {e}")))?;
    shrink_pdf(&bytes)
}

/// The document a PDF is built in, set in `typeface`: A4, its margins, the
/// body face as its own, the display face beside it, and DejaVu when `lacks`
/// says some of its text needs a character neither face has.
fn document(
    title: &str,
    typeface: Typeface,
    lacks: impl Fn(&Coverage, &Coverage) -> bool,
) -> Result<(genpdf::Document, Faces)> {
    let (display_bold, [regular, bold, italic]) = faces(typeface);
    let display_has = Coverage::of(display_bold)?;
    let body_has = Coverage::of(regular)?;
    let fallback_needed = lacks(&display_has, &body_has);

    let mut doc = genpdf::Document::new(family(regular, bold, italic)?);
    doc.set_title(title);
    // No ICC colour profile (486 KB compressed, in every file).
    doc.set_minimal_conformance();
    doc.set_font_size(BODY);
    doc.set_line_spacing(1.3);
    let mut decorator = genpdf::SimplePageDecorator::new();
    decorator.set_margins(Margins::trbl(18, 20, 20, 20));
    doc.set_page_decorator(decorator);
    let display = doc.add_font_family(family(display_bold, display_bold, display_bold)?);
    let fallback = if fallback_needed {
        Some(doc.add_font_family(family(DEJAVU_REGULAR, DEJAVU_REGULAR, DEJAVU_REGULAR)?))
    } else {
        None
    };
    let faces = Faces {
        display,
        fallback,
        display_has,
        body_has,
    };
    Ok((doc, faces))
}

/// One note into `doc`: its title in `title_size` with the note's colour as
/// a bar beside it, its details, checklist, pictures and text. `shift` moves
/// a Complex note's own headings that many levels down (one, in a file of
/// many, so they nest under the note's title).
fn note_into(
    doc: &mut genpdf::Document,
    faces: &Faces,
    note: &Note,
    tags: &[Tag],
    images: Option<&Path>,
    title_size: u8,
    shift: u8,
) {
    let mut heading = Paragraph::default();
    faces.push(
        &mut heading,
        title_of(note),
        Style::new()
            .bold()
            .with_font_size(title_size)
            .with_color(HEADING),
        true,
    );
    let paper = paper_hex(&note.color);
    let channel = |i: usize| u8::from_str_radix(&paper[i..i + 2], 16).unwrap_or(0xB6);
    doc.push(Barred {
        inner: faces.sized(heading, title_size, true),
        color: Color::Rgb(channel(0), channel(2), channel(4)),
        width: 1.4,
        gap: 4.5,
    });

    let details = details_line(note, tags);
    if !details.is_empty() {
        let mut line = Paragraph::default();
        faces.push(
            &mut line,
            &details,
            Style::new().with_font_size(DETAILS).with_color(MUTED),
            false,
        );
        doc.push(
            faces
                .sized(line, DETAILS, false)
                .padded(Margins::trbl(1.0, 0, 0, 4.5)),
        );
    }
    doc.push(Break::new(1.2));

    for item in &note.checklist {
        let mut p = Paragraph::default();
        let style = if item.done {
            Style::new().with_color(MUTED)
        } else {
            Style::new().with_color(INK)
        };
        faces.push(&mut p, &item.text, style, false);
        doc.push(
            Marked {
                mark: Mark::Box(item.done),
                indent: 7.0 + 7.0 * f64::from(item.depth),
                inner: p,
                started: false,
            }
            .padded(Margins::trbl(0, 0, 1.2, 0)),
        );
    }
    if !note.checklist.is_empty() {
        doc.push(Break::new(0.6));
    }

    for image in &note.images {
        match images.and_then(|dir| picture(&dir.join(&image.file))) {
            Some(picture) => doc.push(picture.padded(Margins::trbl(0, 0, 4.0, 0))),
            None => {
                let mut line = Paragraph::default();
                faces.push(
                    &mut line,
                    &format!("[Picture: {}]", image.file),
                    Style::new().with_font_size(DETAILS).with_color(MUTED),
                    false,
                );
                doc.push(
                    faces
                        .sized(line, DETAILS, false)
                        .padded(Margins::trbl(0, 0, 2.5, 0)),
                );
            }
        }
    }

    match note.kind {
        NoteKind::Complex => Markdown {
            faces,
            runs: Vec::new(),
            block: Block::Text,
            lists: Vec::new(),
            mark: Mark::None,
            shift,
        }
        .write(doc, &note.body_md),
        _ => {
            for line in note.body_md.lines() {
                if line.trim().is_empty() {
                    doc.push(Break::new(0.6));
                    continue;
                }
                let mut p = Paragraph::default();
                faces.push(&mut p, line, Style::new().with_color(INK), false);
                doc.push(p.padded(Margins::trbl(0, 0, 1.0, 0)));
            }
        }
    }
}

/// Smaller PDFs: genpdf embeds a
/// font family's four faces, and a Pinlo family repeats faces (bold as bold
/// italic, the display face in every slot), so every file carried copies,
/// uncompressed: 3.5 MB a note. The copies are folded into one, pictures are
/// stored as JPEG, and every other stream is compressed.
pub(crate) fn shrink_pdf(bytes: &[u8]) -> Result<Vec<u8>> {
    let failed = |e: lopdf::Error| Error::Export(format!("compacting PDF: {e}"));
    let mut doc = lopdf::Document::load_mem(bytes).map_err(failed)?;
    let mut first: HashMap<Vec<u8>, lopdf::ObjectId> = HashMap::new();
    let mut same: HashMap<lopdf::ObjectId, lopdf::ObjectId> = HashMap::new();
    for (id, object) in doc.objects.iter_mut() {
        if let lopdf::Object::Stream(stream) = object {
            as_jpeg(stream);
            // Only big streams are worth comparing: the embedded fonts.
            if stream.content.len() < 4096 {
                continue;
            }
            match first.get(&stream.content) {
                Some(keep) => {
                    same.insert(*id, *keep);
                }
                None => {
                    first.insert(stream.content.clone(), *id);
                }
            }
        }
    }
    if !same.is_empty() {
        doc.traverse_objects(|object| {
            if let lopdf::Object::Reference(id) = object {
                if let Some(keep) = same.get(id) {
                    *id = *keep;
                }
            }
        });
        doc.prune_objects();
    }
    unicode_title(&mut doc);
    doc.compress();
    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| Error::Export(format!("compacting PDF: {e}")))?;
    Ok(out)
}

/// printpdf writes the title's UTF-8 bytes as they are, which a viewer reads
/// as PDFDocEncoding ("Kaomoji âŸ…"). A title beyond ASCII is written again
/// as UTF-16 with its byte-order mark, as the PDF standard asks.
fn unicode_title(doc: &mut lopdf::Document) {
    let Ok(info) = doc.trailer.get(b"Info").and_then(|o| o.as_reference()) else {
        return;
    };
    let Ok(dict) = doc.get_object_mut(info).and_then(|o| o.as_dict_mut()) else {
        return;
    };
    let text = match dict.get(b"Title") {
        Ok(lopdf::Object::String(bytes, _)) => match std::str::from_utf8(bytes) {
            Ok(text) if !text.is_ascii() => text.to_string(),
            _ => return,
        },
        _ => return,
    };
    let mut utf16 = vec![0xFE, 0xFF];
    for unit in text.encode_utf16() {
        utf16.extend(unit.to_be_bytes());
    }
    dict.set(
        "Title",
        lopdf::Object::String(utf16, lopdf::StringFormat::Hexadecimal),
    );
}

/// A picture as genpdf writes it (raw 8-bit RGB) re-encoded as JPEG.
fn as_jpeg(stream: &mut lopdf::Stream) {
    let dict = &stream.dict;
    let is = |key: &[u8], want: &[u8]| {
        dict.get(key)
            .ok()
            .and_then(|v| v.as_name().ok())
            .is_some_and(|name| name == want)
    };
    if !is(b"Subtype", b"Image") || !is(b"ColorSpace", b"DeviceRGB") {
        return;
    }
    let number = |key: &[u8]| dict.get(key).ok().and_then(|v| v.as_i64().ok());
    let (Some(width), Some(height), Some(8)) = (
        number(b"Width"),
        number(b"Height"),
        number(b"BitsPerComponent"),
    ) else {
        return;
    };
    let raw = match dict.get(b"Filter") {
        Err(_) => stream.content.clone(),
        Ok(_) if is(b"Filter", b"FlateDecode") => match stream.decompressed_content() {
            Ok(raw) => raw,
            Err(_) => return,
        },
        Ok(_) => return,
    };
    let (Ok(w), Ok(h)) = (u32::try_from(width), u32::try_from(height)) else {
        return;
    };
    if raw.len() != (w as usize) * (h as usize) * 3 {
        return;
    }
    let mut jpeg = Vec::new();
    let encoded = image::jpeg::JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY).encode(
        &raw,
        w,
        h,
        image::ColorType::Rgb8,
    );
    if encoded.is_err() {
        return;
    }
    stream
        .dict
        .set("Filter", lopdf::Object::Name(b"DCTDecode".to_vec()));
    stream.dict.remove(b"DecodeParms");
    stream.set_content(jpeg);
    stream.allows_compression = false;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ChecklistItem, NoteDraft, NoteImage, TagKind};
    use crate::store::NoteStore;

    fn note(kind: NoteKind, body: &str) -> Note {
        let store = crate::sqlite::SqliteStore::open_in_memory().expect("store");
        let mut n = store
            .create_note(NoteDraft::simple("Trip plan", body))
            .expect("note");
        n.kind = kind;
        n.color = "#E8C86A".into();
        n
    }

    /// The font files a PDF embeds, as bytes.
    fn fonts_in(bytes: &[u8]) -> Vec<Vec<u8>> {
        let doc = lopdf::Document::load_mem(bytes).expect("opens");
        let mut files = Vec::new();
        for object in doc.objects.values() {
            let Ok(dict) = object.as_dict() else { continue };
            let Ok(file) = dict.get(b"FontFile2").and_then(|f| f.as_reference()) else {
                continue;
            };
            let stream = doc
                .get_object(file)
                .and_then(|o| o.as_stream())
                .expect("font file");
            files.push(
                stream
                    .decompressed_content()
                    .unwrap_or_else(|_| stream.content.clone()),
            );
        }
        files.sort();
        files.dedup();
        files
    }

    fn has(fonts: &[Vec<u8>], file: &[u8]) -> bool {
        fonts.iter().any(|f| f == file)
    }

    #[test]
    fn a_pdf_is_set_in_the_typeface_pair_picked_in_settings() {
        let n = note(
            NoteKind::Complex,
            "# Plan\n\nSome **bold** and *italic* text.\n",
        );
        let karla = fonts_in(&note_to_pdf(&n, &[], None, Typeface::Comfortaa).expect("pdf"));
        for file in [COMFORTAA_BOLD, KARLA_REGULAR, KARLA_BOLD, KARLA_ITALIC] {
            assert!(has(&karla, file));
        }
        assert!(!has(&karla, DEJAVU_REGULAR), "no fallback needed");
        assert_eq!(karla.len(), 4, "each face once");
        let plex = fonts_in(&note_to_pdf(&n, &[], None, Typeface::Outfit).expect("pdf"));
        for file in [OUTFIT_BOLD, PLEX_REGULAR, PLEX_BOLD, PLEX_ITALIC] {
            assert!(has(&plex, file));
        }
    }

    /// Many notes in one PDF: one set of fonts however many notes,
    /// every note's text in it, and as long as it needs to be.
    #[test]
    fn many_notes_make_one_pdf_with_the_fonts_once() {
        let mut first = note(NoteKind::Complex, "# Plan\n\nSome **bold** text.\n");
        first.title = "First note".into();
        let mut second = note(
            NoteKind::Simple,
            &"A line of the second note.\n".repeat(120),
        );
        second.title = "Second note".into();
        let notes: Vec<(&Note, &[Tag])> = vec![(&first, &[]), (&second, &[])];
        let bytes = notes_to_pdf("travel", &notes, None, Typeface::Outfit).expect("pdf");
        let doc = lopdf::Document::load_mem(&bytes).expect("opens");
        assert!(
            doc.get_pages().len() >= 2,
            "{} pages",
            doc.get_pages().len()
        );
        assert_eq!(fonts_in(&bytes).len(), 4, "the pair's four faces, once");
        // The text is glyph numbers in the embedded fonts, so lopdf can't read
        // it back; the file's own title and its length say the notes are in.
        let info = doc
            .trailer
            .get(b"Info")
            .and_then(|o| o.as_reference())
            .expect("info");
        let title = doc
            .get_object(info)
            .and_then(|o| o.as_dict())
            .expect("dict")
            .get(b"Title");
        assert!(
            matches!(title, Ok(lopdf::Object::String(raw, _)) if raw == b"travel"),
            "{title:?}"
        );
        let alone = note_to_pdf(&second, &[], None, Typeface::Outfit).expect("pdf");
        let alone = lopdf::Document::load_mem(&alone)
            .expect("opens")
            .get_pages()
            .len();
        assert!(
            doc.get_pages().len() >= alone,
            "both notes: at least the second's pages"
        );
    }

    #[test]
    fn a_grouped_export_takes_pdf_too() {
        assert!(crate::export::ExportFormat::Pdf.takes_grouping());
        let n = note(NoteKind::Simple, "hello");
        let library = vec![(n, Vec::new())];
        let groups = crate::export::group_notes(&library, crate::export::Grouping::OneFile);
        let bytes = crate::export::group_bytes(
            &groups[0],
            crate::export::ExportFormat::Pdf,
            Typeface::Comfortaa,
            None,
        )
        .expect("pdf");
        assert!(bytes.starts_with(b"%PDF"));
    }

    #[test]
    fn a_title_beyond_ascii_is_utf16_in_the_document_info() {
        let mut n = note(NoteKind::Simple, "x");
        n.title = "Café ☃".into();
        let bytes = note_to_pdf(&n, &[], None, Typeface::Comfortaa).expect("pdf");
        let doc = lopdf::Document::load_mem(&bytes).expect("opens");
        let info = doc
            .trailer
            .get(b"Info")
            .and_then(|o| o.as_reference())
            .expect("info");
        let title = doc
            .get_object(info)
            .and_then(|o| o.as_dict())
            .expect("dict")
            .get(b"Title");
        let Ok(lopdf::Object::String(raw, _)) = title else {
            panic!("no title: {title:?}");
        };
        assert_eq!(&raw[..2], &[0xFE, 0xFF]);
        let units: Vec<u16> = raw[2..]
            .chunks(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(String::from_utf16(&units).expect("utf16"), "Café ☃");
    }

    #[test]
    fn a_character_the_pair_lacks_falls_back_to_dejavu() {
        let n = note(NoteKind::Simple, "( ᴗ ˘ ) ☃");
        let bytes = note_to_pdf(&n, &[], None, Typeface::Comfortaa).expect("pdf");
        let fonts = fonts_in(&bytes);
        assert!(has(&fonts, DEJAVU_REGULAR));
        assert_eq!(fonts.len(), 5, "the pair's four faces and DejaVu once");
        assert!(bytes.len() < 1_000_000, "{} bytes", bytes.len());
    }

    #[test]
    fn markdown_lists_tasks_quotes_code_and_rules_render() {
        let n = note(
            NoteKind::Complex,
            "## Packing\n\n- [ ] passport\n- [x] tickets\n  1. one\n  2. two\n\n> a quote\n\n```\nlet x = 1;\n```\n\n---\n\nSee [the map](https://example.com) and `code`, ==marked==.\n",
        );
        let bytes = note_to_pdf(&n, &[], None, Typeface::Outfit).expect("pdf");
        assert!(bytes.starts_with(b"%PDF"));
        lopdf::Document::load_mem(&bytes).expect("opens");
    }

    #[test]
    fn checklist_details_and_a_long_note_paginate() {
        let mut n = note(NoteKind::Simple, &"A line of the note.\n".repeat(400));
        n.checklist = (0..30)
            .map(|i| ChecklistItem {
                id: format!("c{i}"),
                text: format!("Item {i}"),
                done: i % 2 == 0,
                depth: (i % 3) as u8,
            })
            .collect();
        let tag = Tag {
            id: "travel".into(),
            name: "travel".into(),
            color: "#000000".into(),
            kind: TagKind::Manual,
            ..Default::default()
        };
        let bytes = note_to_pdf(&n, &[tag], None, Typeface::Comfortaa).expect("pdf");
        let doc = lopdf::Document::load_mem(&bytes).expect("opens");
        assert!(doc.get_pages().len() > 3, "{} pages", doc.get_pages().len());
    }

    /// A picture is drawn and stored as JPEG; a small text note stays small.
    #[test]
    fn a_picture_is_a_jpeg_and_files_stay_small() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut photo = image::RgbaImage::new(1600, 900);
        for (x, y, p) in photo.enumerate_pixels_mut() {
            *p = image::Rgba([(x % 256) as u8, (y % 256) as u8, ((x + y) % 256) as u8, 255]);
        }
        photo.save(dir.path().join("p1.png")).expect("png");
        let mut n = note(NoteKind::Simple, "With a picture.");
        n.images = vec![NoteImage {
            id: "p1".into(),
            file: "p1.png".into(),
            width: 1600,
            height: 900,
        }];
        let bytes = note_to_pdf(&n, &[], Some(dir.path()), Typeface::Comfortaa).expect("pdf");
        let doc = lopdf::Document::load_mem(&bytes).expect("opens");
        let jpegs = doc
            .objects
            .values()
            .filter_map(|o| o.as_stream().ok())
            .filter(|s| s.dict.get(b"Filter").and_then(|f| f.as_name()).ok() == Some(b"DCTDecode"))
            .count();
        assert_eq!(jpegs, 1);
        assert!(bytes.len() < 900_000, "{} bytes", bytes.len());

        let plain = note_to_pdf(
            &note(NoteKind::Simple, "hello"),
            &[],
            None,
            Typeface::Comfortaa,
        )
        .expect("pdf");
        assert!(plain.len() < 400_000, "{} bytes", plain.len());
    }

    #[test]
    fn a_picture_that_cannot_be_read_is_named_instead() {
        let mut n = note(NoteKind::Simple, "x");
        n.images = vec![NoteImage {
            id: "w1".into(),
            file: "w1.webp".into(),
            width: 10,
            height: 10,
        }];
        let bytes = note_to_pdf(&n, &[], None, Typeface::Comfortaa).expect("pdf");
        lopdf::Document::load_mem(&bytes).expect("opens");
    }

    /// Writes sample PDFs to look at: `PINLO_PDF_OUT=<folder> cargo test -p
    /// pinlo-core --lib pdf::tests::write_samples -- --ignored`.
    #[test]
    #[ignore]
    fn write_samples() {
        let Ok(out) = std::env::var("PINLO_PDF_OUT") else {
            return;
        };
        let mut rich = note(
            NoteKind::Complex,
            "Plans for the trip, with **bold**, *italic* and ==marked== words, `code` and [a link](https://example.com).

## Before we go

- [ ] Passport
- [x] Tickets
- Chargers
  - Phone
  - Laptop

### Day one

1. Train at 9
2. Check in
3. Dinner by the river

> Pack light. You can buy what you forget.

```
flight: TK 1980
seat: 14A
```

---

A last paragraph that is long enough to wrap onto a second line, so the spacing between lines shows.
",
        );
        rich.title = "Lisbon in spring".into();
        rich.checklist = [
            "Book the hotel",
            "Ask Sam about the car",
            "Print the tickets",
        ]
        .iter()
        .enumerate()
        .map(|(i, t)| ChecklistItem {
            id: format!("c{i}"),
            text: (*t).into(),
            done: i == 1,
            depth: u8::from(i == 2),
        })
        .collect();
        let tag = |name: &str| Tag {
            id: name.into(),
            name: name.into(),
            color: "#000000".into(),
            kind: TagKind::Manual,
            ..Default::default()
        };
        let tags = [tag("travel"), tag("family")];
        let mut kaomoji = note(
            NoteKind::Simple,
            "( ᴗ ˘ ) good morning
(╯°□°)╯︵ ┻━┻
Plain line after.",
        );
        kaomoji.title = "Kaomoji ☃".into();
        for (name, typeface) in [
            ("comfortaa", Typeface::Comfortaa),
            ("outfit", Typeface::Outfit),
        ] {
            let pdf = note_to_pdf(&rich, &tags, None, typeface).expect("pdf");
            std::fs::write(format!("{out}/rich-{name}.pdf"), pdf).expect("write");
            let pdf = note_to_pdf(&kaomoji, &[], None, typeface).expect("pdf");
            std::fs::write(format!("{out}/kaomoji-{name}.pdf"), pdf).expect("write");
        }
    }
}
