//! Export by destination: a note written
//! for the app it is going to, rather than in Pinlo's own format.
//!
//! - **Obsidian**: a `.md` file per note with Obsidian's properties (tags,
//!   dates), its checklist as tasks and its pictures linked from a
//!   `pictures` folder beside it. Obsidian shows the file name as the title.
//! - **Notion**: the same, as plain Markdown for Notion's Import (the shell
//!   zips the folder). Notion takes each page's title from its file name.
//! - **Word** and **Google Docs**: a `.docx` per note, per tag or for all
//!   notes, pictures and fonts inside it. Google Docs opens a Word file
//!   uploaded to Drive.
//!
//! Pinlo's own lines (device id, version vector, opacity) stay out: those
//! are for Pinlo's own format, which sync uses.

use std::fmt::Write as _;
use std::io::Write as _;
use std::path::Path;

use crate::error::{Error, Result};
use crate::export::Typeface;
use crate::model::{Note, NoteKind, Tag};

/// A file name a person reads in another app (Obsidian shows it as the
/// note's title): the title as written, without what a file name can't hold,
/// at most 100 characters. Never empty, never a name Windows reserves.
pub fn human_file_name(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let mut name = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.chars().count() > 100 {
        name = name.chars().take(100).collect();
    }
    let name = name.trim_end_matches(['.', ' ']).to_string();
    let reserved = matches!(
        name.to_ascii_lowercase().as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    );
    if name.is_empty() {
        "Untitled".to_string()
    } else if reserved {
        format!("{name} note")
    } else {
        name
    }
}

/// `2026-11-06T14:30`, in the computer's own time zone.
fn local_time(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("%Y-%m-%dT%H:%M")
                .to_string()
        })
        .unwrap_or_default()
}

/// A tag as Obsidian takes one: no spaces.
fn tag_word(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join("-")
}

/// The checklist as Markdown tasks, indented by depth.
fn checklist_lines(note: &Note) -> String {
    let mut out = String::new();
    for item in &note.checklist {
        let mark = if item.done { "x" } else { " " };
        let _ = writeln!(
            out,
            "{}- [{mark}] {}",
            "  ".repeat(usize::from(item.depth)),
            item.text
        );
    }
    out
}

/// The note's pictures as links into the `pictures` folder beside the file.
fn picture_lines(note: &Note) -> String {
    note.images
        .iter()
        .map(|image| format!("![](pictures/{})\n", image.file))
        .collect()
}

/// The parts after the properties or the heading: checklist, pictures, body.
fn body_parts(note: &Note) -> String {
    let mut parts = Vec::new();
    let checklist = checklist_lines(note);
    if !checklist.is_empty() {
        parts.push(checklist);
    }
    let pictures = picture_lines(note);
    if !pictures.is_empty() {
        parts.push(pictures);
    }
    if !note.body_md.trim().is_empty() {
        parts.push(format!("{}\n", note.body_md.trim_end()));
    }
    parts.join("\n")
}

/// A note for an Obsidian vault: properties (tags, created, updated), then
/// its checklist, pictures and text.
pub fn note_to_obsidian(note: &Note, tags: &[Tag]) -> String {
    let mut out = String::from("---\n");
    if !tags.is_empty() {
        out.push_str("tags:\n");
        for tag in tags {
            let _ = writeln!(out, "  - {}", tag_word(&tag.name));
        }
    }
    let _ = writeln!(out, "created: {}", local_time(note.created_at));
    let _ = writeln!(out, "updated: {}", local_time(note.updated_at));
    out.push_str("---\n");
    let body = body_parts(note);
    if !body.is_empty() {
        out.push('\n');
        out.push_str(&body);
    }
    out
}

/// A note as plain Markdown, for Notion's Import: its tags as a line, then
/// its checklist, pictures and text. No title heading: Notion names the page
/// after the file, which already carries the title.
pub fn note_to_portable_markdown(note: &Note, tags: &[Tag]) -> String {
    let mut parts = Vec::new();
    if !tags.is_empty() {
        let line: Vec<String> = tags
            .iter()
            .map(|t| format!("#{}", tag_word(&t.name)))
            .collect();
        parts.push(format!("{}\n", line.join(" ")));
    }
    let body = body_parts(note);
    if !body.is_empty() {
        parts.push(body);
    }
    parts.join("\n")
}

/// A note's Markdown with each of its own headings `by` levels further down
/// (at most `######`), so they sit under the note's heading in a file of
/// many. Headings in code and the rest of the text are left as written.
pub fn shift_headings(markdown: &str, by: usize) -> String {
    use pulldown_cmark::{Event, Options, Parser, Tag as Md};
    if by == 0 {
        return markdown.to_string();
    }
    let mut inserts = Vec::new();
    for (event, range) in Parser::new_ext(markdown, Options::empty()).into_offset_iter() {
        if let Event::Start(Md::Heading { level, .. }) = event {
            // An ATX heading (`## Text`) starts at its first `#`; a setext
            // one (`Text` over `===`) has none and is left as it is.
            if markdown[range.start..].starts_with('#') {
                let now = level as usize;
                inserts.push((range.start, (now + by).min(6) - now));
            }
        }
    }
    let mut out = markdown.to_string();
    for (at, extra) in inserts.into_iter().rev() {
        out.insert_str(at, &"#".repeat(extra));
    }
    out
}

/// A note's Markdown with its headings moved so the topmost sits one level
/// under a section heading at `level`: a note that starts at `#` or at `##`
/// nests the same way, without a skipped level. A note with no heading, or
/// already below, is left as written.
pub fn nest_headings(markdown: &str, level: usize) -> String {
    use pulldown_cmark::{Event, Options, Parser, Tag as Md};
    let top = Parser::new_ext(markdown, Options::empty())
        .into_offset_iter()
        .filter_map(|(event, range)| match event {
            Event::Start(Md::Heading { level, .. }) if markdown[range.start..].starts_with('#') => {
                Some(level as usize)
            }
            _ => None,
        })
        .min();
    match top {
        Some(top) => shift_headings(markdown, (level + 1).saturating_sub(top)),
        None => markdown.to_string(),
    }
}

/// The quiet line under a note's heading in a file of many: its tags as
/// `#tags` (Obsidian links them), then in italics when it was made and, if
/// on another day, when it last changed.
fn markdown_details_line(note: &Note, tags: &[Tag]) -> String {
    let mut parts = Vec::new();
    if !tags.is_empty() {
        let line: Vec<String> = tags
            .iter()
            .map(|t| format!("#{}", tag_word(&t.name)))
            .collect();
        parts.push(line.join(" "));
    }
    let created = local_day(note.created_at);
    let updated = local_day(note.updated_at);
    let mut dates = Vec::new();
    if !created.is_empty() {
        dates.push(format!("Created {created}"));
    }
    if !updated.is_empty() && updated != created {
        dates.push(format!("Updated {updated}"));
    }
    if !dates.is_empty() {
        parts.push(format!("*{}*", dates.join(" · ")));
    }
    parts.join(" · ")
}

/// One note as a section of a Markdown file of many: its title as a heading
/// at `level`, its details line, checklist, pictures and text, the text's
/// own headings moved below the note's.
fn markdown_section(note: &Note, tags: &[Tag], level: usize) -> String {
    let mut parts = vec![format!("{} {}\n", "#".repeat(level), title_of(note))];
    let details = markdown_details_line(note, tags);
    if !details.is_empty() {
        parts.push(format!("{details}\n"));
    }
    let shifted = Note {
        body_md: nest_headings(&note.body_md, level),
        ..note.clone()
    };
    let body = body_parts(&shifted);
    if !body.is_empty() {
        parts.push(body);
    }
    parts.join("\n")
}

/// Sections joined by a rule, a blank line either side (so the rule is never
/// read as a heading's underline).
fn sections(notes: &[(&Note, &[Tag])], level: usize) -> String {
    notes
        .iter()
        .map(|(note, tags)| markdown_section(note, tags, level))
        .collect::<Vec<_>>()
        .join("\n---\n\n")
}

/// Many notes in one Obsidian file (a per-tag or one-file export). Obsidian
/// shows the file name as the title, so there is no title heading: the
/// file's properties (`tags`, the tag of a per-tag file; how many notes;
/// when it was exported), then each note under its own `## Title`, its own
/// headings below that, a rule between notes. The notes go in the order
/// given; their pictures are linked from the `pictures` folder beside it.
pub fn notes_to_obsidian(tag: Option<&str>, notes: &[(&Note, &[Tag])]) -> String {
    let mut out = String::from("---\n");
    if let Some(tag) = tag.map(tag_word).filter(|t| !t.is_empty()) {
        let _ = writeln!(out, "tags:\n  - {tag}");
    }
    let _ = writeln!(out, "notes: {}", notes.len());
    let _ = writeln!(out, "exported: {}", local_time(crate::model::now_ms()));
    out.push_str("---\n");
    if !notes.is_empty() {
        out.push('\n');
        out.push_str(&sections(notes, 2));
    }
    out
}

/// Many notes in one Markdown page for Notion's Import. Notion names the
/// page after the file, so there is no title heading: each note
/// is its own `# Title` section, its own headings below that, a rule
/// between notes.
pub fn notes_to_portable_markdown(notes: &[(&Note, &[Tag])]) -> String {
    sections(notes, 1)
}

// ---------------------------------------------------------------------------
// Word (.docx), written by hand: the few parts Word needs, zipped.
//
// A clean document in Word's own
// styles, so Google Docs keeps them, set in the typeface pair picked in
// Settings → Appearance. Titles and headings are in the display face
// (Comfortaa or Outfit), text in the body face (Karla or IBM Plex Sans).
// Both are embedded, so Word shows them on a computer without them; Google
// Docs ignores embedded fonts but has all four families by these names.
// ---------------------------------------------------------------------------

/// The longest a picture is drawn: 6 inches, in EMU (914 400 an inch).
const MAX_PICTURE_WIDTH: u64 = 6 * 914_400;
/// A pixel at 96 dpi, in EMU.
const EMU_PER_PIXEL: u64 = 9_525;

/// Pinlo's clay palette (`ui/src/index.css`): headings in clay-800, quiet
/// lines in clay-700 (6:1 on white), rules in clay-300. Body text is left
/// "automatic", so Word's dark page turns it light.
const HEADING_INK: &str = "5B4B47";
const MUTED_INK: &str = "6D5B57";
const RULE: &str = "D0B08F";
/// The border by a note's title when its colour isn't a hex (clay-400).
const FALLBACK_PAPER: &str = "B6977E";

use crate::fonts::{
    COMFORTAA_BOLD, KARLA_BOLD, KARLA_ITALIC, KARLA_REGULAR, OUTFIT_BOLD, PLEX_BOLD, PLEX_ITALIC,
    PLEX_REGULAR,
};

/// One face of an embedded font: Word's `embedRegular`, `embedBold`…, the
/// font file, and the key it is obfuscated with (any GUID; fixed, so the
/// same note always makes the same file).
struct Face {
    slot: &'static str,
    file: &'static [u8],
    key: &'static str,
}

/// The two families a typeface pair embeds: display, then body.
fn embedded_families(typeface: Typeface) -> [(&'static str, Vec<Face>); 2] {
    let face = |slot, file, key| Face { slot, file, key };
    match typeface {
        Typeface::Comfortaa => [
            (
                typeface.display(),
                vec![face(
                    "embedBold",
                    COMFORTAA_BOLD,
                    "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000001}",
                )],
            ),
            (
                typeface.body(),
                vec![
                    face(
                        "embedRegular",
                        KARLA_REGULAR,
                        "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000002}",
                    ),
                    face(
                        "embedBold",
                        KARLA_BOLD,
                        "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000003}",
                    ),
                    face(
                        "embedItalic",
                        KARLA_ITALIC,
                        "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000004}",
                    ),
                ],
            ),
        ],
        Typeface::Outfit => [
            (
                typeface.display(),
                vec![face(
                    "embedBold",
                    OUTFIT_BOLD,
                    "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000005}",
                )],
            ),
            (
                typeface.body(),
                vec![
                    face(
                        "embedRegular",
                        PLEX_REGULAR,
                        "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000006}",
                    ),
                    face(
                        "embedBold",
                        PLEX_BOLD,
                        "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000007}",
                    ),
                    face(
                        "embedItalic",
                        PLEX_ITALIC,
                        "{6A3D2C71-0B1E-4C2A-9D7F-5E8B1C000008}",
                    ),
                ],
            ),
        ],
    }
}

/// A font as Word embeds it (an `.odttf`, ECMA-376 Part 1 §17.8.1): the
/// first 32 bytes XORed with the font key's 16 bytes, read from the GUID's
/// last hex pair to its first. The same XOR undoes it.
fn obfuscate_font(font: &[u8], key: &str) -> Vec<u8> {
    let hex: Vec<u8> = key
        .bytes()
        .filter(u8::is_ascii_hexdigit)
        .map(|b| (b as char).to_digit(16).unwrap_or(0) as u8)
        .collect();
    let mut guid: Vec<u8> = hex.chunks(2).map(|p| (p[0] << 4) | p[1]).collect();
    guid.reverse();
    let mut out = font.to_vec();
    if guid.len() == 16 {
        for (i, byte) in out.iter_mut().take(32).enumerate() {
            *byte ^= guid[i % 16];
        }
    }
    out
}

fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // Characters XML 1.0 can't hold at all.
            c if (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            c => out.push(c),
        }
    }
    out
}

#[derive(Default, Clone, Copy)]
struct RunStyle {
    bold: bool,
    italic: bool,
    strike: bool,
    mono: bool,
    link: bool,
    muted: bool,
    /// Pinlo's `==highlight==`, which CommonMark doesn't know.
    highlight: bool,
}

/// One run of text in one style (its properties in the order Word's schema
/// wants them).
fn run(text: &str, style: RunStyle) -> String {
    let mut props = String::new();
    if style.link {
        props.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
    }
    if style.mono {
        props.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>"#);
    }
    if style.bold {
        props.push_str("<w:b/>");
    }
    if style.italic {
        props.push_str("<w:i/>");
    }
    if style.strike {
        props.push_str("<w:strike/>");
    }
    if style.muted && !style.link {
        let _ = write!(props, r#"<w:color w:val="{MUTED_INK}"/>"#);
    }
    if style.highlight {
        props.push_str(r#"<w:highlight w:val="yellow"/>"#);
    }
    let props = if props.is_empty() {
        String::new()
    } else {
        format!("<w:rPr>{props}</w:rPr>")
    };
    format!(
        r#"<w:r>{props}<w:t xml:space="preserve">{}</w:t></w:r>"#,
        xml_escape(text)
    )
}

/// A paragraph: an optional style, an optional coloured bar on its left
/// (a note's colour by its title), a left indent in twips, its runs.
fn styled_paragraph(style: Option<&str>, bar: Option<&str>, indent: u32, runs: &str) -> String {
    let mut props = String::new();
    if let Some(style) = style {
        let _ = write!(props, r#"<w:pStyle w:val="{style}"/>"#);
    }
    if let Some(color) = bar {
        let _ = write!(
            props,
            r#"<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="{color}"/></w:pBdr>"#
        );
    }
    if indent > 0 {
        let _ = write!(props, r#"<w:ind w:left="{indent}"/>"#);
    }
    let props = if props.is_empty() {
        String::new()
    } else {
        format!("<w:pPr>{props}</w:pPr>")
    };
    format!("<w:p>{props}{runs}</w:p>")
}

fn paragraph(style: Option<&str>, indent: u32, runs: &str) -> String {
    styled_paragraph(style, None, indent, runs)
}

/// A note's colour as Word writes one (`E8C86A`); an old pastel as the
/// paper it became, anything else clay.
pub(crate) fn paper_hex(color: &str) -> String {
    let color = crate::model::migrated_paper(color).unwrap_or(color);
    let hex = color.trim().trim_start_matches('#');
    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        hex.to_ascii_uppercase()
    } else {
        FALLBACK_PAPER.to_string()
    }
}

/// `10 Nov 2026`, in the computer's own time zone.
pub(crate) fn local_day(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("%-d %b %Y")
                .to_string()
        })
        .unwrap_or_default()
}

/// The parts of a document as they are built: its body, its relationships
/// (links and pictures), the pictures' bytes, the typeface pair it is set
/// in, and how far a note's own Markdown headings move down (one, under a
/// note's title in a file of many).
struct Docx {
    body: String,
    rels: Vec<String>,
    media: Vec<(String, Vec<u8>)>,
    typeface: Typeface,
    heading_shift: u8,
}

impl Docx {
    fn new(typeface: Typeface) -> Self {
        Self {
            body: String::new(),
            rels: Vec::new(),
            media: Vec::new(),
            typeface,
            heading_shift: 0,
        }
    }

    fn link(&mut self, url: &str) -> String {
        let n = self
            .rels
            .iter()
            .filter(|r| r.contains("/hyperlink\""))
            .count()
            + 1;
        let id = format!("rIdLink{n}");
        self.rels.push(format!(
            r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="{}" TargetMode="External"/>"#,
            xml_escape(url)
        ));
        id
    }

    /// A picture in its own paragraph, at its own shape, at most 6 inches wide.
    fn picture(&mut self, bytes: Vec<u8>, ext: &str, width: u32, height: u32) {
        let n = self.media.len() + 1;
        let name = format!("image{n}.{ext}");
        let id = format!("rIdPic{n}");
        self.rels.push(format!(
            r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/{name}"/>"#
        ));
        self.media.push((name.clone(), bytes));
        let (w, h) = (u64::from(width.max(1)), u64::from(height.max(1)));
        let mut cx = w * EMU_PER_PIXEL;
        let mut cy = h * EMU_PER_PIXEL;
        if cx > MAX_PICTURE_WIDTH {
            cy = cy * MAX_PICTURE_WIDTH / cx;
            cx = MAX_PICTURE_WIDTH;
        }
        let drawing = format!(
            concat!(
                r#"<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">"#,
                r#"<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{n}" name="Picture {n}"/>"#,
                r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">"#,
                r#"<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">"#,
                r#"<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">"#,
                r#"<pic:nvPicPr><pic:cNvPr id="{n}" name="{name}"/><pic:cNvPicPr/></pic:nvPicPr>"#,
                r#"<pic:blipFill><a:blip r:embed="{id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>"#,
                r#"<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>"#,
                r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>"#,
                r#"</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"#
            ),
            cx = cx,
            cy = cy,
            n = n,
            name = name,
            id = id
        );
        self.body.push_str(&paragraph(None, 0, &drawing));
    }

    /// The `w:fonts` part: the two families with their faces embedded, and
    /// the relationships to the `.odttf` files, which [`Docx::zip`] writes.
    fn font_table(&self) -> (String, String, Vec<(String, Vec<u8>)>) {
        let mut fonts = String::new();
        let mut rels = String::new();
        let mut files = Vec::new();
        for (name, faces) in embedded_families(self.typeface) {
            let _ = write!(
                fonts,
                r#"<w:font w:name="{name}"><w:charset w:val="00"/><w:family w:val="swiss"/><w:pitch w:val="variable"/>"#
            );
            for face in faces {
                let n = files.len() + 1;
                let _ = write!(
                    fonts,
                    r#"<w:{slot} r:id="rIdFont{n}" w:fontKey="{key}"/>"#,
                    slot = face.slot,
                    key = face.key
                );
                let _ = write!(
                    rels,
                    r#"<Relationship Id="rIdFont{n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font{n}.odttf"/>"#
                );
                files.push((
                    format!("word/fonts/font{n}.odttf"),
                    obfuscate_font(face.file, face.key),
                ));
            }
            fonts.push_str("</w:font>");
        }
        fonts.push_str(r#"<w:font w:name="Consolas"><w:family w:val="modern"/><w:pitch w:val="fixed"/></w:font>"#);
        let table = format!(
            concat!(
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
                r#"<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" "#,
                r#"xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">{}</w:fonts>"#
            ),
            fonts
        );
        let rels = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>"#
        );
        (table, rels, files)
    }

    fn zip(self) -> Result<Vec<u8>> {
        use zip::write::SimpleFileOptions;
        let mut out = std::io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut out);
        let deflated =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut part = |name: &str, bytes: &[u8]| -> Result<()> {
            zip.start_file(name, deflated)?;
            zip.write_all(bytes)?;
            Ok(())
        };
        part("[Content_Types].xml", CONTENT_TYPES.as_bytes())?;
        part("_rels/.rels", PACKAGE_RELS.as_bytes())?;
        part("word/styles.xml", styles(self.typeface).as_bytes())?;
        part("word/settings.xml", SETTINGS.as_bytes())?;
        let (font_table, font_rels, font_files) = self.font_table();
        part("word/fontTable.xml", font_table.as_bytes())?;
        part("word/_rels/fontTable.xml.rels", font_rels.as_bytes())?;
        for (name, bytes) in &font_files {
            part(name, bytes)?;
        }
        let rels = format!(
            concat!(
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
                r#"<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#,
                r#"<Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>"#,
                r#"<Relationship Id="rIdFontTable" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>"#,
                r#"{}</Relationships>"#
            ),
            self.rels.concat()
        );
        part("word/_rels/document.xml.rels", rels.as_bytes())?;
        let document = format!(
            concat!(
                r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
                r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" "#,
                r#"xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" "#,
                r#"xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">"#,
                r#"<w:body>{}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>"#,
                r#"<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>"#,
                r#"</w:sectPr></w:body></w:document>"#
            ),
            self.body
        );
        part("word/document.xml", document.as_bytes())?;
        for (name, bytes) in &self.media {
            part(&format!("word/media/{name}"), bytes)?;
        }
        zip.finish()?;
        Ok(out.into_inner())
    }
}

const CONTENT_TYPES: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
    r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">"#,
    r#"<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>"#,
    r#"<Default Extension="xml" ContentType="application/xml"/>"#,
    r#"<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/>"#,
    r#"<Default Extension="png" ContentType="image/png"/>"#,
    r#"<Default Extension="jpeg" ContentType="image/jpeg"/>"#,
    r#"<Default Extension="gif" ContentType="image/gif"/>"#,
    r#"<Default Extension="bmp" ContentType="image/bmp"/>"#,
    r#"<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>"#,
    r#"<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>"#,
    r#"<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>"#,
    r#"<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>"#,
    r#"</Types>"#
);

const PACKAGE_RELS: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    r#"<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>"#,
    r#"</Relationships>"#
);

/// `embedTrueTypeFonts`: the fonts travel with the file, so Word shows them
/// on a computer without them.
const SETTINGS: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
    r#"<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#,
    r#"<w:embedTrueTypeFonts/><w:defaultTabStop w:val="720"/>"#,
    r#"<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>"#,
    r#"</w:settings>"#
);

/// Word's own styles, so Google Docs keeps them: Title and Subtitle, four
/// headings, the quiet line under a note's title ("Note details"), Quote,
/// Code, the rule between notes ("Note divider") and Hyperlink.
fn styles(typeface: Typeface) -> String {
    let display = typeface.display();
    let body = typeface.body();
    let fonts = |name: &str| {
        format!(
            r#"<w:rFonts w:ascii="{name}" w:hAnsi="{name}" w:eastAsia="{name}" w:cs="{name}"/>"#
        )
    };
    let heading = |id: &str, name: &str, level: u8, face: &str, size: u32, before: u32| {
        format!(
            concat!(
                r#"<w:style w:type="paragraph" w:styleId="{id}"><w:name w:val="{name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>"#,
                r#"<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="{before}" w:after="80"/><w:outlineLvl w:val="{level}"/></w:pPr>"#,
                r#"<w:rPr>{fonts}<w:b/><w:bCs/><w:color w:val="{ink}"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr></w:style>"#
            ),
            id = id,
            name = name,
            before = before,
            level = level,
            fonts = fonts(face),
            ink = HEADING_INK,
            size = size
        )
    };
    let mut out = String::from(concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#
    ));
    let _ = write!(
        out,
        concat!(
            r#"<w:docDefaults><w:rPrDefault><w:rPr>{fonts}<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>"#,
            r#"<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>"#,
            r#"<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>"#,
            r#"<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>"#,
            r#"<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>"#,
            r#"<w:pPr><w:keepNext/><w:spacing w:before="0" w:after="80" w:line="240" w:lineRule="auto"/></w:pPr>"#,
            r#"<w:rPr>{display}<w:b/><w:bCs/><w:color w:val="{ink}"/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>"#,
            r#"<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>"#,
            r#"<w:pPr><w:spacing w:after="360"/></w:pPr><w:rPr><w:color w:val="{muted}"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>"#,
        ),
        fonts = fonts(body),
        display = fonts(display),
        ink = HEADING_INK,
        muted = MUTED_INK
    );
    out.push_str(&heading("Heading1", "heading 1", 0, display, 34, 120));
    out.push_str(&heading("Heading2", "heading 2", 1, display, 28, 280));
    out.push_str(&heading("Heading3", "heading 3", 2, display, 24, 240));
    out.push_str(&heading("Heading4", "heading 4", 3, body, 22, 200));
    let _ = write!(
        out,
        concat!(
            r#"<w:style w:type="paragraph" w:customStyle="1" w:styleId="NoteDetails"><w:name w:val="Note details"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>"#,
            r#"<w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="{muted}"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>"#,
            r#"<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>"#,
            r#"<w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="{rule}"/></w:pBdr><w:ind w:left="360"/></w:pPr>"#,
            r#"<w:rPr><w:i/><w:iCs/></w:rPr></w:style>"#,
            r#"<w:style w:type="paragraph" w:customStyle="1" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/>"#,
            r#"<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="360"/></w:pPr>"#,
            r#"<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>"#,
            r#"<w:style w:type="paragraph" w:customStyle="1" w:styleId="NoteDivider"><w:name w:val="Note divider"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>"#,
            r#"<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="{rule}"/></w:pBdr><w:spacing w:before="240" w:after="360"/></w:pPr>"#,
            r#"<w:rPr><w:sz w:val="8"/><w:szCs w:val="8"/></w:rPr></w:style>"#,
            r#"<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/>"#,
            r#"<w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>"#,
            r#"</w:styles>"#
        ),
        muted = MUTED_INK,
        rule = RULE
    );
    out
}

/// Word takes these pictures; a WebP is left out, with a line saying so.
fn word_picture_ext(file: &str) -> Option<&'static str> {
    match file.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "png" => Some("png"),
        "jpg" | "jpeg" => Some("jpeg"),
        "gif" => Some("gif"),
        "bmp" => Some("bmp"),
        _ => None,
    }
}

/// A note's title as written, or "Untitled".
pub(crate) fn title_of(note: &Note) -> &str {
    if note.title.trim().is_empty() {
        "Untitled"
    } else {
        note.title.trim()
    }
}

/// The quiet line under a note's title: its tags, then when it was made
/// and, if on another day, when it last changed.
pub(crate) fn details_line(note: &Note, tags: &[Tag]) -> String {
    let mut parts = Vec::new();
    if !tags.is_empty() {
        let line: Vec<String> = tags.iter().map(|t| format!("#{}", t.name)).collect();
        parts.push(line.join("  "));
    }
    let created = local_day(note.created_at);
    let updated = local_day(note.updated_at);
    if !created.is_empty() {
        parts.push(format!("Created {created}"));
    }
    if !updated.is_empty() && updated != created {
        parts.push(format!("Updated {updated}"));
    }
    parts.join("  ·  ")
}

/// A note's title (in `style`, with the note's colour beside it), its
/// details, checklist, pictures (from `images`, the app's images folder)
/// and text. A Complex note's Markdown becomes headings, emphasis, lists,
/// tasks, links and code; a Simple note's text is kept line by line.
fn note_into(doc: &mut Docx, note: &Note, tags: &[Tag], images: Option<&Path>, style: &str) {
    let bar = paper_hex(&note.color);
    doc.body.push_str(&styled_paragraph(
        Some(style),
        Some(&bar),
        0,
        &run(title_of(note), RunStyle::default()),
    ));
    let details = details_line(note, tags);
    if !details.is_empty() {
        doc.body.push_str(&paragraph(
            Some("NoteDetails"),
            0,
            &run(&details, RunStyle::default()),
        ));
    }
    for item in &note.checklist {
        let mark = if item.done { "☑" } else { "☐" };
        let style = RunStyle {
            strike: item.done,
            muted: item.done,
            ..Default::default()
        };
        doc.body.push_str(&paragraph(
            None,
            360 * u32::from(item.depth),
            &format!(
                "{}{}",
                run(&format!("{mark} "), RunStyle::default()),
                run(&item.text, style)
            ),
        ));
    }
    for image in &note.images {
        let bytes = images
            .map(|dir| dir.join(&image.file))
            .and_then(|path| std::fs::read(path).ok());
        match (word_picture_ext(&image.file), bytes) {
            (Some(ext), Some(bytes)) => doc.picture(bytes, ext, image.width, image.height),
            _ => {
                let muted = RunStyle {
                    muted: true,
                    ..Default::default()
                };
                doc.body.push_str(&paragraph(
                    None,
                    0,
                    &run(&format!("[Picture: {}]", image.file), muted),
                ));
            }
        }
    }
    match note.kind {
        NoteKind::Complex => markdown_into(doc, &note.body_md),
        _ => {
            for line in note.body_md.lines() {
                doc.body
                    .push_str(&paragraph(None, 0, &run(line, RunStyle::default())));
            }
        }
    }
}

/// A note as a Word document (`.docx`), set in `typeface`: its title as the
/// document's Title, then its details, checklist, pictures and text.
pub fn note_to_docx(
    note: &Note,
    tags: &[Tag],
    images: Option<&Path>,
    typeface: Typeface,
) -> Result<Vec<u8>> {
    let mut doc = Docx::new(typeface);
    note_into(&mut doc, note, tags, images, "Title");
    doc.zip()
        .map_err(|e| Error::Export(format!("writing the Word file: {e}")))
}

/// Many notes in one Word document (a per-tag or one-file export): `title`
/// as the document's Title, a line saying how many notes and when, then each
/// note under its own Heading 1 (its own headings one level down), a rule
/// between notes. The notes go in the order given.
pub fn notes_to_docx(
    title: &str,
    notes: &[(&Note, &[Tag])],
    typeface: Typeface,
    images: Option<&Path>,
) -> Result<Vec<u8>> {
    let mut doc = Docx::new(typeface);
    doc.heading_shift = 1;
    let title = if title.trim().is_empty() {
        "Untitled"
    } else {
        title.trim()
    };
    doc.body.push_str(&paragraph(
        Some("Title"),
        0,
        &run(title, RunStyle::default()),
    ));
    let count = match notes.len() {
        1 => "1 note".to_string(),
        n => format!("{n} notes"),
    };
    let today = local_day(crate::model::now_ms());
    doc.body.push_str(&paragraph(
        Some("Subtitle"),
        0,
        &run(
            &format!("{count} from Pinlo  ·  {today}"),
            RunStyle::default(),
        ),
    ));
    for (i, (note, tags)) in notes.iter().enumerate() {
        if i > 0 {
            doc.body.push_str(&paragraph(Some("NoteDivider"), 0, ""));
        }
        note_into(&mut doc, note, tags, images, "Heading1");
    }
    doc.zip()
        .map_err(|e| Error::Export(format!("writing the Word file: {e}")))
}

/// A Complex note's Markdown into the document's body.
fn markdown_into(doc: &mut Docx, markdown: &str) {
    use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag as Md, TagEnd};

    let options =
        Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_TABLES;
    let mut runs = String::new();
    let mut style = RunStyle::default();
    let mut para_style: Option<&'static str> = None;
    let mut indent = 0u32;
    // Each open list: the next number, or `None` for bullets.
    let mut lists: Vec<Option<u64>> = Vec::new();
    let mut quote = 0u32;
    let mut in_code_block = false;
    let mut link_id: Option<String> = None;
    const HEADINGS: [&str; 4] = ["Heading1", "Heading2", "Heading3", "Heading4"];

    fn flush(doc: &mut Docx, runs: &mut String, para_style: Option<&str>, indent: u32) {
        if !runs.is_empty() {
            doc.body.push_str(&paragraph(para_style, indent, runs));
            runs.clear();
        }
    }

    for event in Parser::new_ext(markdown, options) {
        match event {
            Event::Start(Md::Heading { level, .. }) => {
                flush(doc, &mut runs, para_style, indent);
                let level = match level {
                    HeadingLevel::H1 => 0,
                    HeadingLevel::H2 => 1,
                    _ => 2,
                } + usize::from(doc.heading_shift);
                para_style = Some(HEADINGS[level.min(HEADINGS.len() - 1)]);
            }
            Event::End(TagEnd::Heading(_)) => {
                flush(doc, &mut runs, para_style, indent);
                para_style = None;
            }
            Event::Start(Md::Paragraph) => {}
            Event::End(TagEnd::Paragraph) => flush(doc, &mut runs, para_style, indent),
            Event::Start(Md::List(first)) => {
                flush(doc, &mut runs, para_style, indent);
                lists.push(first);
            }
            Event::End(TagEnd::List(_)) => {
                flush(doc, &mut runs, para_style, indent);
                lists.pop();
                indent = 360 * lists.len() as u32;
            }
            Event::Start(Md::Item) => {
                flush(doc, &mut runs, para_style, indent);
                indent = 360 * lists.len() as u32;
                let marker = match lists.last_mut() {
                    Some(Some(n)) => {
                        let marker = format!("{n}. ");
                        *n += 1;
                        marker
                    }
                    _ => "• ".to_string(),
                };
                runs.push_str(&run(&marker, RunStyle::default()));
            }
            Event::End(TagEnd::Item) => flush(doc, &mut runs, para_style, indent),
            Event::TaskListMarker(done) => {
                // The item's "• " becomes a box.
                runs.clear();
                runs.push_str(&run(if done { "☑ " } else { "☐ " }, RunStyle::default()));
            }
            Event::Start(Md::BlockQuote(_)) => {
                flush(doc, &mut runs, para_style, indent);
                quote += 1;
                para_style = Some("Quote");
            }
            Event::End(TagEnd::BlockQuote(_)) => {
                flush(doc, &mut runs, para_style, indent);
                quote = quote.saturating_sub(1);
                para_style = (quote > 0).then_some("Quote");
            }
            Event::Start(Md::CodeBlock(_)) => {
                flush(doc, &mut runs, para_style, indent);
                in_code_block = true;
            }
            Event::End(TagEnd::CodeBlock) => {
                flush(doc, &mut runs, para_style, indent);
                in_code_block = false;
            }
            Event::Start(Md::Emphasis) => style.italic = true,
            Event::End(TagEnd::Emphasis) => style.italic = false,
            Event::Start(Md::Strong) => style.bold = true,
            Event::End(TagEnd::Strong) => style.bold = false,
            Event::Start(Md::Strikethrough) => style.strike = true,
            Event::End(TagEnd::Strikethrough) => style.strike = false,
            Event::Start(Md::Link { dest_url, .. }) => {
                link_id = Some(doc.link(&dest_url));
                style.link = true;
            }
            Event::End(TagEnd::Link) => {
                style.link = false;
                link_id = None;
            }
            Event::Start(Md::Image { .. }) => style.muted = true,
            Event::End(TagEnd::Image) => style.muted = false,
            Event::Start(Md::TableCell) => {}
            Event::End(TagEnd::TableCell) => runs.push_str(&run("   ", RunStyle::default())),
            Event::End(TagEnd::TableRow) | Event::End(TagEnd::TableHead) => {
                flush(doc, &mut runs, para_style, indent)
            }
            Event::Text(text) if in_code_block => {
                let mono = RunStyle {
                    mono: true,
                    ..Default::default()
                };
                for line in text.lines() {
                    doc.body
                        .push_str(&paragraph(Some("Code"), indent + 360, &run(line, mono)));
                }
            }
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                // `==marked==` is Pinlo's highlight: every other piece between
                // `==` pairs is highlighted (an unpaired `==` stays as written).
                let pieces: Vec<&str> = text.split("==").collect();
                let paired = pieces.len() % 2 == 1;
                let mut piece = String::new();
                for (i, part) in pieces.iter().enumerate() {
                    if !paired && i > 0 {
                        piece.push_str(&run("==", style));
                    }
                    if part.is_empty() {
                        continue;
                    }
                    let marked = RunStyle {
                        highlight: paired && i % 2 == 1,
                        ..style
                    };
                    piece.push_str(&run(part, marked));
                }
                match &link_id {
                    Some(id) => {
                        let _ = write!(runs, r#"<w:hyperlink r:id="{id}">{piece}</w:hyperlink>"#);
                    }
                    None => runs.push_str(&piece),
                }
            }
            Event::Code(text) => runs.push_str(&run(
                &text,
                RunStyle {
                    mono: true,
                    ..style
                },
            )),
            Event::SoftBreak => runs.push_str(&run(" ", style)),
            Event::HardBreak => runs.push_str("<w:r><w:br/></w:r>"),
            Event::Rule => {
                flush(doc, &mut runs, para_style, indent);
                doc.body.push_str(&paragraph(Some("NoteDivider"), 0, ""));
            }
            _ => {}
        }
    }
    flush(doc, &mut runs, para_style, indent);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ChecklistItem, NoteImage, TagKind};
    use std::io::Read;

    fn note(kind: NoteKind, body: &str) -> Note {
        use crate::model::NoteDraft;
        use crate::store::NoteStore;
        let store = crate::sqlite::SqliteStore::open_in_memory().expect("store");
        let mut note = store
            .create_note(NoteDraft::simple("Trip <plan> & more", body))
            .expect("note");
        note.kind = kind;
        note
    }

    fn tag(name: &str) -> Tag {
        Tag {
            id: name.into(),
            name: name.into(),
            color: "#000000".into(),
            kind: TagKind::Manual,
            ..Default::default()
        }
    }

    fn part(docx: &[u8], name: &str) -> String {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(docx)).expect("a zip");
        let mut text = String::new();
        archive
            .by_name(name)
            .expect(name)
            .read_to_string(&mut text)
            .expect("utf-8");
        text
    }

    #[test]
    fn a_file_name_reads_like_the_title() {
        assert_eq!(
            human_file_name("Trip plan: Lahore / Karachi?"),
            "Trip plan Lahore Karachi"
        );
        assert_eq!(human_file_name("اردو نوٹ"), "اردو نوٹ");
        assert_eq!(human_file_name("  ...  "), "Untitled");
        assert_eq!(human_file_name("NUL"), "NUL note");
        assert_eq!(human_file_name("ends with dots..."), "ends with dots");
    }

    #[test]
    fn obsidian_gets_properties_tasks_pictures_and_text() {
        let mut n = note(NoteKind::Complex, "Some **bold** text");
        n.checklist = vec![ChecklistItem {
            id: "c".into(),
            text: "Book tickets".into(),
            done: true,
            depth: 1,
        }];
        n.images = vec![NoteImage {
            id: "a1".into(),
            file: "a1.png".into(),
            width: 4,
            height: 3,
        }];
        let md = note_to_obsidian(&n, &[tag("road trip")]);
        assert!(
            md.starts_with("---\ntags:\n  - road-trip\ncreated: "),
            "{md}"
        );
        assert!(md.contains("  - [x] Book tickets\n"));
        assert!(md.contains("![](pictures/a1.png)\n"));
        assert!(md.ends_with("Some **bold** text\n"));
        assert!(!md.contains("version_vector") && !md.contains("device_id"));
    }

    #[test]
    fn notion_takes_the_title_from_the_file_name_only() {
        // Notion names the page after the file; a heading as well showed the
        // title twice.
        let md = note_to_portable_markdown(&note(NoteKind::Simple, "hello"), &[tag("work")]);
        assert_eq!(md, "#work\n\nhello\n");
        let md = note_to_portable_markdown(&note(NoteKind::Simple, "hello"), &[]);
        assert_eq!(md, "hello\n");
    }

    /// A Word file: a zip with the parts Word needs, the text escaped, the
    /// Markdown as Word's own headings, tasks, links and code, and a picture
    /// inside it.
    #[test]
    fn a_word_file_holds_the_note() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("a1.png"), b"\x89PNG fake").expect("png");
        let mut n = note(
            NoteKind::Complex,
            "# Plan\n\n- [ ] pack\n- [x] book\n\n1. one\n2. two\n\nSee [the map](https://example.com/?a=1&b=2) and `code`, ==marked==.\n\n```\nlet x = 1;\n```\n",
        );
        n.images = vec![
            NoteImage {
                id: "a1".into(),
                file: "a1.png".into(),
                width: 1200,
                height: 600,
            },
            NoteImage {
                id: "w1".into(),
                file: "w1.webp".into(),
                width: 10,
                height: 10,
            },
        ];
        let docx =
            note_to_docx(&n, &[tag("work")], Some(dir.path()), Typeface::default()).expect("docx");

        let document = part(&docx, "word/document.xml");
        assert!(document.contains(r#"<w:pStyle w:val="Title"/>"#));
        assert!(document.contains("Trip &lt;plan&gt; &amp; more"));
        assert!(document.contains(r#"<w:pStyle w:val="Heading1"/>"#));
        assert!(document.contains("☐ ") && document.contains("☑ "));
        assert!(document.contains(">1. <") && document.contains(">2. <"));
        assert!(document.contains(r#"<w:hyperlink r:id="rIdLink1">"#));
        assert!(document.contains("Consolas"));
        assert!(document.contains("let x = 1;"));
        assert!(document.contains(
            r#"<w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">marked</w:t>"#
        ));
        assert!(!document.contains("=="), "the marks themselves are gone");
        assert!(
            document.contains(r#"cx="5486400" cy="2743200""#),
            "capped at 6 inches, its shape kept"
        );
        assert!(document.contains("[Picture: w1.webp]"));
        let rels = part(&docx, "word/_rels/document.xml.rels");
        assert!(rels.contains("https://example.com/?a=1&amp;b=2"));
        assert!(rels.contains("media/image1.png"));
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&docx)).expect("zip");
        let mut picture = Vec::new();
        archive
            .by_name("word/media/image1.png")
            .expect("the picture is inside")
            .read_to_end(&mut picture)
            .expect("read");
        assert_eq!(picture, b"\x89PNG fake");
        assert!(part(&docx, "[Content_Types].xml").contains("wordprocessingml.document.main+xml"));
        assert!(
            document.contains(r#"<w:pStyle w:val="NoteDetails"/>"#)
                && document.contains("#work  ·  Created "),
            "tags and the date as a quiet line"
        );
        assert!(
            document.contains(r#"<w:pBdr><w:left w:val="single" w:sz="24""#),
            "a touch of the note's colour by its title"
        );
    }

    fn bytes_of(docx: &[u8], name: &str) -> Vec<u8> {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(docx)).expect("a zip");
        let mut out = Vec::new();
        archive
            .by_name(name)
            .expect(name)
            .read_to_end(&mut out)
            .expect("read");
        out
    }

    /// Every tag opened is closed in order, every attribute's quotes pair
    /// up: enough of XML's well-formedness to catch a hand-written part
    /// gone wrong (Word refuses a file with one broken part).
    fn assert_well_formed(name: &str, xml: &str) {
        assert!(xml.starts_with("<?xml"), "{name}: no declaration");
        let mut stack: Vec<&str> = Vec::new();
        let mut rest = xml;
        while let Some(start) = rest.find('<') {
            assert!(
                !rest[..start].contains('>'),
                "{name}: a stray '>' before {}",
                &rest[start..start.saturating_add(40).min(rest.len())]
            );
            let end = rest[start..].find('>').expect("a tag ends") + start;
            let tag = &rest[start + 1..end];
            assert_eq!(tag.matches('"').count() % 2, 0, "{name}: quotes in <{tag}>");
            if tag.starts_with('?') {
            } else if let Some(closing) = tag.strip_prefix('/') {
                assert_eq!(
                    stack.pop(),
                    Some(closing),
                    "{name}: </{closing}> out of order"
                );
            } else if !tag.ends_with('/') {
                stack.push(tag.split_whitespace().next().unwrap_or(tag));
            }
            rest = &rest[end + 1..];
        }
        assert!(stack.is_empty(), "{name}: left open: {stack:?}");
    }

    fn assert_all_parts_well_formed(docx: &[u8]) {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(docx)).expect("a zip");
        let names: Vec<String> = archive
            .file_names()
            .map(|n| n.expect("a name").into_owned())
            .collect();
        for name in names {
            if name.ends_with(".xml") || name.ends_with(".rels") {
                let mut text = String::new();
                archive
                    .by_name(&name)
                    .expect("part")
                    .read_to_string(&mut text)
                    .expect("utf-8");
                assert_well_formed(&name, &text);
            }
        }
    }

    /// ECMA-376 Part 1 §17.8.1: the key is the GUID's bytes from its last
    /// hex pair to its first, XORed over the first 32 bytes, nothing after.
    #[test]
    fn a_font_is_obfuscated_as_word_reads_it() {
        let font: Vec<u8> = (0..40).collect();
        let key = "{00112233-4455-6677-8899-AABBCCDDEEFF}";
        let out = obfuscate_font(&font, key);
        assert_eq!(out[0], 0xFF);
        assert_eq!(out[1], 1 ^ 0xEE);
        assert_eq!(out[15], 15);
        assert_eq!(out[16], 16 ^ 0xFF);
        assert_eq!(&out[32..], &font[32..]);
        assert_eq!(obfuscate_font(&out, key), font, "the same XOR undoes it");
    }

    /// The typeface pair picked in Settings, embedded so Word
    /// shows it anywhere, named exactly so Google Docs matches it.
    #[test]
    fn a_word_file_carries_the_picked_typeface() {
        let n = note(NoteKind::Simple, "hello");
        for (typeface, display, body, files) in [
            (
                Typeface::Comfortaa,
                "Comfortaa",
                "Karla",
                [COMFORTAA_BOLD, KARLA_REGULAR, KARLA_BOLD, KARLA_ITALIC],
            ),
            (
                Typeface::Outfit,
                "Outfit",
                "IBM Plex Sans",
                [OUTFIT_BOLD, PLEX_REGULAR, PLEX_BOLD, PLEX_ITALIC],
            ),
        ] {
            let docx = note_to_docx(&n, &[], None, typeface).expect("docx");
            assert_all_parts_well_formed(&docx);

            let styles = part(&docx, "word/styles.xml");
            let defaults = &styles[..styles.find("</w:docDefaults>").expect("defaults")];
            assert!(
                defaults.contains(&format!(r#"w:ascii="{body}""#)),
                "{styles}"
            );
            let title = &styles[styles.find(r#"w:styleId="Title""#).expect("Title")..];
            let title = &title[..title.find("</w:style>").expect("end")];
            assert!(
                title.contains(&format!(r#"w:ascii="{display}""#)),
                "{title}"
            );
            for heading in ["Heading1", "Heading2", "Heading3", "Heading4"] {
                assert!(styles.contains(&format!(r#"w:styleId="{heading}""#)));
            }

            let table = part(&docx, "word/fontTable.xml");
            assert!(table.contains(&format!(r#"<w:font w:name="{display}">"#)));
            assert!(table.contains(&format!(r#"<w:font w:name="{body}">"#)));
            for slot in ["embedBold", "embedRegular", "embedItalic"] {
                assert!(table.contains(&format!("<w:{slot} r:id=")), "{slot}");
            }
            let font_rels = part(&docx, "word/_rels/fontTable.xml.rels");
            assert!(part(&docx, "word/settings.xml").contains("<w:embedTrueTypeFonts/>"));
            assert!(part(&docx, "[Content_Types].xml").contains(
                r#"Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont""#
            ));
            assert!(
                part(&docx, "word/_rels/document.xml.rels").contains("Target=\"fontTable.xml\"")
            );

            // Each face's key, read back from the table, turns its part back
            // into the very font file.
            for (i, file) in files.iter().enumerate() {
                let n = i + 1;
                assert!(font_rels.contains(&format!(
                    r#"Id="rIdFont{n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font{n}.odttf""#
                )));
                let at = table
                    .find(&format!(r#"r:id="rIdFont{n}" w:fontKey=""#))
                    .expect("key");
                let key = &table[at..].split('"').nth(3).expect("the key");
                let stored = bytes_of(&docx, &format!("word/fonts/font{n}.odttf"));
                assert_ne!(&stored[..32], &file[..32], "obfuscated");
                assert_eq!(obfuscate_font(&stored, key), *file);
                assert_eq!(&file[..4], &[0, 1, 0, 0], "a TrueType font");
            }
        }
    }

    /// A file of many notes reads as one document: its title, how
    /// many notes, each note under its own heading with its colour, its own
    /// headings a level down, a rule between notes.
    #[test]
    fn many_notes_make_one_document() {
        let mut a = note(NoteKind::Complex, "# Inside\n\ntext of a");
        a.title = "First".into();
        a.color = "#E8C86A".into();
        let mut b = note(NoteKind::Simple, "text of b");
        b.title = "Second".into();
        b.color = "#FFF4B8".into(); // an old pastel: drawn as the paper it became
        let mut c = note(NoteKind::Simple, "text of c");
        c.title = String::new();
        c.color = "not a colour".into();
        let tags = [tag("work")];
        let notes: Vec<(&Note, &[Tag])> = vec![(&a, &tags), (&b, &[]), (&c, &[])];
        let docx = notes_to_docx("work", &notes, Typeface::Outfit, None).expect("docx");
        assert_all_parts_well_formed(&docx);

        let document = part(&docx, "word/document.xml");
        assert!(document.contains(
            r#"<w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">work</w:t>"#
        ));
        assert!(document.contains("3 notes from Pinlo"));
        assert_eq!(
            document.matches(r#"<w:pStyle w:val="Heading1"/>"#).count(),
            3
        );
        assert_eq!(document.matches(r#"w:val="NoteDivider""#).count(), 2);
        assert!(document.contains(
            r#"<w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t xml:space="preserve">Inside</w:t>"#
        ));
        assert!(document.contains(r#"w:color="E8C86A""#));
        assert!(document.contains(
            r#"w:color="E8C86A"/></w:pBdr></w:pPr><w:r><w:t xml:space="preserve">Second"#
        ));
        assert!(document.contains(
            r#"w:color="B6977E"/></w:pBdr></w:pPr><w:r><w:t xml:space="preserve">Untitled"#
        ));
        let first = document.find(">First<").expect("first");
        let second = document.find(">Second<").expect("second");
        assert!(first < second, "the order given");
    }

    /// Three notes for a Markdown file of many: one with a
    /// heading, a code block, a task and a picture; one plain; one untitled.
    fn three_notes() -> (Note, Note, Note) {
        let mut a = note(
            NoteKind::Complex,
            "# Inside\n\ntext of a\n\n```\n# not a heading\n```\n\n###### Deepest",
        );
        a.title = "First".into();
        a.checklist = vec![ChecklistItem {
            id: "c".into(),
            text: "Book tickets".into(),
            done: true,
            depth: 1,
        }];
        a.images = vec![NoteImage {
            id: "a1".into(),
            file: "a1.png".into(),
            width: 4,
            height: 3,
        }];
        let mut b = note(NoteKind::Simple, "text of b");
        b.title = "Second".into();
        let mut c = note(NoteKind::Simple, "text of c");
        c.title = String::new();
        (a, b, c)
    }

    #[test]
    fn headings_move_down_except_in_code() {
        assert_eq!(
            shift_headings("# A\ntext\n## B\n", 2),
            "### A\ntext\n#### B\n"
        );
        assert_eq!(
            shift_headings("##### five", 2),
            "###### five",
            "at most six"
        );
        assert_eq!(
            shift_headings("```\n# code\n```\n", 1),
            "```\n# code\n```\n"
        );
        assert_eq!(shift_headings("> # quoted", 1), "> ## quoted");
        assert_eq!(
            shift_headings("#tag line", 1),
            "#tag line",
            "a tag is no heading"
        );
        assert_eq!(shift_headings("# A", 0), "# A");
    }

    #[test]
    fn a_notes_top_heading_nests_one_level_under_its_section() {
        assert_eq!(nest_headings("# A\n## B", 2), "### A\n#### B");
        assert_eq!(
            nest_headings("## Mon\n## Tue", 2),
            "### Mon\n### Tue",
            "no level skipped"
        );
        assert_eq!(
            nest_headings("## Mon", 1),
            "## Mon",
            "already under a # section"
        );
        assert_eq!(nest_headings("#### Deep", 1), "#### Deep", "never moved up");
        assert_eq!(nest_headings("plain text", 2), "plain text");
    }

    #[test]
    fn many_notes_make_one_obsidian_file() {
        let (a, b, c) = three_notes();
        let tags = [tag("road trip"), tag("work")];
        let notes: Vec<(&Note, &[Tag])> = vec![(&a, &tags), (&b, &[]), (&c, &[])];
        let md = notes_to_obsidian(Some("road trip"), &notes);

        assert!(
            md.starts_with("---\ntags:\n  - road-trip\nnotes: 3\nexported: "),
            "the file's own properties: {md}"
        );
        let body = &md[md[3..].find("---\n").expect("properties end") + 7..];
        assert!(
            body.starts_with("\n## First\n\n#road-trip #work · *Created "),
            "no title heading: Obsidian shows the file name: {body}"
        );
        assert!(
            !md.contains("\n# First") && !md.contains("\n# Inside"),
            "no level-one heading outside code"
        );
        assert!(
            md.contains("\n  - [x] Book tickets\n"),
            "the checklist as tasks"
        );
        assert!(
            md.contains("\n![](pictures/a1.png)\n"),
            "the picture linked"
        );
        assert!(
            md.contains("\n### Inside\n"),
            "its heading below the note's"
        );
        assert!(md.contains("\n###### Deepest\n"), "never past six");
        assert!(
            md.contains("```\n# not a heading\n```"),
            "code left as written"
        );
        assert!(md.contains("\n\n---\n\n## Second\n\n*Created "));
        assert!(md.contains("\n\n---\n\n## Untitled\n"));
        assert_eq!(
            md.matches("\n---\n").count(),
            3,
            "properties' end, two rules"
        );
        let first = md.find("## First").expect("first");
        let second = md.find("## Second").expect("second");
        assert!(first < second, "the order given");
        assert!(!md.contains("version_vector") && !md.contains("device_id"));
    }

    #[test]
    fn an_obsidian_file_of_all_notes_has_no_tag() {
        let (_, b, _) = three_notes();
        let md = notes_to_obsidian(None, &[(&b, &[])]);
        assert!(md.starts_with("---\nnotes: 1\nexported: "), "{md}");
        assert!(md.contains("---\n\n## Second\n\n*Created "), "{md}");
        assert!(md.ends_with("text of b\n"), "{md}");
    }

    #[test]
    fn many_notes_make_one_notion_page() {
        let (a, b, c) = three_notes();
        let tags = [tag("work")];
        let notes: Vec<(&Note, &[Tag])> = vec![(&a, &tags), (&b, &[]), (&c, &[])];
        let md = notes_to_portable_markdown(&notes);

        assert!(
            md.starts_with("# First\n\n#work · *Created "),
            "no page title: Notion names the page after the file: {md}"
        );
        assert!(!md.starts_with("---"), "no properties for Notion");
        assert!(md.contains("\n  - [x] Book tickets\n"));
        assert!(md.contains("\n![](pictures/a1.png)\n"));
        assert!(md.contains("\n## Inside\n"), "its heading one level down");
        assert!(md.contains("\n\n---\n\n# Second\n\n*Created "));
        assert!(md.contains("\n\n---\n\n# Untitled\n"));
        assert_eq!(md.matches("\n---\n").count(), 2);
        assert!(md.ends_with("text of c\n"));
    }
}
