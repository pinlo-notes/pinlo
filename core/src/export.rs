//! Export / import — Markdown with YAML front matter, JSON, and PDF.
//!
//! The Markdown format here **is** the folder-sync file format
//! (`crate::sync`). One function writes it and one function reads it, called
//! by both the "Export as Markdown" button and the sync engine, so the two
//! halves cannot quietly drift into two dialects of the same idea (the plan's
//! own M5 trap).
//!
//! The plan's verification bar for this milestone is a **byte-identical**
//! Markdown → import → export round trip. A general-purpose YAML crate makes
//! that a hope rather than a property: its emitter's line-wrapping, quoting
//! and key-ordering choices are implementation details that can change
//! between versions, and any of them silently breaks the promise. The front
//! matter here only ever needs to express one fixed shape, so it is a small
//! hand-written serializer paired with a hand-written parser for exactly that
//! shape — round-tripping is then a property of the code (serialize is a
//! pure function of the struct; parse recovers exactly the fields written)
//! rather than something to re-verify every time a dependency updates.

use crate::error::{Error, Result};
use crate::model::{
    Attachment, ChecklistItem, Note, NoteImage, NoteKind, Reminder, ReminderState, Tag, TagKind,
    VersionVector,
};

/// The three formats the plan names. One switch, in one place, is what a
/// shell's "Export as…" menu and its single-note vs. whole-library export
/// commands both dispatch through, so a fourth format only ever needs adding
/// here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Markdown,
    Json,
    Pdf,
    /// The destinations (`crate::destinations`): a note written
    /// for the app it is going to.
    Obsidian,
    /// Markdown files and pictures in one `.zip`, for Notion's Import.
    Notion,
    Word,
    /// The same `.docx` as Word: Google Docs opens it from Drive.
    GoogleDocs,
}

impl ExportFormat {
    pub fn extension(&self) -> &'static str {
        match self {
            ExportFormat::Markdown | ExportFormat::Obsidian | ExportFormat::Notion => "md",
            ExportFormat::Json => "json",
            ExportFormat::Pdf => "pdf",
            ExportFormat::Word | ExportFormat::GoogleDocs => "docx",
        }
    }

    /// A destination's files are named by the note's title as written
    /// ("Trip plan.md"), which those apps show; Pinlo's own formats keep the
    /// short names sync also uses.
    pub fn is_destination(&self) -> bool {
        !matches!(
            self,
            ExportFormat::Markdown | ExportFormat::Json | ExportFormat::Pdf
        )
    }

    /// The formats Export everything can split a file per tag or put in one
    /// file ([`Grouping`]); the rest always go a file per note. The UI keeps
    /// the same list (`GROUPABLE` in `ui/src/lib/exportDestinations.ts`).
    pub fn takes_grouping(&self) -> bool {
        matches!(
            self,
            ExportFormat::Word
                | ExportFormat::GoogleDocs
                | ExportFormat::Obsidian
                | ExportFormat::Notion
                | ExportFormat::Pdf
        )
    }
}

/// The typeface pair picked in Settings → Appearance, which a Word file is
/// set in: Comfortaa titles over Karla text, or Outfit over
/// IBM Plex Sans. The UI keeps the choice on the device and sends it with an
/// export; a call that sends none gets the default, as the UI does.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Typeface {
    #[default]
    Comfortaa,
    Outfit,
}

impl Typeface {
    /// The family titles and headings are set in, by its exact name (Google
    /// Docs has all four families and matches them by name).
    pub fn display(&self) -> &'static str {
        match self {
            Typeface::Comfortaa => "Comfortaa",
            Typeface::Outfit => "Outfit",
        }
    }

    /// The family the text is set in.
    pub fn body(&self) -> &'static str {
        match self {
            Typeface::Comfortaa => "Karla",
            Typeface::Outfit => "IBM Plex Sans",
        }
    }
}

/// How Export everything splits an export into files (Word, Google Docs,
/// Obsidian and Notion; see
/// [`ExportFormat::takes_grouping`]): a file per note (the default), a file
/// per tag (a note with two tags is in both; notes without one go in
/// "Untagged"), or one file.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Grouping {
    #[default]
    PerNote,
    PerTag,
    OneFile,
}

/// The name of the one file of an "All notes in one file" export, and its
/// title.
pub const ONE_FILE_NAME: &str = "Pinlo notes";
/// The file of a per-tag export that holds the notes without a tag.
pub const UNTAGGED_NAME: &str = "Untagged";

/// A note and its tags, as a grouped export takes them.
pub type NoteWithTags = (Note, Vec<Tag>);

#[cfg(feature = "docx")]
/// One file of a grouped export: its name (no extension; the title as
/// written, as a destination's files are named), the title inside it, the
/// tag it gathers (a per-tag file's; not "Untagged"), and its notes in the
/// order they are written.
#[derive(Debug)]
pub struct NoteGroup<'a> {
    pub name: String,
    pub title: String,
    pub tag: Option<String>,
    pub notes: Vec<&'a (Note, Vec<Tag>)>,
}

#[cfg(feature = "docx")]
/// The order notes are written in a file of many: pinned first, then the
/// most recently changed.
fn reading_order(a: &(Note, Vec<Tag>), b: &(Note, Vec<Tag>)) -> std::cmp::Ordering {
    b.0.pinned
        .cmp(&a.0.pinned)
        .then(b.0.updated_at.cmp(&a.0.updated_at))
        .then(a.0.title.cmp(&b.0.title))
}

#[cfg(feature = "docx")]
/// Splits notes (each with its tags) into the files `grouping` asks for.
/// Per tag, the files go by the tag's name, A to Z, with "Untagged" last;
/// a tag on no note makes no file.
pub fn group_notes(notes: &[(Note, Vec<Tag>)], grouping: Grouping) -> Vec<NoteGroup<'_>> {
    let mut sorted: Vec<&(Note, Vec<Tag>)> = notes.iter().collect();
    sorted.sort_by(|a, b| reading_order(a, b));
    match grouping {
        Grouping::PerNote => sorted
            .into_iter()
            .map(|entry| NoteGroup {
                name: crate::destinations::human_file_name(&entry.0.title),
                title: entry.0.title.trim().to_string(),
                tag: None,
                notes: vec![entry],
            })
            .collect(),
        Grouping::OneFile => vec![NoteGroup {
            name: ONE_FILE_NAME.to_string(),
            title: ONE_FILE_NAME.to_string(),
            tag: None,
            notes: sorted,
        }],
        Grouping::PerTag => {
            // By tag id, so two tags that share a name stay two files.
            let mut by_tag: Vec<(&Tag, Vec<&NoteWithTags>)> = Vec::new();
            let mut untagged = Vec::new();
            for entry in sorted {
                if entry.1.is_empty() {
                    untagged.push(entry);
                }
                let mut seen = std::collections::HashSet::new();
                for tag in &entry.1 {
                    if !seen.insert(&tag.id) {
                        continue;
                    }
                    match by_tag.iter_mut().find(|(t, _)| t.id == tag.id) {
                        Some((_, list)) => list.push(entry),
                        None => by_tag.push((tag, vec![entry])),
                    }
                }
            }
            by_tag.sort_by(|(a, _), (b, _)| {
                a.name
                    .to_lowercase()
                    .cmp(&b.name.to_lowercase())
                    .then(a.id.cmp(&b.id))
            });
            let mut groups: Vec<NoteGroup<'_>> = by_tag
                .into_iter()
                .map(|(tag, notes)| NoteGroup {
                    name: crate::destinations::human_file_name(&tag.name),
                    title: tag.name.trim().to_string(),
                    tag: Some(tag.name.clone()),
                    notes,
                })
                .collect();
            if !untagged.is_empty() {
                groups.push(NoteGroup {
                    name: UNTAGGED_NAME.to_string(),
                    title: UNTAGGED_NAME.to_string(),
                    tag: None,
                    notes: untagged,
                });
            }
            groups
        }
    }
}

/// One file of a grouped export, in `format`: what a per-tag or one-file
/// export writes. Word and Google Docs: a `.docx` under the group's title.
/// Obsidian: a `.md` with the group's properties and a `## ` section per
/// note. Notion: a `.md` page with a `# ` section per note. PDF: one PDF,
/// a rule between notes. `images` is the app's images folder, which a Word
/// file and a PDF take their pictures from.
#[cfg(feature = "docx")]
pub fn group_bytes(
    group: &NoteGroup<'_>,
    format: ExportFormat,
    typeface: Typeface,
    images: Option<&std::path::Path>,
) -> Result<Vec<u8>> {
    use crate::destinations;
    let notes: Vec<(&Note, &[Tag])> = group.notes.iter().map(|(n, t)| (n, &t[..])).collect();
    match format {
        ExportFormat::Word | ExportFormat::GoogleDocs => {
            destinations::notes_to_docx(&group.title, &notes, typeface, images)
        }
        ExportFormat::Obsidian => {
            Ok(destinations::notes_to_obsidian(group.tag.as_deref(), &notes).into_bytes())
        }
        ExportFormat::Notion => Ok(destinations::notes_to_portable_markdown(&notes).into_bytes()),
        // One PDF of many notes, set like each note's own.
        #[cfg(feature = "pdf")]
        ExportFormat::Pdf => crate::pdf::notes_to_pdf(&group.title, &notes, images, typeface),
        other => Err(Error::Export(format!(
            "{other:?} exports a file per note only"
        ))),
    }
}

/// Renders one note in the requested format. The shell writes the bytes to
/// wherever the user chose (a dialog-picked file, or one file per note in a
/// folder for "export everything") — this function only ever produces bytes,
/// never touches a filesystem, so it is testable without one.
pub fn note_to_bytes(note: &Note, tags: &[Tag], format: ExportFormat) -> Result<Vec<u8>> {
    note_to_bytes_with(note, tags, &[], format)
}

/// [`note_to_bytes`] with the note's reminders written in, as an export
/// carries them. Sync files never do.
pub fn note_to_bytes_with(
    note: &Note,
    tags: &[Tag],
    reminders: &[Reminder],
    format: ExportFormat,
) -> Result<Vec<u8>> {
    let mut fm = front_matter_of(note, tags);
    fm.reminders = ReminderLine::of(reminders);
    match format {
        ExportFormat::Markdown => Ok(front_matter_to_markdown(&fm, &note.body_md).into_bytes()),
        ExportFormat::Json => Ok(front_matter_to_json(fm, &note.body_md)?.into_bytes()),
        ExportFormat::Pdf => note_to_pdf_bytes(note, tags),
        _ => destination_bytes(note, tags, format, None, Typeface::default()),
    }
}

/// Any format: Pinlo's own with the note's reminders, or a destination's
/// (the shell's one way in for both).
pub fn destination_bytes_or_own(
    note: &Note,
    tags: &[Tag],
    reminders: &[Reminder],
    format: ExportFormat,
    images: Option<&std::path::Path>,
    typeface: Typeface,
) -> Result<Vec<u8>> {
    if format.is_destination() {
        destination_bytes(note, tags, format, images, typeface)
    } else if format == ExportFormat::Pdf {
        pdf_bytes(note, tags, images, typeface)
    } else {
        note_to_bytes_with(note, tags, reminders, format)
    }
}

/// A PDF in `typeface` with its pictures.
#[cfg(feature = "pdf")]
fn pdf_bytes(
    note: &Note,
    tags: &[Tag],
    images: Option<&std::path::Path>,
    typeface: Typeface,
) -> Result<Vec<u8>> {
    crate::pdf::note_to_pdf(note, tags, images, typeface)
}

#[cfg(not(feature = "pdf"))]
fn pdf_bytes(
    note: &Note,
    tags: &[Tag],
    _images: Option<&std::path::Path>,
    _typeface: Typeface,
) -> Result<Vec<u8>> {
    note_to_pdf_bytes(note, tags)
}

/// A note for a destination; `images` is the app's images folder, which a
/// Word file takes its pictures from, and `typeface` the pair it is set in.
#[cfg(feature = "docx")]
pub fn destination_bytes(
    note: &Note,
    tags: &[Tag],
    format: ExportFormat,
    images: Option<&std::path::Path>,
    typeface: Typeface,
) -> Result<Vec<u8>> {
    use crate::destinations;
    match format {
        ExportFormat::Obsidian => Ok(destinations::note_to_obsidian(note, tags).into_bytes()),
        ExportFormat::Notion => {
            Ok(destinations::note_to_portable_markdown(note, tags).into_bytes())
        }
        ExportFormat::Word | ExportFormat::GoogleDocs => {
            destinations::note_to_docx(note, tags, images, typeface)
        }
        other => note_to_bytes(note, tags, other),
    }
}

#[cfg(not(feature = "docx"))]
pub fn destination_bytes(
    _note: &Note,
    _tags: &[Tag],
    _format: ExportFormat,
    _images: Option<&std::path::Path>,
    _typeface: Typeface,
) -> Result<Vec<u8>> {
    Err(Error::Export(
        "this build exports only Markdown, JSON and PDF".into(),
    ))
}

/// One of a note's tags that is an attachment tag, as the
/// front matter and the JSON export carry it: the tag's name (tags travel by
/// name), its kind and its one attachment. A normal tag is only its name in
/// `tags`; a file written before V11 has none of these and its tags import
/// as normal tags.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct TagAttachment {
    pub name: String,
    pub kind: TagKind,
    pub platform: String,
    pub target: String,
    pub label: String,
}

impl TagAttachment {
    pub fn attachment(&self) -> Attachment {
        Attachment {
            platform: self.platform.clone(),
            target: self.target.clone(),
            label: self.label.clone(),
        }
    }
}

fn tag_attachments_of(tags: &[Tag]) -> Vec<TagAttachment> {
    tags.iter()
        .filter_map(|t| {
            let a = t.attachment()?;
            Some(TagAttachment {
                name: t.name.clone(),
                kind: t.kind,
                platform: a.platform,
                target: a.target,
                label: a.label,
            })
        })
        .collect()
}

/// Everything about a note except its body — what lives in the front matter.
/// The body is the Markdown that follows the closing `---`, not a
/// front-matter field, so a human opening the file in a text editor edits
/// Markdown, not YAML-escaped text.
#[derive(Debug, Clone, PartialEq)]
pub struct NoteFrontMatter {
    pub id: String,
    pub kind: NoteKind,
    pub title: String,
    pub tags: Vec<String>,
    /// F1.6. The attachment tags among `tags`, written only when there is
    /// one, so a note with only normal tags writes the file it always did.
    pub tag_attachments: Vec<TagAttachment>,
    pub checklist: Vec<ChecklistItem>,
    pub color: String,
    pub opacity: f32,
    pub pinned: bool,
    /// F1.2. A file written before the split has no `on_desktop` line; it
    /// reads back as `pinned`, which is what that note's desktop state was.
    pub on_desktop: bool,
    /// F1.5. Written only when set, so an unattached note's file
    /// is unchanged and an older file reads back unattached.
    pub attachment: Option<Attachment>,
    /// F1.7. The square's emoji; written only when set, so a note without
    /// one writes the file it always did and an older file reads back without.
    pub emoji: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub device_id: String,
    pub version_vector: VersionVector,
    /// The note's pictures, which folder sync
    /// and export carry beside the file in a `pictures` folder. Always
    /// written, `[]` included, so a picture removed on one device is removed
    /// on the other; `None` when a file written before has no line for it,
    /// and a reader then keeps the pictures it has.
    pub images: Option<Vec<NoteImage>>,
    /// Written so an export says it; sync and import don't act on
    /// it (archive state does not travel at launch).
    pub archived: bool,
    /// An export's reminders, for a reader. Sync files carry none.
    pub reminders: Vec<ReminderLine>,
}

/// A reminder as an export writes it: when it is next due, and its
/// repeat rule if it repeats.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ReminderLine {
    pub at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule: Option<String>,
}

impl ReminderLine {
    /// The reminders worth writing: those not yet done.
    pub fn of(reminders: &[Reminder]) -> Vec<ReminderLine> {
        reminders
            .iter()
            .filter(|r| r.state != ReminderState::Completed)
            .map(|r| ReminderLine {
                at: r.fire_at,
                rule: r.rrule.clone(),
            })
            .collect()
    }
}

/// A parsed Markdown export/sync file: front matter plus the body that
/// followed it.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedNote {
    pub front_matter: NoteFrontMatter,
    pub body_md: String,
}

fn front_matter_of(note: &Note, tags: &[Tag]) -> NoteFrontMatter {
    NoteFrontMatter {
        id: note.id.clone(),
        kind: note.kind,
        title: note.title.clone(),
        tags: tags.iter().map(|t| t.name.clone()).collect(),
        tag_attachments: tag_attachments_of(tags),
        checklist: note.checklist.clone(),
        color: note.color.clone(),
        opacity: note.opacity,
        pinned: note.pinned,
        on_desktop: note.on_desktop,
        attachment: note.attachment(),
        emoji: note.emoji.clone(),
        created_at: note.created_at,
        updated_at: note.updated_at,
        device_id: note.device_id.clone(),
        version_vector: note.version_vector.clone(),
        images: Some(note.images.clone()),
        archived: note.archived_at.is_some(),
        reminders: Vec::new(),
    }
}

// ---------------------------------------------------------------------------
// Markdown + YAML front matter
// ---------------------------------------------------------------------------

/// A note's file name without its extension, for export and folder sync:
///  lower case, letters and digits in any script kept (an Urdu or
/// Japanese title used to become `untitled`), everything else a single `-`,
/// at most 80 characters. Never empty, and never a name Windows reserves
/// (`con`, `nul`, `com1`…).
pub fn file_stem(title: &str) -> String {
    let mut stem = String::new();
    let mut last_was_dash = false;
    for ch in title.chars().flat_map(|c| c.to_lowercase()) {
        if ch.is_alphanumeric() {
            stem.push(ch);
            last_was_dash = false;
        } else if !last_was_dash && !stem.is_empty() {
            stem.push('-');
            last_was_dash = true;
        }
        if stem.chars().count() >= 80 {
            break;
        }
    }
    let stem = stem.trim_end_matches('-').to_string();
    const RESERVED: [&str; 22] = [
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
        "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    if stem.is_empty() {
        "untitled".to_string()
    } else if RESERVED.contains(&stem.as_str()) {
        format!("{stem}-note")
    } else {
        stem
    }
}

/// Renders a note as `---\n<front matter>\n---\n<body>`. This exact function
/// is also what `crate::sync` writes to the sync folder.
pub fn note_to_markdown(note: &Note, tags: &[Tag]) -> String {
    front_matter_to_markdown(&front_matter_of(note, tags), &note.body_md)
}

pub fn front_matter_to_markdown(fm: &NoteFrontMatter, body_md: &str) -> String {
    let mut out = String::from("---\n");
    out.push_str(&scalar_line("id", &fm.id));
    out.push_str(&scalar_line("kind", fm.kind.as_str()));
    out.push_str(&scalar_line("title", &fm.title));
    out.push_str(&string_list_block("tags", &fm.tags));
    out.push_str(&tag_apps_block(&fm.tag_attachments));
    out.push_str(&checklist_block(&fm.checklist));
    out.push_str(&scalar_line("color", &fm.color));
    out.push_str(&format!("opacity: {}\n", format_f32(fm.opacity)));
    out.push_str(&format!("pinned: {}\n", fm.pinned));
    out.push_str(&format!("on_desktop: {}\n", fm.on_desktop));
    if let Some(a) = &fm.attachment {
        out.push_str(&scalar_line("attached_platform", &a.platform));
        out.push_str(&scalar_line("attached_target", &a.target));
        out.push_str(&scalar_line("attached_label", &a.label));
    }
    if let Some(emoji) = &fm.emoji {
        out.push_str(&scalar_line("emoji", emoji));
    }
    out.push_str(&format!("created_at: {}\n", fm.created_at));
    out.push_str(&format!("updated_at: {}\n", fm.updated_at));
    out.push_str(&scalar_line("device_id", &fm.device_id));
    out.push_str(&version_vector_block(&fm.version_vector));
    if let Some(images) = &fm.images {
        out.push_str(&images_block(images));
    }
    if fm.archived {
        out.push_str("archived: true\n");
    }
    out.push_str(&reminders_block(&fm.reminders));
    out.push_str("---\n");
    out.push_str(body_md);
    out
}

/// Formats a float the way Rust's `Display` for `f32` never quite promises
/// to stay stable on: fixed rules so the same value always prints the same
/// bytes. `1.0` and `0.85` both come out with a decimal point, never in
/// scientific notation, at the precision that round-trips a real `f32`.
fn format_f32(value: f32) -> String {
    // `f32::MAX_10_EXP` numbers need at most 9 significant decimal digits to
    // round-trip; `{:.9}` then trims trailing zeros without leaving fewer
    // than one after the point.
    let precise = format!("{value:.9}");
    let trimmed = precise.trim_end_matches('0');
    let trimmed = trimmed
        .strip_suffix('.')
        .map(|s| s.to_string())
        .unwrap_or_else(|| trimmed.to_string());
    if trimmed.contains('.') {
        trimmed
    } else {
        format!("{trimmed}.0")
    }
}

fn scalar_line(key: &str, value: &str) -> String {
    format!("{key}: {}\n", yaml_quote(value))
}

/// Double-quoted YAML scalar, escaped so the parser below (and any other
/// YAML reader) recovers exactly `value` — including newlines, quotes and
/// backslashes, none of which are common in a note title or a tag name but
/// none of which should be able to corrupt the file if they show up.
fn yaml_quote(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\x{:02x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Reverses [`yaml_quote`]. `quoted` includes the surrounding `"` pair.
fn yaml_unquote(quoted: &str) -> Result<String> {
    let inner = quoted
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .ok_or_else(|| Error::Invalid(format!("expected a quoted scalar, got: {quoted}")))?;

    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('\\') => out.push('\\'),
            Some('"') => out.push('"'),
            Some('n') => out.push('\n'),
            Some('r') => out.push('\r'),
            Some('t') => out.push('\t'),
            Some('x') => {
                let hex: String = chars.by_ref().take(2).collect();
                let code = u32::from_str_radix(&hex, 16)
                    .map_err(|_| Error::Invalid(format!("bad \\x escape in: {quoted}")))?;
                out.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
            }
            other => {
                return Err(Error::Invalid(format!(
                    "unknown escape \\{other:?} in: {quoted}"
                )))
            }
        }
    }
    Ok(out)
}

fn string_list_block(key: &str, items: &[String]) -> String {
    if items.is_empty() {
        return format!("{key}: []\n");
    }
    let mut out = format!("{key}:\n");
    for item in items {
        out.push_str(&format!("  - {}\n", yaml_quote(item)));
    }
    out
}

/// `tag_apps:` — one entry per attachment tag; nothing at all when there
/// is none.
fn tag_apps_block(items: &[TagAttachment]) -> String {
    if items.is_empty() {
        return String::new();
    }
    let mut out = "tag_apps:\n".to_string();
    for item in items {
        out.push_str(&format!("  - name: {}\n", yaml_quote(&item.name)));
        out.push_str(&format!("    kind: {}\n", yaml_quote(item.kind.as_str())));
        out.push_str(&format!("    platform: {}\n", yaml_quote(&item.platform)));
        out.push_str(&format!("    target: {}\n", yaml_quote(&item.target)));
        out.push_str(&format!("    label: {}\n", yaml_quote(&item.label)));
    }
    out
}

fn checklist_block(items: &[ChecklistItem]) -> String {
    if items.is_empty() {
        return "checklist: []\n".to_string();
    }
    let mut out = "checklist:\n".to_string();
    for item in items {
        out.push_str(&format!("  - id: {}\n", yaml_quote(&item.id)));
        out.push_str(&format!("    text: {}\n", yaml_quote(&item.text)));
        out.push_str(&format!("    done: {}\n", item.done));
        if item.depth > 0 {
            out.push_str(&format!("    depth: {}\n", item.depth));
        }
    }
    out
}

fn images_block(images: &[NoteImage]) -> String {
    if images.is_empty() {
        return "images: []\n".to_string();
    }
    let mut out = String::from("images:\n");
    for image in images {
        out.push_str(&format!("  - id: {}\n", yaml_quote(&image.id)));
        out.push_str(&format!("    file: {}\n", yaml_quote(&image.file)));
        out.push_str(&format!("    width: {}\n", image.width));
        out.push_str(&format!("    height: {}\n", image.height));
    }
    out
}

fn reminders_block(reminders: &[ReminderLine]) -> String {
    if reminders.is_empty() {
        return String::new();
    }
    let mut out = String::from("reminders:\n");
    for reminder in reminders {
        out.push_str(&format!("  - at: {}\n", reminder.at));
        if let Some(rule) = &reminder.rule {
            out.push_str(&format!("    rule: {}\n", yaml_quote(rule)));
        }
    }
    out
}

fn version_vector_block(vector: &VersionVector) -> String {
    if vector.0.is_empty() {
        return "version_vector: {}\n".to_string();
    }
    let mut out = "version_vector:\n".to_string();
    // `VersionVector` is a `BTreeMap`, so this is already deterministic order.
    for (device, count) in &vector.0 {
        out.push_str(&format!("  {}: {count}\n", yaml_quote(device)));
    }
    out
}

/// Parses what [`note_to_markdown`] / [`front_matter_to_markdown`] writes.
pub fn markdown_to_import(text: &str) -> Result<ImportedNote> {
    // Lines with their endings, so the body can be cut out of `text` as the
    // exact bytes after the closing fence (`str::lines` turned CRLF
    // into LF and dropped a trailing newline). A front-matter line is read
    // without its `\n` or `\r\n`, so a file a Windows editor saved with CRLF
    // still reads.
    let mut lines = text.split_inclusive('\n');
    let content = |line: &'_ str| -> String {
        let line = line.strip_suffix('\n').unwrap_or(line);
        line.strip_suffix('\r').unwrap_or(line).to_string()
    };

    let first = lines.next().map(content).unwrap_or_default();
    if first != "---" {
        return Err(Error::Invalid(
            "expected the file to open with a `---` front-matter fence".to_string(),
        ));
    }

    let mut fm_lines: Vec<String> = Vec::new();
    let mut body_start = None;
    let mut offset = text.split_inclusive('\n').next().map_or(0, str::len);
    for line in lines {
        offset += line.len();
        let line = content(line);
        if line == "---" {
            body_start = Some(offset);
            break;
        }
        fm_lines.push(line);
    }
    let Some(body_start) = body_start else {
        return Err(Error::Invalid(
            "front matter was never closed with a `---` line".to_string(),
        ));
    };
    let body_md = text[body_start..].to_string();

    let fm_lines: Vec<&str> = fm_lines.iter().map(String::as_str).collect();
    let front_matter = parse_front_matter(&fm_lines)?;
    Ok(ImportedNote {
        front_matter,
        body_md,
    })
}

fn parse_front_matter(lines: &[&str]) -> Result<NoteFrontMatter> {
    let mut i = 0;
    let mut id = None;
    let mut kind = None;
    let mut title = None;
    let mut tags = Vec::new();
    let mut tag_attachments = Vec::new();
    let mut checklist = Vec::new();
    let mut color = None;
    let mut opacity = None;
    let mut pinned = None;
    let mut on_desktop = None;
    let mut attached_platform = None;
    let mut attached_target = None;
    let mut attached_label = None;
    let mut emoji = None;
    let mut created_at = None;
    let mut updated_at = None;
    let mut device_id = None;
    let mut version_vector = VersionVector::new();
    let mut images = None;
    let mut archived = false;
    let mut reminders = Vec::new();

    while i < lines.len() {
        let line = lines[i];
        let Some((key, rest)) = line.split_once(':') else {
            i += 1;
            continue;
        };
        let rest = rest.trim_start();

        match key {
            "id" => id = Some(yaml_unquote(rest)?),
            "kind" => {
                let s = yaml_unquote(rest)?;
                kind = Some(
                    NoteKind::parse(&s).ok_or_else(|| Error::Invalid(format!("bad kind: {s}")))?,
                );
            }
            "title" => title = Some(yaml_unquote(rest)?),
            "color" => color = Some(yaml_unquote(rest)?),
            "opacity" => {
                opacity = Some(
                    rest.parse::<f32>()
                        .map_err(|_| Error::Invalid(format!("bad opacity: {rest}")))?,
                )
            }
            "pinned" => {
                pinned = Some(
                    rest.parse::<bool>()
                        .map_err(|_| Error::Invalid(format!("bad pinned: {rest}")))?,
                )
            }
            "on_desktop" => {
                on_desktop = Some(
                    rest.parse::<bool>()
                        .map_err(|_| Error::Invalid(format!("bad on_desktop: {rest}")))?,
                )
            }
            "created_at" => {
                created_at = Some(
                    rest.parse::<i64>()
                        .map_err(|_| Error::Invalid(format!("bad created_at: {rest}")))?,
                )
            }
            "updated_at" => {
                updated_at = Some(
                    rest.parse::<i64>()
                        .map_err(|_| Error::Invalid(format!("bad updated_at: {rest}")))?,
                )
            }
            "device_id" => device_id = Some(yaml_unquote(rest)?),
            "attached_platform" => attached_platform = Some(yaml_unquote(rest)?),
            "attached_target" => attached_target = Some(yaml_unquote(rest)?),
            "attached_label" => attached_label = Some(yaml_unquote(rest)?),
            "emoji" => emoji = crate::model::clean_emoji(&yaml_unquote(rest)?),
            "tags" => {
                if rest == "[]" {
                    i += 1;
                    continue;
                }
                i += 1;
                while i < lines.len() {
                    let Some(item) = lines[i].strip_prefix("  - ") else {
                        break;
                    };
                    tags.push(yaml_unquote(item)?);
                    i += 1;
                }
                continue;
            }
            "tag_apps" => {
                i += 1;
                while i < lines.len() {
                    let Some(name) = lines[i].strip_prefix("  - name: ") else {
                        break;
                    };
                    let name = yaml_unquote(name)?;
                    i += 1;
                    let mut field = |key: &str| -> Result<String> {
                        let prefix = format!("    {key}: ");
                        let value = lines
                            .get(i)
                            .and_then(|l| l.strip_prefix(prefix.as_str()))
                            .ok_or_else(|| {
                                Error::Invalid(format!("tag_apps entry missing {key}"))
                            })?;
                        i += 1;
                        yaml_unquote(value)
                    };
                    let kind = field("kind")?;
                    let platform = field("platform")?;
                    let target = field("target")?;
                    let label = field("label")?;
                    tag_attachments.push(TagAttachment {
                        name,
                        kind: TagKind::parse(&kind).unwrap_or(TagKind::App),
                        platform,
                        target,
                        label,
                    });
                }
                continue;
            }
            "checklist" => {
                if rest == "[]" {
                    i += 1;
                    continue;
                }
                i += 1;
                while i < lines.len() && lines[i].starts_with("  - id:") {
                    let item_id =
                        yaml_unquote(lines[i].trim_start_matches("  - id:").trim_start())?;
                    i += 1;
                    let text_line = lines
                        .get(i)
                        .and_then(|l| l.strip_prefix("    text: "))
                        .ok_or_else(|| Error::Invalid("checklist item missing text".to_string()))?;
                    let text = yaml_unquote(text_line)?;
                    i += 1;
                    let done_line = lines
                        .get(i)
                        .and_then(|l| l.strip_prefix("    done: "))
                        .ok_or_else(|| Error::Invalid("checklist item missing done".to_string()))?;
                    let done = done_line
                        .parse::<bool>()
                        .map_err(|_| Error::Invalid(format!("bad done: {done_line}")))?;
                    i += 1;
                    // Optional: written only for a nested item.
                    let mut depth = 0;
                    if let Some(depth_line) =
                        lines.get(i).and_then(|l| l.strip_prefix("    depth: "))
                    {
                        depth = depth_line
                            .parse::<u8>()
                            .map_err(|_| Error::Invalid(format!("bad depth: {depth_line}")))?;
                        i += 1;
                    }
                    checklist.push(ChecklistItem {
                        id: item_id,
                        text,
                        done,
                        depth,
                    });
                }
                continue;
            }
            "version_vector" => {
                if rest == "{}" {
                    i += 1;
                    continue;
                }
                i += 1;
                while i < lines.len() {
                    let Some(entry_line) = lines[i].strip_prefix("  ") else {
                        break;
                    };
                    let Some((dev_quoted, count_str)) = entry_line.split_once(':') else {
                        break;
                    };
                    let device = yaml_unquote(dev_quoted)?;
                    let count: u64 = count_str
                        .trim_start()
                        .parse()
                        .map_err(|_| Error::Invalid(format!("bad vector count: {count_str}")))?;
                    version_vector.0.insert(device, count);
                    i += 1;
                }
                continue;
            }
            "archived" => archived = rest == "true",
            "images" => {
                let mut list = Vec::new();
                i += 1;
                while i < lines.len() {
                    let Some(id) = lines[i].strip_prefix("  - id: ") else {
                        break;
                    };
                    let id = yaml_unquote(id)?;
                    i += 1;
                    let mut field = |key: &str| -> Result<String> {
                        let prefix = format!("    {key}: ");
                        let value = lines
                            .get(i)
                            .and_then(|l| l.strip_prefix(prefix.as_str()))
                            .ok_or_else(|| Error::Invalid(format!("images entry missing {key}")))?;
                        i += 1;
                        Ok(value.to_string())
                    };
                    let file = yaml_unquote(&field("file")?)?;
                    let width = field("width")?
                        .parse()
                        .map_err(|_| Error::Invalid("bad picture width".to_string()))?;
                    let height = field("height")?
                        .parse()
                        .map_err(|_| Error::Invalid("bad picture height".to_string()))?;
                    list.push(NoteImage {
                        id,
                        file,
                        width,
                        height,
                    });
                }
                images = Some(crate::model::clean_images(&list));
                continue;
            }
            "reminders" => {
                i += 1;
                while i < lines.len() {
                    let Some(at) = lines[i].strip_prefix("  - at: ") else {
                        break;
                    };
                    let at = at
                        .parse()
                        .map_err(|_| Error::Invalid(format!("bad reminder time: {at}")))?;
                    i += 1;
                    let rule = match lines.get(i).and_then(|l| l.strip_prefix("    rule: ")) {
                        Some(rule) => {
                            i += 1;
                            Some(yaml_unquote(rule)?)
                        }
                        None => None,
                    };
                    reminders.push(ReminderLine { at, rule });
                }
                continue;
            }
            _ => { /* unknown key: forward-compatible, ignored */ }
        }
        i += 1;
    }

    Ok(NoteFrontMatter {
        id: id.ok_or_else(|| Error::Invalid("front matter missing id".to_string()))?,
        kind: kind.ok_or_else(|| Error::Invalid("front matter missing kind".to_string()))?,
        title: title.unwrap_or_default(),
        tags,
        tag_attachments,
        checklist,
        color: color.ok_or_else(|| Error::Invalid("front matter missing color".to_string()))?,
        opacity: opacity.unwrap_or(1.0),
        pinned: pinned.unwrap_or(false),
        on_desktop: on_desktop.unwrap_or(pinned.unwrap_or(false)),
        attachment: match (attached_platform, attached_target) {
            (Some(platform), Some(target)) => Some(Attachment {
                platform,
                target,
                label: attached_label.unwrap_or_default(),
            }),
            _ => None,
        },
        emoji,
        created_at: created_at
            .ok_or_else(|| Error::Invalid("front matter missing created_at".to_string()))?,
        updated_at: updated_at
            .ok_or_else(|| Error::Invalid("front matter missing updated_at".to_string()))?,
        device_id: device_id
            .ok_or_else(|| Error::Invalid("front matter missing device_id".to_string()))?,
        images,
        archived,
        reminders,
        version_vector,
    })
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct JsonExport {
    id: String,
    kind: NoteKind,
    title: String,
    body_md: String,
    tags: Vec<String>,
    /// F1.6. Left out when no tag is an attachment tag; absent in older
    /// exports, whose tags then import as normal tags.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tag_attachments: Vec<TagAttachment>,
    checklist: Vec<ChecklistItem>,
    color: String,
    opacity: f32,
    pinned: bool,
    /// Absent in an export written before F1.2; `json_to_import` then uses `pinned`.
    #[serde(default)]
    on_desktop: Option<bool>,
    /// F1.5. Left out when unattached; absent in older exports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    attachment: Option<Attachment>,
    /// F1.7. Left out when the note has none; absent in older exports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    emoji: Option<String>,
    created_at: i64,
    updated_at: i64,
    device_id: String,
    version_vector: VersionVector,
    /// Absent in older exports, which then keep what they have.
    #[serde(default)]
    images: Option<Vec<NoteImage>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    archived: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    reminders: Vec<ReminderLine>,
}

pub fn note_to_json(note: &Note, tags: &[Tag]) -> Result<String> {
    front_matter_to_json(front_matter_of(note, tags), &note.body_md)
}

fn front_matter_to_json(fm: NoteFrontMatter, body_md: &str) -> Result<String> {
    let export = JsonExport {
        id: fm.id,
        kind: fm.kind,
        title: fm.title,
        body_md: body_md.to_string(),
        tags: fm.tags,
        tag_attachments: fm.tag_attachments,
        checklist: fm.checklist,
        color: fm.color,
        opacity: fm.opacity,
        pinned: fm.pinned,
        on_desktop: Some(fm.on_desktop),
        attachment: fm.attachment,
        emoji: fm.emoji,
        created_at: fm.created_at,
        updated_at: fm.updated_at,
        device_id: fm.device_id,
        version_vector: fm.version_vector,
        images: fm.images,
        archived: fm.archived,
        reminders: fm.reminders,
    };
    Ok(serde_json::to_string_pretty(&export)?)
}

pub fn json_to_import(text: &str) -> Result<ImportedNote> {
    let export: JsonExport = serde_json::from_str(text)?;
    Ok(ImportedNote {
        front_matter: NoteFrontMatter {
            id: export.id,
            kind: export.kind,
            title: export.title,
            tags: export.tags,
            tag_attachments: export.tag_attachments,
            checklist: export.checklist,
            color: export.color,
            opacity: export.opacity,
            pinned: export.pinned,
            on_desktop: export.on_desktop.unwrap_or(export.pinned),
            attachment: export.attachment,
            emoji: export.emoji.as_deref().and_then(crate::model::clean_emoji),
            created_at: export.created_at,
            updated_at: export.updated_at,
            device_id: export.device_id,
            version_vector: export.version_vector,
            images: export.images.map(|list| crate::model::clean_images(&list)),
            archived: export.archived,
            reminders: export.reminders,
        },
        body_md: export.body_md,
    })
}

/// Parses an exported file back into a note, choosing the format from its
/// extension (case-insensitive). PDF is export-only — a document renderer
/// has no reverse direction, so importing one is not offered.
pub fn import_bytes(text: &str, extension: &str) -> Result<ImportedNote> {
    match extension.to_ascii_lowercase().as_str() {
        "md" | "markdown" => markdown_to_import(text),
        "json" => json_to_import(text),
        other => Err(Error::Invalid(format!("cannot import a .{other} file"))),
    }
}

/// What Import takes: Pinlo's own `.md` and `.json`, and a plain
/// Markdown file as any other app writes it, with no front matter. A plain
/// file becomes a Complex note (it is Markdown), titled by its first `#`
/// heading, which leaves the body, or else by its file name.
pub fn import_file_text(text: &str, extension: &str, file_stem: &str) -> Result<ImportedNote> {
    let markdown = matches!(extension.to_ascii_lowercase().as_str(), "md" | "markdown");
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if markdown && !text.starts_with("---") {
        return Ok(plain_markdown_to_import(text, file_stem));
    }
    match import_bytes(text, extension) {
        Ok(imported) => Ok(imported),
        // Another app's front matter (Obsidian and most Markdown apps write
        // one): found on Mint, refused while the Import card
        // promises Markdown from any app. Its `title:` names the note; the
        // rest of it stays in the original file.
        Err(error) if markdown => foreign_front_matter_import(text, file_stem).ok_or(error),
        Err(error) => Err(error),
    }
}

/// A Markdown file whose front matter isn't Pinlo's: the note is the text
/// after it, titled by its `title:` if it has one, else as a plain file is.
/// `None` when the opening `---` never closes.
fn foreign_front_matter_import(text: &str, file_stem: &str) -> Option<ImportedNote> {
    let mut lines = text.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut title = None;
    let mut closed = false;
    for line in lines.by_ref() {
        let line = line.trim_end();
        if line == "---" || line == "..." {
            closed = true;
            break;
        }
        if let Some(value) = line.strip_prefix("title:") {
            let value = value.trim();
            let unquoted = value
                .strip_prefix('"')
                .and_then(|v| v.strip_suffix('"'))
                .or_else(|| value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
                .unwrap_or(value);
            if !unquoted.is_empty() {
                title = Some(unquoted.to_string());
            }
        }
    }
    if !closed {
        return None;
    }
    let body = lines.collect::<Vec<_>>().join("\n");
    let mut imported = plain_markdown_to_import(&body, file_stem);
    if let Some(title) = title {
        imported.front_matter.title = title;
        imported.body_md = body.trim_start_matches('\n').to_string();
    }
    Some(imported)
}

fn plain_markdown_to_import(text: &str, file_stem: &str) -> ImportedNote {
    let mut lines = text.lines();
    let first = lines.by_ref().find(|line| !line.trim().is_empty());
    let (title, body) = match first.and_then(|line| line.trim().strip_prefix("# ")) {
        Some(heading) => (
            heading.trim().to_string(),
            lines.collect::<Vec<_>>().join("\n"),
        ),
        None => (file_stem.trim().to_string(), text.to_string()),
    };
    let now = crate::model::now_ms();
    ImportedNote {
        front_matter: NoteFrontMatter {
            id: crate::model::new_id(),
            kind: NoteKind::Complex,
            title,
            tags: Vec::new(),
            tag_attachments: Vec::new(),
            checklist: Vec::new(),
            color: crate::model::DEFAULT_NOTE_COLOR.to_string(),
            opacity: 1.0,
            pinned: false,
            on_desktop: false,
            attachment: None,
            emoji: None,
            created_at: now,
            updated_at: now,
            device_id: String::new(),
            version_vector: VersionVector::new(),
            images: None,
            archived: false,
            reminders: Vec::new(),
        },
        body_md: body.trim_start_matches('\n').to_string(),
    }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/// A note as a PDF in the default typeface pair, without its pictures:
/// [`crate::pdf::note_to_pdf`] is the full version the desktop export uses.
#[cfg(feature = "pdf")]
pub fn note_to_pdf_bytes(note: &Note, tags: &[Tag]) -> Result<Vec<u8>> {
    crate::pdf::note_to_pdf(note, tags, None, Typeface::default())
}

/// Stand-in when the `pdf` feature is off (the `indexeddb`/web build — see
/// the feature's doc comment in `Cargo.toml`), so `note_to_bytes`'s match
/// arm compiles on every feature combination rather than needing its own
/// `cfg`.
#[cfg(not(feature = "pdf"))]
pub fn note_to_pdf_bytes(_note: &Note, _tags: &[Tag]) -> Result<Vec<u8>> {
    Err(Error::Export(
        "PDF export is not available in this build".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::VersionVector;

    fn sample_note() -> Note {
        let mut vv = VersionVector::new();
        vv.bump("desktop");
        vv.bump("laptop");
        vv.bump("laptop");

        Note {
            id: "note-1".into(),
            kind: NoteKind::Complex,
            title: "Groceries: \"weekly\" run\nwith a line break".into(),
            body_md: "# Heading\n\nBuy milk.\n\nAnd bread — don't forget the \\backslash\\.".into(),
            checklist: vec![
                ChecklistItem {
                    id: "c1".into(),
                    text: "Milk".into(),
                    done: true,
                    depth: 0,
                },
                ChecklistItem {
                    id: "c2".into(),
                    text: "Bread \"sourdough\"".into(),
                    done: false,
                    // Nested, so the round-trip tests carry depth through export.
                    depth: 1,
                },
            ],
            color: "#FFF4B8".into(),
            opacity: 0.85,
            pinned: true,
            on_desktop: true,
            locked: false,
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_100_000,
            archived_at: None,
            trashed_at: None,
            device_id: "device-a".into(),
            version_vector: vv,
            overlay_x: None,
            overlay_y: None,
            overlay_w: None,
            overlay_h: None,
            overlay_open: false,
            overlay_full: false,
            overlay_picture: 0,
            overlay_text: false,
            images: Vec::new(),
            sort_index: 0.0,
            opened_at: None,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
            emoji: None,
        }
    }

    fn sample_tags() -> Vec<Tag> {
        vec![
            Tag {
                id: "t1".into(),
                name: "shopping".into(),
                color: "#abc".into(),
                kind: crate::model::TagKind::Manual,
                ..Default::default()
            },
            Tag {
                id: "t2".into(),
                name: "weekly".into(),
                color: "#def".into(),
                kind: crate::model::TagKind::Manual,
                ..Default::default()
            },
        ]
    }

    #[test]
    fn markdown_round_trip_is_byte_identical() {
        let note = sample_note();
        let tags = sample_tags();

        let exported_once = note_to_markdown(&note, &tags);
        let imported = markdown_to_import(&exported_once).expect("parses");

        let reconstructed = front_matter_to_markdown(&imported.front_matter, &imported.body_md);

        assert_eq!(
            exported_once, reconstructed,
            "export -> import -> export must be byte-identical"
        );
    }

    /// The body is read back byte for byte — `str::lines` turned
    /// CRLF into LF and dropped one trailing newline, so the round trip was
    /// not byte-identical for such a body (the plan's bar).
    #[test]
    fn markdown_round_trip_keeps_line_endings_and_trailing_newlines() {
        let tags = sample_tags();
        for body in [
            "ends with a newline\n",
            "ends with two\n\n",
            "crlf\r\nlines\r\n",
            "lone\rcr",
            "\n",
            "",
            "---\nlooks like a fence\n---\n",
        ] {
            let mut note = sample_note();
            note.body_md = body.to_string();
            let exported = note_to_markdown(&note, &tags);
            let imported = markdown_to_import(&exported).expect("parses");
            assert_eq!(imported.body_md, body, "{body:?}");
            assert_eq!(
                front_matter_to_markdown(&imported.front_matter, &imported.body_md),
                exported,
                "{body:?}"
            );
        }
    }

    /// A file a Windows editor saved with CRLF throughout still reads: its
    /// front matter as before, its body as the bytes it holds.
    #[test]
    fn a_hand_edited_crlf_file_still_reads() {
        let note = sample_note();
        let lf = note_to_markdown(&note, &sample_tags());
        let crlf = lf.replace('\n', "\r\n") + "more\r\n";
        let imported = markdown_to_import(&crlf).expect("parses");
        assert_eq!(imported.front_matter.title, note.title);
        assert_eq!(
            imported.body_md,
            format!("{}more\r\n", note.body_md.replace('\n', "\r\n"))
        );
    }

    fn tags_with_an_attachment_tag() -> Vec<Tag> {
        let mut tags = sample_tags();
        tags[1].set_attachment(Some(Attachment {
            platform: "windows".into(),
            target: "code.exe".into(),
            label: "Code \"Insiders\"".into(),
        }));
        tags
    }

    /// An attachment tag's kind and attachment travel in `tag_apps:`
    /// (Markdown) and `tag_attachments` (JSON), and both round-trip.
    #[test]
    fn an_attachment_tag_round_trips_in_markdown_and_json() {
        let note = sample_note();
        let tags = tags_with_an_attachment_tag();

        let text = note_to_markdown(&note, &tags);
        assert!(text.contains("tag_apps:\n  - name: \"weekly\"\n    kind: \"app\"\n"));
        let imported = markdown_to_import(&text).expect("parses");
        let expected = vec![TagAttachment {
            name: "weekly".into(),
            kind: TagKind::App,
            platform: "windows".into(),
            target: "code.exe".into(),
            label: "Code \"Insiders\"".into(),
        }];
        assert_eq!(imported.front_matter.tag_attachments, expected);
        assert_eq!(imported.front_matter.tags, vec!["shopping", "weekly"]);
        assert_eq!(
            front_matter_to_markdown(&imported.front_matter, &imported.body_md),
            text
        );

        let json = note_to_json(&note, &tags).expect("json");
        let imported = json_to_import(&json).expect("parses");
        assert_eq!(imported.front_matter.tag_attachments, expected);
    }

    /// A note with only normal tags writes no `tag_apps:` and no
    /// `tag_attachments`, so its file is what it was before V11; an older
    /// file reads every tag as a normal tag.
    #[test]
    fn normal_tags_write_the_file_they_always_did() {
        let note = sample_note();
        let text = note_to_markdown(&note, &sample_tags());
        assert!(!text.contains("tag_apps"));
        assert!(markdown_to_import(&text)
            .expect("parses")
            .front_matter
            .tag_attachments
            .is_empty());
        let json = note_to_json(&note, &sample_tags()).expect("json");
        assert!(!json.contains("tag_attachments"));
        assert!(json_to_import(&json)
            .expect("parses")
            .front_matter
            .tag_attachments
            .is_empty());
    }

    /// A file exported before F1.2 has a `pinned:` line and no `on_desktop:`
    /// one. Pinned meant "on the desktop" then, so that is what it reads as —
    /// the same backfill SQLite's V8 does.
    #[test]
    fn a_pre_split_export_reads_on_desktop_from_pinned() {
        let note = sample_note();
        let tags = sample_tags();
        let old = note_to_markdown(&note, &tags).replace("on_desktop: true\n", "");
        assert!(!old.contains("on_desktop"));
        let imported = markdown_to_import(&old).expect("parses");
        assert!(imported.front_matter.pinned);
        assert!(imported.front_matter.on_desktop);

        let json = note_to_json(&note, &tags)
            .expect("json")
            .replace("\"on_desktop\": true,\n", "");
        assert!(!json.contains("on_desktop"));
        assert!(
            json_to_import(&json)
                .expect("parses")
                .front_matter
                .on_desktop
        );
    }

    #[test]
    fn import_recovers_every_field() {
        let note = sample_note();
        let tags = sample_tags();
        let imported = markdown_to_import(&note_to_markdown(&note, &tags)).expect("parses");

        assert_eq!(imported.front_matter.id, note.id);
        assert_eq!(imported.front_matter.title, note.title);
        assert_eq!(imported.body_md, note.body_md);
        assert_eq!(imported.front_matter.tags, vec!["shopping", "weekly"]);
        assert_eq!(imported.front_matter.checklist, note.checklist);
        assert_eq!(imported.front_matter.color, note.color);
        assert_eq!(imported.front_matter.opacity, note.opacity);
        assert_eq!(imported.front_matter.pinned, note.pinned);
        assert_eq!(imported.front_matter.on_desktop, note.on_desktop);
        assert_eq!(imported.front_matter.created_at, note.created_at);
        assert_eq!(imported.front_matter.updated_at, note.updated_at);
        assert_eq!(imported.front_matter.device_id, note.device_id);
        assert_eq!(imported.front_matter.version_vector, note.version_vector);
    }

    /// An attached note carries its attachment through Markdown and
    /// JSON, and a file without one (every file written before V10) reads
    /// back unattached.
    #[test]
    fn the_app_attachment_round_trips_and_older_files_read_unattached() {
        let mut note = sample_note();
        let tags = sample_tags();
        let plain = note_to_markdown(&note, &tags);
        assert!(!plain.contains("attached_"));
        assert_eq!(
            markdown_to_import(&plain)
                .expect("parses")
                .front_matter
                .attachment,
            None
        );
        let plain_json = note_to_json(&note, &tags).expect("json");
        assert!(!plain_json.contains("attachment"));
        assert_eq!(
            json_to_import(&plain_json)
                .expect("parses")
                .front_matter
                .attachment,
            None
        );

        note.set_attachment(Some(Attachment {
            platform: "windows".into(),
            target: "pinlo-desktop.exe".into(),
            label: "Pinlo \"desktop\"".into(),
        }));
        let text = note_to_markdown(&note, &tags);
        let imported = markdown_to_import(&text).expect("parses");
        assert_eq!(imported.front_matter.attachment, note.attachment());
        assert_eq!(
            text,
            front_matter_to_markdown(&imported.front_matter, &imported.body_md)
        );
        let json = note_to_json(&note, &tags).expect("json");
        assert_eq!(
            json_to_import(&json)
                .expect("parses")
                .front_matter
                .attachment,
            note.attachment()
        );
    }

    #[test]
    fn empty_tags_and_checklist_round_trip() {
        let mut note = sample_note();
        note.checklist.clear();
        let text = note_to_markdown(&note, &[]);
        let imported = markdown_to_import(&text).expect("parses");
        assert_eq!(imported.front_matter.tags, Vec::<String>::new());
        assert_eq!(imported.front_matter.checklist, Vec::new());

        let reconstructed = front_matter_to_markdown(&imported.front_matter, &imported.body_md);
        assert_eq!(text, reconstructed);
    }

    #[test]
    fn a_body_containing_a_fence_line_does_not_confuse_the_parser() {
        let mut note = sample_note();
        note.body_md = "before\n---\nafter, still body".into();
        let text = note_to_markdown(&note, &[]);
        let imported = markdown_to_import(&text).expect("parses");
        assert_eq!(imported.body_md, note.body_md);
    }

    #[test]
    fn json_round_trip_recovers_every_field() {
        let note = sample_note();
        let tags = sample_tags();
        let json = note_to_json(&note, &tags).expect("serialises");
        let imported = json_to_import(&json).expect("parses");

        assert_eq!(imported.front_matter.id, note.id);
        assert_eq!(imported.body_md, note.body_md);
        assert_eq!(imported.front_matter.tags, vec!["shopping", "weekly"]);
        assert_eq!(imported.front_matter.checklist, note.checklist);
        assert_eq!(imported.front_matter.version_vector, note.version_vector);
    }

    #[test]
    #[cfg(feature = "pdf")]
    fn pdf_export_produces_a_valid_looking_document() {
        let note = sample_note();
        let tags = sample_tags();
        let bytes = note_to_pdf_bytes(&note, &tags).expect("renders");
        assert!(bytes.starts_with(b"%PDF-"), "must start with a PDF header");
        assert!(bytes.len() > 200, "a real document, not an empty shell");
    }

    #[test]
    #[cfg(feature = "pdf")]
    fn pdf_export_handles_a_note_with_no_tags_or_checklist() {
        let mut note = sample_note();
        note.checklist.clear();
        let bytes = note_to_pdf_bytes(&note, &[]).expect("renders");
        assert!(bytes.starts_with(b"%PDF-"));
    }

    #[test]
    fn an_emoji_round_trips_through_markdown_and_json_and_is_left_out_when_unset() {
        let tags = sample_tags();
        let mut note = sample_note();
        note.emoji = Some("🛒".into());
        let md = note_to_markdown(&note, &tags);
        assert!(md.contains("emoji: \"🛒\"\n"));
        assert_eq!(
            markdown_to_import(&md)
                .expect("parses")
                .front_matter
                .emoji
                .as_deref(),
            Some("🛒")
        );
        let json = note_to_json(&note, &tags).expect("json");
        assert_eq!(
            json_to_import(&json)
                .expect("parses")
                .front_matter
                .emoji
                .as_deref(),
            Some("🛒")
        );

        note.emoji = None;
        let plain = note_to_markdown(&note, &tags);
        assert!(!plain.contains("emoji"));
        assert_eq!(
            markdown_to_import(&plain)
                .expect("parses")
                .front_matter
                .emoji,
            None
        );
        assert!(!note_to_json(&note, &tags).expect("json").contains("emoji"));
    }

    /// An export is complete. Pictures, archive state and
    /// reminders are written, and read back, in Markdown and in JSON.
    #[test]
    fn pictures_archive_and_reminders_round_trip_in_both_formats() {
        let mut note = sample_note();
        note.images = vec![NoteImage {
            id: "a1".into(),
            file: "a1.png".into(),
            width: 640,
            height: 480,
        }];
        note.archived_at = Some(1_700_000_200_000);
        let reminders = vec![ReminderLine {
            at: 1_800_000_000_000,
            rule: Some("FREQ=WEEKLY".into()),
        }];

        let mut fm = front_matter_of(&note, &[]);
        fm.reminders = reminders.clone();
        let md = front_matter_to_markdown(&fm, &note.body_md);
        assert!(
            md.contains("images:\n  - id: \"a1\"\n    file: \"a1.png\""),
            "{md}"
        );
        assert!(md.contains("archived: true\n"));
        assert!(md.contains("reminders:\n  - at: 1800000000000\n    rule: \"FREQ=WEEKLY\""));
        let back = markdown_to_import(&md).expect("markdown").front_matter;
        assert_eq!(back.images, Some(note.images.clone()));
        assert!(back.archived);
        assert_eq!(back.reminders, reminders);

        let json = front_matter_to_json(fm, &note.body_md).expect("json");
        let back = json_to_import(&json).expect("json back").front_matter;
        assert_eq!(back.images, Some(note.images.clone()));
        assert!(back.archived);
        assert_eq!(back.reminders, reminders);
    }

    /// A note without pictures writes `images: []`, so a picture removed on
    /// one device is removed on the other; a file written before has no line,
    /// and reads back as "keep what you have".
    #[test]
    fn no_pictures_is_written_and_an_older_file_keeps_what_it_has() {
        let note = sample_note();
        let md = note_to_markdown(&note, &[]);
        assert!(md.contains("images: []\n"));
        assert_eq!(
            markdown_to_import(&md).expect("read").front_matter.images,
            Some(Vec::new())
        );
        let older = md.replace("images: []\n", "");
        assert_eq!(
            markdown_to_import(&older)
                .expect("read")
                .front_matter
                .images,
            None
        );
        assert!(!md.contains("archived:") && !md.contains("reminders:"));
    }

    /// Letters in any script keep a file its name; Windows'
    /// reserved names and an empty title don't make a bad file.
    #[test]
    fn a_file_name_keeps_every_script() {
        assert_eq!(
            file_stem("Weekly Groceries: milk & bread"),
            "weekly-groceries-milk-bread"
        );
        assert_eq!(file_stem("日本語のメモ"), "日本語のメモ");
        assert_eq!(file_stem("اردو نوٹ — خریداری"), "اردو-نوٹ-خریداری");
        assert_eq!(file_stem("CON"), "con-note");
        assert_eq!(file_stem("..."), "untitled");
        assert_eq!(file_stem(&"a".repeat(200)).chars().count(), 80);
    }

    /// A plain Markdown file, as other apps write it, imports: titled
    /// by its first heading (which leaves the body), or by its file name.
    #[test]
    fn a_plain_markdown_file_imports() {
        let headed = import_file_text("\u{feff}# Trip plan\n\n- tickets\n- hotel\n", "md", "trip")
            .expect("headed");
        assert_eq!(headed.front_matter.title, "Trip plan");
        assert_eq!(headed.body_md, "- tickets\n- hotel");
        assert_eq!(headed.front_matter.kind, NoteKind::Complex);

        let bare = import_file_text("just some words", "md", "ideas").expect("bare");
        assert_eq!(bare.front_matter.title, "ideas");
        assert_eq!(bare.body_md, "just some words");

        let ours = note_to_markdown(&sample_note(), &[]);
        assert_eq!(
            import_file_text(&ours, "md", "x")
                .expect("ours")
                .front_matter
                .id,
            "note-1",
            "Pinlo's own files still read as before"
        );
    }

    /// Found on Mint: Markdown with another app's front matter
    /// (Obsidian's, most apps') was refused. Its `title:` names the note, the
    /// text after it is the body; with no title, it reads as a plain file.
    #[test]
    fn markdown_with_another_apps_front_matter_imports() {
        let obsidian =
            "---\ntitle: \"Reading list\"\ntags: [books]\naliases: []\n---\n\n# Books\n- Dune\n";
        let note = import_file_text(obsidian, "md", "reading").expect("obsidian");
        assert_eq!(note.front_matter.title, "Reading list");
        assert_eq!(note.body_md, "# Books\n- Dune");
        assert_eq!(note.front_matter.kind, NoteKind::Complex);

        let untitled = import_file_text(
            "---\ndate: 2026-11-01\n---\n# Groceries\n- milk\n",
            "md",
            "g",
        )
        .expect("untitled");
        assert_eq!(untitled.front_matter.title, "Groceries");
        assert_eq!(untitled.body_md, "- milk");

        assert!(
            import_file_text("---\ntitle: never closed\n", "md", "x").is_err(),
            "a front matter that never ends is still refused"
        );
    }

    /// A note's PDF carries each font once, compressed: under 1 MB
    /// (it was 3.5 MB), and still a PDF that opens.
    #[cfg(feature = "pdf")]
    #[test]
    fn a_pdf_is_small_and_still_opens() {
        let bytes = note_to_pdf_bytes(&sample_note(), &[]).expect("pdf");
        assert!(bytes.len() < 1_000_000, "{} bytes", bytes.len());
        assert!(bytes.starts_with(b"%PDF"));
        let doc = lopdf::Document::load_mem(&bytes).expect("it opens");
        assert_eq!(doc.get_pages().len(), 1);
    }
}

/// How Export everything splits a Word or Google Docs export.
#[cfg(all(test, feature = "docx"))]
mod grouping_tests {
    use super::*;

    fn entry(
        id: &str,
        title: &str,
        pinned: bool,
        updated_at: i64,
        tags: &[&str],
    ) -> (Note, Vec<Tag>) {
        let note = Note {
            id: id.into(),
            title: title.into(),
            pinned,
            updated_at,
            ..tests_note()
        };
        let tags = tags
            .iter()
            .map(|name| Tag {
                id: format!("tag-{name}"),
                name: (*name).into(),
                ..Default::default()
            })
            .collect();
        (note, tags)
    }

    fn tests_note() -> Note {
        serde_json::from_str(
            r##"{"id":"n","kind":"simple","title":"","body_md":"","checklist":[],"color":"#E8C86A",
            "opacity":1.0,"pinned":false,"locked":false,"created_at":0,"updated_at":0,
            "archived_at":null,"trashed_at":null,"device_id":"d","version_vector":{}}"##,
        )
        .expect("a note")
    }

    fn titles(group: &NoteGroup<'_>) -> Vec<String> {
        group.notes.iter().map(|(n, _)| n.title.clone()).collect()
    }

    fn library() -> Vec<(Note, Vec<Tag>)> {
        vec![
            entry("a", "Old work", false, 1, &["work"]),
            entry("b", "New both", false, 5, &["work", "Home"]),
            entry("c", "Pinned home", true, 2, &["Home"]),
            entry("d", "Loose", false, 3, &[]),
            entry("e", "Loose pinned", true, 0, &[]),
        ]
    }

    #[test]
    fn one_file_holds_every_note_pinned_first_then_newest() {
        let notes = library();
        let groups = group_notes(&notes, Grouping::OneFile);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].name, "Pinlo notes");
        assert_eq!(groups[0].title, "Pinlo notes");
        assert_eq!(
            titles(&groups[0]),
            [
                "Pinned home",
                "Loose pinned",
                "New both",
                "Loose",
                "Old work"
            ]
        );
    }

    #[test]
    fn per_tag_puts_a_note_in_each_of_its_tags_and_the_rest_in_untagged() {
        let notes = library();
        let groups = group_notes(&notes, Grouping::PerTag);
        let names: Vec<&str> = groups.iter().map(|g| g.name.as_str()).collect();
        assert_eq!(names, ["Home", "work", "Untagged"], "A to Z, Untagged last");
        assert_eq!(titles(&groups[0]), ["Pinned home", "New both"]);
        assert_eq!(titles(&groups[1]), ["New both", "Old work"]);
        assert_eq!(titles(&groups[2]), ["Loose pinned", "Loose"]);
        assert_eq!(groups[1].title, "work");
        let tags: Vec<Option<&str>> = groups.iter().map(|g| g.tag.as_deref()).collect();
        assert_eq!(
            tags,
            [Some("Home"), Some("work"), None],
            "Untagged is no tag"
        );
        assert!(group_notes(&notes, Grouping::OneFile)[0].tag.is_none());
    }

    /// The four destinations take a grouping, each in its own way;
    /// Pinlo's own formats go a file per note.
    #[test]
    fn a_group_is_written_in_each_destinations_own_way() {
        let notes = library();
        let groups = group_notes(&notes, Grouping::PerTag);
        let home = &groups[0];
        let text = |format| {
            String::from_utf8(group_bytes(home, format, Typeface::default(), None).expect("bytes"))
                .expect("utf-8")
        };
        let obsidian = text(ExportFormat::Obsidian);
        assert!(
            obsidian.starts_with("---\ntags:\n  - Home\nnotes: 2\n"),
            "{obsidian}"
        );
        assert!(obsidian.contains("\n## Pinned home\n") && obsidian.contains("\n## New both\n"));
        let notion = text(ExportFormat::Notion);
        assert!(notion.starts_with("# Pinned home\n"), "{notion}");
        assert!(notion.contains("\n# New both\n"));
        let word = group_bytes(home, ExportFormat::Word, Typeface::default(), None).expect("docx");
        assert!(word.starts_with(b"PK"), "a zip");

        let groupable: Vec<ExportFormat> = [
            ExportFormat::Markdown,
            ExportFormat::Json,
            ExportFormat::Pdf,
            ExportFormat::Obsidian,
            ExportFormat::Notion,
            ExportFormat::Word,
            ExportFormat::GoogleDocs,
        ]
        .into_iter()
        .filter(ExportFormat::takes_grouping)
        .collect();
        assert_eq!(
            groupable,
            [
                ExportFormat::Pdf,
                ExportFormat::Obsidian,
                ExportFormat::Notion,
                ExportFormat::Word,
                ExportFormat::GoogleDocs
            ]
        );
        let pdf = group_bytes(home, ExportFormat::Pdf, Typeface::default(), None).expect("pdf");
        assert!(pdf.starts_with(b"%PDF"), "one PDF of the group");
        assert!(group_bytes(home, ExportFormat::Markdown, Typeface::default(), None).is_err());
    }

    #[test]
    fn per_tag_names_files_as_a_person_reads_them_and_makes_no_empty_untagged() {
        let notes = vec![entry("a", "x", false, 0, &["Trip: Lahore/Karachi"])];
        let groups = group_notes(&notes, Grouping::PerTag);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].name, "Trip Lahore Karachi");
        assert_eq!(groups[0].title, "Trip: Lahore/Karachi");
    }

    #[test]
    fn per_note_is_one_group_each() {
        let notes = library();
        let groups = group_notes(&notes, Grouping::PerNote);
        assert_eq!(groups.len(), 5);
        assert!(groups.iter().all(|g| g.notes.len() == 1));
    }

    #[test]
    fn the_choices_read_as_the_ui_sends_them() {
        let read = |s: &str| serde_json::from_str::<Grouping>(s).expect("grouping");
        assert_eq!(read(r#""per_note""#), Grouping::PerNote);
        assert_eq!(read(r#""per_tag""#), Grouping::PerTag);
        assert_eq!(read(r#""one_file""#), Grouping::OneFile);
        let face = |s: &str| serde_json::from_str::<Typeface>(s).expect("typeface");
        assert_eq!(face(r#""comfortaa""#), Typeface::Comfortaa);
        assert_eq!(face(r#""outfit""#), Typeface::Outfit);
        assert_eq!(Typeface::Outfit.body(), "IBM Plex Sans");
    }
}
