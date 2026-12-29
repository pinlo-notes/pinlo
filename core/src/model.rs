//! Domain model. Deliberately free of storage concerns so the same types serve
//! the SQLite store, the future IndexedDB store, and the IPC boundary.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub type NoteId = String;
pub type TagId = String;
pub type DeviceId = String;

/// Milliseconds since the Unix epoch. The whole model uses this rather than a
/// date type so it crosses the IPC and FFI boundaries without a conversion.
pub type Timestamp = i64;

/// Defaults every store applies to a draft that leaves them unset, so a note
/// created from the web build looks identical to one created on the desktop.
pub const DEFAULT_NOTE_COLOR: &str = "#E8C86A";
pub const DEFAULT_NOTE_OPACITY: f32 = 1.0;

/// The six M1 note colours and the paper colour each one migrates to.
///
/// The new nine-colour paper ramp does not contain
/// any of them, and leaving them in place would mean two palettes rendering
/// side by side on one board — so every stored note is rewritten onto the
/// ramp. The maintainer's choice, 2026-09-28.
///
/// The pairs are ranked by hue rather than by CIE76 distance: the new ramp is
/// uniformly darker than the old pastels, which makes dE lightness-dominated
/// and would send Butter to a washed-out olive rather than to the obvious
/// yellow. Two are judgement calls — Lilac takes Mauve (the ramp's only
/// purple, not the hue-nearest Dusty Blue) and Sand takes Stone (the neutral,
/// not the warmer Amber).
///
/// Three callers, all of which a test keeps in step: the SQLite `V7`
/// migration (`sqlite::schema`), the IndexedDB store's boot-time sweep
/// (`indexeddb::persist::boot`), and `lib/colors.ts`'s `LEGACY_PAPER`, which
/// catches an *imported* note carrying an old hex long after the migration
/// has run.
pub const LEGACY_PAPER: &[(&str, &str)] = &[
    ("#FFF4B8", "#E8C86A"), // Butter -> Saffron
    ("#C7F9CC", "#B5BE8C"), // Mint   -> Sage
    ("#BFE3FF", "#9FB5C4"), // Sky    -> Dusty Blue
    ("#FFD6E0", "#C9A0B8"), // Blush  -> Mauve
    ("#E0D4FF", "#C9A0B8"), // Lilac  -> Mauve
    ("#F3E5D0", "#C3B7AC"), // Sand   -> Stone
];

/// The paper colour `color` migrates to, or `None` if it is not one of the
/// six. Case-insensitive: the hex is persisted uppercase, but an imported
/// file or a hand-edited database can hold either.
pub fn migrated_paper(color: &str) -> Option<&'static str> {
    LEGACY_PAPER
        .iter()
        .find(|(old, _)| old.eq_ignore_ascii_case(color))
        .map(|(_, new)| *new)
}

/// How long a trashed note survives before the purge job removes it.
pub const TRASH_RETENTION_DAYS: i64 = 30;
pub const TRASH_RETENTION_MS: i64 = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/// `std::time::SystemTime::now()` panics on bare `wasm32-unknown-unknown`
/// ("time not implemented on this platform") — there is no OS clock to ask.
/// `js_sys::Date::now()` is the browser's clock instead, reached through the
/// same `js-sys` the rest of `indexeddb` already depends on.
#[cfg(all(target_arch = "wasm32", feature = "indexeddb"))]
pub fn now_ms() -> Timestamp {
    js_sys::Date::now() as i64
}

#[cfg(not(all(target_arch = "wasm32", feature = "indexeddb")))]
pub fn now_ms() -> Timestamp {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NoteKind {
    /// Plain text / checklist. Never loads the rich editor.
    Simple,
    /// Markdown body, attachments, link cards.
    Complex,
}

impl NoteKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            NoteKind::Simple => "simple",
            NoteKind::Complex => "complex",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "simple" => Some(NoteKind::Simple),
            "complex" => Some(NoteKind::Complex),
            _ => None,
        }
    }
}

/// What a tag is. The stored value is derived from the
/// tag's attachment on every write ([`Tag::normalised`]), so the two never
/// disagree.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TagKind {
    /// A normal tag: no attachment, for organising only.
    #[default]
    Manual,
    /// An attachment tag for one desktop application: its notes float on the
    /// overlay while that app is in front.
    App,
    /// Reserved: an attachment tag for a website, once Pinlo can detect one.
    Site,
}

impl TagKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            TagKind::Manual => "manual",
            TagKind::App => "app",
            TagKind::Site => "site",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "manual" => Some(TagKind::Manual),
            "app" => Some(TagKind::App),
            "site" => Some(TagKind::Site),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    /// Nesting level: 0 is a top-level item, 1 sits under the nearest item
    /// above it at level 0, and so on. Items stored before
    /// nesting existed carry no field and read as 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub depth: u8,
}

fn is_zero(depth: &u8) -> bool {
    *depth == 0
}

impl ChecklistItem {
    pub fn new(text: impl Into<String>) -> Self {
        Self {
            id: new_id(),
            text: text.into(),
            done: false,
            depth: 0,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tag {
    pub id: TagId,
    pub name: String,
    pub color: String,
    pub kind: TagKind,
    /// The tag's one attachment (migration V11), the same
    /// three fields and vocabulary as a note's own: `platform`
    /// `"windows"`, `target` the executable, `label` the shown name. All
    /// three set (an attachment tag, `kind` `app`) or all `None` (a normal
    /// tag). A note carrying it floats while that app is in front. Until
    /// V11 a tag could be bound to any number of apps through
    /// `app_bindings`; V11 split those, one tag per app.
    #[serde(default)]
    pub attached_platform: Option<String>,
    #[serde(default)]
    pub attached_target: Option<String>,
    #[serde(default)]
    pub attached_label: Option<String>,
}

impl Tag {
    /// The tag's attachment, if it is an attachment tag.
    pub fn attachment(&self) -> Option<Attachment> {
        Some(Attachment {
            platform: self.attached_platform.clone()?,
            target: self.attached_target.clone()?,
            label: self.attached_label.clone().unwrap_or_default(),
        })
    }

    /// Sets (or with `None`, clears) the attachment and the kind with it. A
    /// blank target clears, as on a note: the overlay filter binds "no app
    /// in front" as `''`, so an empty target must never be stored.
    pub fn set_attachment(&mut self, attachment: Option<Attachment>) {
        match attachment.filter(|a| !a.target.trim().is_empty()) {
            Some(a) => {
                self.attached_platform = Some(a.platform);
                self.attached_target = Some(a.target);
                self.attached_label = Some(a.label);
                self.kind = TagKind::App;
            }
            None => {
                self.attached_platform = None;
                self.attached_target = None;
                self.attached_label = None;
                self.kind = TagKind::Manual;
            }
        }
    }

    /// What the stores write: the name trimmed, and the kind made to agree
    /// with the attachment (a half-set or blank attachment clears).
    pub fn normalised(&self) -> Tag {
        let mut tag = self.clone();
        tag.name = tag.name.trim().to_string();
        let attachment = match (&tag.attached_platform, &tag.attached_target) {
            (Some(_), Some(_)) => tag.attachment(),
            _ => None,
        };
        tag.set_attachment(attachment);
        tag
    }
}

/// Whether `name` is already taken by a tag other than `id` — compared
/// trimmed and without regard to case (a clash is
/// refused, never merged or allowed). Both stores check this in
/// `upsert_tag`.
pub fn tag_name_taken(tags: &[Tag], id: &str, name: &str) -> bool {
    let wanted = name.trim().to_lowercase();
    tags.iter()
        .any(|t| t.id != id && t.name.trim().to_lowercase() == wanted)
}

/// A readable name for an executable when nothing better is known, the
/// same rule as the UI's `appLabel` (`lib/notesView.ts`):
/// `pinlo-desktop.exe` → "Pinlo", `code.exe` → "Code", `WhatsApp.exe` →
/// "WhatsApp" — the first word before a dash, underscore or space,
/// capitalised only if it was all lower case. V11 uses it to name a split tag.
pub fn app_label(target: &str) -> String {
    let lower = target.to_lowercase();
    let stem_all = if lower.ends_with(".exe") {
        &target[..target.len() - 4]
    } else {
        target
    };
    let stem = stem_all
        .split(['-', '_', ' '])
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(target);
    if stem == stem.to_lowercase() {
        let mut chars = stem.chars();
        match chars.next() {
            Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            None => String::new(),
        }
    } else {
        stem.to_string()
    }
}

/// One pre-V11 tag → app binding (`app_bindings`), as the V11 split reads
/// it. Only the migrations use it; nothing writes bindings any more.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LegacyBinding {
    pub tag_id: TagId,
    pub platform: String,
    pub target: String,
}

/// What V11 does to one store's tags: every tag with bindings
/// becomes an attachment tag for its **first** binding (`bindings` in the
/// order they were made); each further binding becomes a new tag named
/// `<name> · <App label>` with the same colour, carrying the same notes.
/// A name already taken gets `- project` (then `- project 2`, …) so the
/// user can rename it to the project they meant.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TagSplit {
    /// Existing tags whose attachment is now set (written over the old row).
    pub updated: Vec<Tag>,
    /// The new tags, one per binding past a tag's first.
    pub created: Vec<Tag>,
    /// Note links for the new tags.
    pub links: Vec<NoteTag>,
}

pub fn split_bindings(
    tags: &[Tag],
    note_tags: &[NoteTag],
    bindings: &[LegacyBinding],
    mut new_id: impl FnMut() -> TagId,
) -> TagSplit {
    let mut split = TagSplit::default();
    // Every name in use, so a split name never clashes with a tag or another
    // split name.
    let mut taken: Vec<Tag> = tags.to_vec();
    for tag in tags {
        let mine: Vec<&LegacyBinding> = bindings.iter().filter(|b| b.tag_id == tag.id).collect();
        let Some((first, rest)) = mine.split_first() else {
            continue;
        };
        let mut updated = tag.clone();
        updated.set_attachment(Some(Attachment {
            platform: first.platform.clone(),
            target: first.target.clone(),
            label: app_label(&first.target),
        }));
        split.updated.push(updated);

        let notes: Vec<&NoteId> = note_tags
            .iter()
            .filter(|l| l.tag_id == tag.id)
            .map(|l| &l.note_id)
            .collect();
        for binding in rest {
            let label = app_label(&binding.target);
            let base = format!("{} · {label}", tag.name);
            let mut name = base.clone();
            let mut n = 1;
            while tag_name_taken(&taken, "", &name) {
                name = if n == 1 {
                    format!("{base} - project")
                } else {
                    format!("{base} - project {n}")
                };
                n += 1;
            }
            let mut created = Tag {
                id: new_id(),
                name,
                color: tag.color.clone(),
                ..Default::default()
            };
            created.set_attachment(Some(Attachment {
                platform: binding.platform.clone(),
                target: binding.target.clone(),
                label,
            }));
            for note_id in &notes {
                split.links.push(NoteTag {
                    note_id: (*note_id).clone(),
                    tag_id: created.id.clone(),
                });
            }
            taken.push(created.clone());
            split.created.push(created);
        }
    }
    split
}

/// One note-to-tag link (F1.5's `list_note_tags`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteTag {
    pub note_id: NoteId,
    pub tag_id: TagId,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub id: NoteId,
    pub kind: NoteKind,
    pub title: String,
    pub body_md: String,
    pub checklist: Vec<ChecklistItem>,
    pub color: String,
    pub opacity: f32,
    /// Pinned: kept at the top of every list and of Home's Recent sheet.
    ///
    /// Until F1.2 this one flag also meant "keep on the desktop" — the overlay
    /// showed exactly the pinned notes. The maintainer split the two, so
    /// that job now belongs to [`Note::on_desktop`] and this flag is only
    /// about ordering.
    pub pinned: bool,
    /// Keep on desktop: the note is drawn on the ambient overlay (and listed
    /// in the drawer) whatever app is in front. F1.2, migration V8, which
    /// backfilled it from `pinned` so nothing that was on a desktop before
    /// the split left it. `#[serde(default)]` so an export or an IndexedDB
    /// row written before the column existed still reads; see
    /// `indexeddb::persist::boot` for how those rows are backfilled.
    #[serde(default)]
    pub on_desktop: bool,
    pub locked: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    pub archived_at: Option<Timestamp>,
    pub trashed_at: Option<Timestamp>,
    pub device_id: DeviceId,
    pub version_vector: VersionVector,
    /// Where this note sits on the overlay, in physical virtual-screen pixels.
    ///
    /// `None` means never placed — the overlay auto-tiles it. That is a
    /// different state from "placed at the top-left corner", which is why it is
    /// an option rather than a defaulted pair of zeroes.
    #[serde(default)]
    pub overlay_x: Option<i32>,
    #[serde(default)]
    pub overlay_y: Option<i32>,
    /// The size of the note's open card on the Unfocused desktop
    /// (O3's focus-card size before that, unused since F1.4),
    /// in pixels at 100 % — the overlay scales it by the monitor's scale.
    /// Device-local, same reasoning as `overlay_x`/`overlay_y`. `None` means
    /// "never resized": the card fits its content. Set together: a
    /// half-resized note is not a state a drag can produce.
    #[serde(default)]
    pub overlay_w: Option<i32>,
    #[serde(default)]
    pub overlay_h: Option<i32>,
    /// Kept open on the Unfocused desktop as its whole card rather than a
    /// square (migration V14), for quick reference.
    /// Device-local, like `overlay_x`/`overlay_y`: not synced or exported.
    #[serde(default)]
    pub overlay_open: bool,
    /// An open card that stays at full strength while the user types, where
    /// the rest of the desktop fades (migration V16).
    /// Device-local, like `overlay_open`: not synced or exported.
    #[serde(default)]
    pub overlay_full: bool,
    /// Which of its pictures an open card shows, from 0
    /// (migration V17): the user steps through them on the card,
    /// and it stays where it was left. Device-local, like `overlay_open`.
    #[serde(default)]
    pub overlay_picture: i32,
    /// An open card of a note with pictures shows its text instead
    /// (V17). Device-local.
    #[serde(default)]
    pub overlay_text: bool,
    /// The note's images (migration V15), in order. The
    /// files are copied into Pinlo's `images` folder ([`NoteImage::file`]);
    /// a reference mood board is notes of pictures. Content, like the body.
    #[serde(default)]
    pub images: Vec<NoteImage>,
    /// Manual board order. Device-local, like `overlay_x`/`overlay_y`: a
    /// synced peer's edit must never reshuffle this device's drag order, so
    /// `crate::sync` carries it over from the existing local note rather than
    /// adopting the incoming value. Ascending; a fresh note gets
    /// `now_ms()` so it always sorts after whatever came before it without a
    /// `MAX(sort_index)` query, and the V5 migration backfills existing notes
    /// from their own `updated_at` so the first post-upgrade board order is
    /// unchanged from today's default recency sort.
    #[serde(default)]
    pub sort_index: f64,
    /// When this note was last opened to read or edit (migration V9),
    /// or its words last changed from anywhere — the overlay and the drawer
    /// included — what Home's Rediscover section
    /// asks "not touched for four weeks" of. A content edit is the writing
    /// log's (`Note::content_differs`): moving, pinning or recolouring a note
    /// does not count. `None` means never opened or edited since the column
    /// existed; Rediscover reads that as "as old as the note itself".
    ///
    /// Device-local, like `sort_index`: opening a note is not an edit, so it
    /// never bumps `updated_at` or the version vector, is not part of the
    /// export front matter, and a synced peer's file never overwrites it
    /// (`crate::sync` carries the local value over).
    #[serde(default)]
    pub opened_at: Option<Timestamp>,
    /// The app this note is attached to (migration V10): the
    /// note shows on the desktop overlay while that app is in front, as a
    /// note carrying an attachment tag for it does. One per note. `platform`
    /// and `target` are the tag attachment's vocabulary too (`"windows"`,
    /// `"pinlo-desktop.exe"`); `label` is the name shown on the card.
    /// All three are set together or all `None`. Synced and exported, unlike
    /// the device-local fields above: the same executable means the same app
    /// on another of the user's machines.
    #[serde(default)]
    pub attached_platform: Option<String>,
    #[serde(default)]
    pub attached_target: Option<String>,
    #[serde(default)]
    pub attached_label: Option<String>,
    /// An emoji the note's desktop square shows in place of its two letters
    /// (migration V13), and its cards before the
    /// title. `None` shows the letters. Synced and exported, like the title.
    #[serde(default)]
    pub emoji: Option<String>,
}

/// One image in a note: a file copied into Pinlo's
/// `images` folder, named by its own id, and its size in pixels so a card can
/// be laid out before the picture is read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteImage {
    pub id: String,
    /// The file's name in the `images` folder: `<id>.<ext>`, nothing else.
    pub file: String,
    pub width: u32,
    pub height: u32,
}

/// The kinds of picture a note takes, by extension.
pub const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "bmp"];

/// Whether `file` is a name Pinlo itself gives an image: no folders, no
/// `..`, one of [`IMAGE_EXTENSIONS`]. The UI and the overlay read the
/// file by this name, so a patch must not point anywhere else.
pub fn is_image_file_name(file: &str) -> bool {
    let Some((stem, ext)) = file.rsplit_once('.') else {
        return false;
    };
    !stem.is_empty()
        && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && IMAGE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

/// A note's images as stored: only well-named files, at most
/// [`MAX_NOTE_IMAGES`], each once.
pub fn clean_images(images: &[NoteImage]) -> Vec<NoteImage> {
    let mut seen = std::collections::HashSet::new();
    images
        .iter()
        .filter(|image| is_image_file_name(&image.file) && seen.insert(image.id.clone()))
        .take(MAX_NOTE_IMAGES)
        .cloned()
        .collect()
}

/// The most images one note holds.
pub const MAX_NOTE_IMAGES: usize = 24;

/// Whether `color` is a note colour the desktop overlay can paint: `#rgb`,
/// `#rrggbb` or `#rrggbbaa`, the forms its `Color::parse_hex` reads. The
/// forms write only the paper ramp's hexes; anything else came from a file
/// or a script, and a new note takes the default colour instead,
/// an edit keeps the old one.
pub fn is_note_color(color: &str) -> bool {
    color.strip_prefix('#').is_some_and(|hex| {
        matches!(hex.len(), 3 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

/// The longest emoji text kept, in bytes: room for a kaomoji such as
/// `(╯°□°)╯︵ ┻━┻` (about 30) as well as an emoji or a classic `:-)`.
pub const EMOJI_MAX_BYTES: usize = 64;

/// A note's emoji as stored: an emoji, a kaomoji or a classic ASCII
/// emoticon. Trimmed, blank meaning none, control
/// characters refused, capped at [`EMOJI_MAX_BYTES`] on a character
/// boundary. The UI keeps it short too; this guards any other caller.
pub fn clean_emoji(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return None;
    }
    let mut end = 0;
    for (index, c) in trimmed.char_indices() {
        if index + c.len_utf8() > EMOJI_MAX_BYTES {
            break;
        }
        end = index + c.len_utf8();
    }
    Some(trimmed[..end].to_string())
}

/// A note's app attachment as one value — what `NotePatch::attach`
/// carries, so a patch can never set half of one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Attachment {
    pub platform: String,
    pub target: String,
    pub label: String,
}

impl Note {
    /// The note's attachment, if it has one.
    pub fn attachment(&self) -> Option<Attachment> {
        Some(Attachment {
            platform: self.attached_platform.clone()?,
            target: self.attached_target.clone()?,
            label: self.attached_label.clone().unwrap_or_default(),
        })
    }

    /// Sets (or with `None`, clears) all three attachment fields at once. A
    /// blank target clears too: the overlay filter binds "no app in front"
    /// as `''`, so an empty target must never be stored.
    pub fn set_attachment(&mut self, attachment: Option<Attachment>) {
        match attachment.filter(|a| !a.target.trim().is_empty()) {
            Some(a) => {
                self.attached_platform = Some(a.platform);
                self.attached_target = Some(a.target);
                self.attached_label = Some(a.label);
            }
            None => {
                self.attached_platform = None;
                self.attached_target = None;
                self.attached_label = None;
            }
        }
    }

    /// Text the search index sees for the checklist column.
    pub fn checklist_text(&self) -> String {
        self.checklist
            .iter()
            .map(|i| i.text.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn is_active(&self) -> bool {
        self.archived_at.is_none() && self.trashed_at.is_none()
    }

    /// Whether `self` differs from `before` in what the user wrote — title,
    /// body or checklist — as opposed to where it sits, its colour or its
    /// pin. The writing streak counts only this kind of change: a note
    /// dragged across the desktop was not written that day.
    pub fn content_differs(&self, before: &Note) -> bool {
        self.title != before.title
            || self.body_md != before.body_md
            || self.checklist != before.checklist
            || self.images != before.images
    }

    /// Whether this is a change a user would call editing the note:
    ///  its words, checklist or pictures, its kind, paper
    /// or emoji. Only this stamps `updated_at`, so "Last edited" and Home's
    /// Recent row mean what they say: a square dragged across the desktop, a
    /// card opened, a pin or Show on desktop does not move a note to the front.
    pub fn edited_since(&self, before: &Note) -> bool {
        self.content_differs(before)
            || self.kind != before.kind
            || self.color != before.color
            || self.emoji != before.emoji
    }

    /// Whether anything a peer or an export carries changed: an edit, or the
    /// synced settings that are not edits (pin, Show on desktop, opacity, the
    /// app it is attached to). Only this bumps the version vector; a change to
    /// the device-local fields alone (where a square sits, an open card, the
    /// picture shown, `sort_index`, `locked`) has nothing to sync.
    pub fn synced_differs(&self, before: &Note) -> bool {
        self.edited_since(before)
            || self.pinned != before.pinned
            || self.on_desktop != before.on_desktop
            || self.opacity != before.opacity
            || self.attached_platform != before.attached_platform
            || self.attached_target != before.attached_target
            || self.attached_label != before.attached_label
    }
}

/// The local calendar day `at` falls on, as `YYYY-MM-DD` — the key of the
/// writing log. Local rather than UTC because a streak is about the
/// user's days: a note written at 11 PM belongs to that evening, not to
/// tomorrow in Greenwich.
pub fn local_day(at: Timestamp) -> String {
    use chrono::{Local, TimeZone};
    match Local.timestamp_millis_opt(at) {
        chrono::LocalResult::Single(dt) | chrono::LocalResult::Ambiguous(dt, _) => {
            dt.format("%Y-%m-%d").to_string()
        }
        chrono::LocalResult::None => chrono::DateTime::from_timestamp_millis(at)
            .map(|dt| dt.format("%Y-%m-%d").to_string())
            .unwrap_or_default(),
    }
}

/// The Desktop board's place (V12).
pub const DESKTOP_PLACE: &str = "desktop";

/// An app's board place: `app:<target>`, the target as an attachment
/// stores it (an executable name on Windows).
pub fn app_place(target: &str) -> String {
    format!("app:{target}")
}

/// Whether `place` is a board place V12 stores: `desktop` or a non-empty
/// `app:<target>`.
pub fn is_board_place(place: &str) -> bool {
    place == DESKTOP_PLACE
        || place
            .strip_prefix("app:")
            .is_some_and(|t| !t.trim().is_empty())
}

/// A card's spot on one focus-mode board (migration V12): separate
/// from the note's desktop square (`overlay_x/y`), and one per place.
///
/// In CSS pixels from the top-left of the work area of the screen the board
/// opens on, so a layout reads the same on a 100 % and a 150 % screen; the
/// board clamps it into whichever screen it opens on. `w` / `h` are the
/// card's size when it was resized there, `None` for the default.
/// Device-local, like `overlay_x/y`: never synced or exported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardPosition {
    pub place: String,
    pub note_id: NoteId,
    pub x: i32,
    pub y: i32,
    #[serde(default)]
    pub w: Option<i32>,
    #[serde(default)]
    pub h: Option<i32>,
    /// The screen the card was left on, by its device path
    /// (`pinlo_platform::Monitor::id`), for focus mode on every screen:
    ///  each screen shows its own cards. `None` (and a screen
    /// that is no longer plugged in) is the screen focus mode opened on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
}

/// One day of the writing log: how many notes were created or edited then.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WritingDay {
    /// `YYYY-MM-DD`, local — see [`local_day`].
    pub day: String,
    /// Writes that day. Backfilled days count notes, logged days count saves;
    /// the streak only asks whether it is above zero.
    pub edits: u32,
}

/// One time a reminder comes due inside a window (Expanded Home's
/// week strip): its current occurrence, or a later one of a recurring rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReminderOccurrence {
    pub reminder_id: ReminderId,
    pub note_id: NoteId,
    pub at: Timestamp,
}

/// A note taken off the desktop, and when (Expanded Home's "On the
/// desktop … a couple recently turned off"). Device-local, like the overlay
/// positions: kept in the store's settings, never synced or exported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LeftDesktop {
    pub note_id: NoteId,
    pub at: Timestamp,
}

/// How many notes [`LeftDesktop`]'s list remembers, newest first.
pub const MAX_LEFT_DESKTOP: usize = 5;

/// What a caller supplies to create a note. Everything the store owns — id,
/// timestamps, version vector — is absent by design.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteDraft {
    pub kind: NoteKind,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body_md: String,
    #[serde(default)]
    pub checklist: Vec<ChecklistItem>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub opacity: Option<f32>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub on_desktop: bool,
    /// The square's emoji; `None` for the two letters.
    #[serde(default)]
    pub emoji: Option<String>,
}

impl NoteDraft {
    pub fn simple(title: impl Into<String>, body: impl Into<String>) -> Self {
        Self {
            kind: NoteKind::Simple,
            title: title.into(),
            body_md: body.into(),
            checklist: Vec::new(),
            color: None,
            opacity: None,
            pinned: false,
            on_desktop: false,
            emoji: None,
        }
    }

    pub fn complex(title: impl Into<String>, body: impl Into<String>) -> Self {
        Self {
            kind: NoteKind::Complex,
            ..Self::simple(title, body)
        }
    }
}

/// A sparse update. `None` means "leave alone", which keeps a partial edit from
/// one surface (say, the overlay changing only opacity) clobbering another.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NotePatch {
    pub id: NoteId,
    #[serde(default)]
    pub kind: Option<NoteKind>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body_md: Option<String>,
    #[serde(default)]
    pub checklist: Option<Vec<ChecklistItem>>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub opacity: Option<f32>,
    #[serde(default)]
    pub pinned: Option<bool>,
    #[serde(default)]
    pub on_desktop: Option<bool>,
    #[serde(default)]
    pub locked: Option<bool>,
    /// Overlay position. Set together — a note half-moved is not a state the
    /// overlay can produce, and allowing it here would let one axis of a drag
    /// be persisted without the other.
    #[serde(default)]
    pub overlay_x: Option<i32>,
    #[serde(default)]
    pub overlay_y: Option<i32>,
    /// The open card's size. Set together, like `overlay_x`/`overlay_y`.
    #[serde(default)]
    pub overlay_w: Option<i32>,
    #[serde(default)]
    pub overlay_h: Option<i32>,
    /// Keeps the note open on the Unfocused desktop, or back to its square.
    #[serde(default)]
    pub overlay_open: Option<bool>,
    /// Keeps an open card at full strength while the user types, or lets it
    /// fade with the rest.
    #[serde(default)]
    pub overlay_full: Option<bool>,
    /// Which picture an open card shows; never below 0.
    #[serde(default)]
    pub overlay_picture: Option<i32>,
    /// An open card shows its text instead of its pictures, or its pictures.
    #[serde(default)]
    pub overlay_text: Option<bool>,
    /// Replaces the note's images (add, remove, reorder).
    #[serde(default)]
    pub images: Option<Vec<NoteImage>>,
    /// Sets the manual board position (U1 drag-to-reorder).
    #[serde(default)]
    pub sort_index: Option<f64>,
    /// Attaches the note to an app. `Some(None)` detaches it; absent
    /// leaves it alone — the one patch field where "clear" must be
    /// expressible, hence the double option. On the wire: missing = leave,
    /// `null` = detach, an object = attach.
    #[serde(default, deserialize_with = "double_option")]
    pub attach: Option<Option<Attachment>>,
    /// Sets the square's emoji; `Some(None)` clears it, absent
    /// leaves it, as `attach`.
    #[serde(default, deserialize_with = "double_option")]
    pub emoji: Option<Option<String>>,
}

/// Reads a present-but-`null` field as `Some(None)`, where plain
/// `Option<Option<T>>` would collapse it to `None` ("leave alone").
fn double_option<'de, D, T>(deserializer: D) -> std::result::Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

impl NotePatch {
    pub fn for_note(id: impl Into<NoteId>) -> Self {
        Self {
            id: id.into(),
            ..Default::default()
        }
    }

    pub fn apply_to(&self, note: &mut Note) {
        if let Some(v) = self.kind {
            note.kind = v;
        }
        if let Some(v) = &self.title {
            note.title = v.clone();
        }
        if let Some(v) = &self.body_md {
            note.body_md = v.clone();
        }
        if let Some(v) = &self.checklist {
            note.checklist = v.clone();
        }
        if let Some(v) = self.color.as_ref().filter(|v| is_note_color(v)) {
            note.color = v.clone();
        }
        if let Some(v) = self.opacity {
            note.opacity = v.clamp(0.0, 1.0);
        }
        if let Some(v) = self.pinned {
            note.pinned = v;
        }
        if let Some(v) = self.on_desktop {
            note.on_desktop = v;
        }
        if let Some(v) = self.locked {
            note.locked = v;
        }
        if let (Some(x), Some(y)) = (self.overlay_x, self.overlay_y) {
            note.overlay_x = Some(x);
            note.overlay_y = Some(y);
        }
        // A card is at least a pixel each way: a size of 0 or less is no
        // size, though the overlay would clamp it.
        if let (Some(w), Some(h)) = (self.overlay_w, self.overlay_h) {
            if w > 0 && h > 0 {
                note.overlay_w = Some(w);
                note.overlay_h = Some(h);
            }
        }
        if let Some(v) = self.overlay_open {
            note.overlay_open = v;
        }
        if let Some(v) = self.overlay_full {
            note.overlay_full = v;
        }
        if let Some(v) = self.overlay_picture {
            note.overlay_picture = v.max(0);
        }
        if let Some(v) = self.overlay_text {
            note.overlay_text = v;
        }
        if let Some(images) = &self.images {
            note.images = clean_images(images);
        }
        if let Some(v) = self.sort_index {
            note.sort_index = v;
        }
        if let Some(attachment) = &self.attach {
            note.set_attachment(attachment.clone());
        }
        if let Some(emoji) = &self.emoji {
            note.emoji = emoji.as_deref().and_then(clean_emoji);
        }
    }

    /// A patch that only moves the note on the overlay.
    pub fn move_on_overlay(id: impl Into<NoteId>, x: i32, y: i32) -> Self {
        Self {
            overlay_x: Some(x),
            overlay_y: Some(y),
            ..Self::for_note(id)
        }
    }

    /// A patch that only resizes the note's open card.
    pub fn resize_on_overlay(id: impl Into<NoteId>, w: i32, h: i32) -> Self {
        Self {
            overlay_w: Some(w),
            overlay_h: Some(h),
            ..Self::for_note(id)
        }
    }
}

/// Which slice of the note table a query wants.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NoteState {
    /// Neither archived nor trashed.
    #[default]
    Active,
    Archived,
    Trashed,
    All,
}

/// Ordering for a note list.
///
/// This is domain vocabulary rather than a UI concern: the Manage Notes table,
/// the overlay and the future mobile shells all need the same orders to mean
/// the same thing, and only the store can apply them without paging the whole
/// table into memory first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NoteSort {
    /// Pinned notes first, then most recently touched. What a human wants
    /// when looking at their notes, and the default everywhere.
    #[default]
    PinnedThenUpdated,
    UpdatedDesc,
    UpdatedAsc,
    CreatedDesc,
    CreatedAsc,
    /// Case-insensitive. Untitled notes sort last rather than first, because a
    /// block of blanks at the top of an A–Z list is never what was wanted.
    TitleAsc,
    TitleDesc,
    /// Pinned first, then `sort_index` ascending — the U1 board's drag order.
    Manual,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NoteFilter {
    #[serde(default)]
    pub state: NoteState,
    #[serde(default)]
    pub tag_id: Option<TagId>,
    #[serde(default)]
    pub kind: Option<NoteKind>,
    #[serde(default)]
    pub pinned_only: bool,
    /// The app currently in the foreground, used only when `on_desktop_or_bound`
    /// is set. `None` means no app is known to be in front, which
    /// `on_desktop_or_bound` then treats as "nothing is bound" rather than as
    /// "apply no filtering" — see `on_desktop_or_bound`.
    #[serde(default)]
    pub app_target: Option<String>,
    /// Narrows the list to a note that is kept on the desktop, attached to
    /// `app_target` directly, or carrying an attachment tag for it.
    ///  This is the read-only ambient layer's rule: unlike the
    /// retired M3 rule, an untagged note is *not* shown just because it has no
    /// tags — a note has to earn its place on the desktop.
    /// `false` (the default) applies no filtering from this pair of fields,
    /// which is what every list but the ambient surfaces wants.
    #[serde(default)]
    pub on_desktop_or_bound: bool,
    #[serde(default)]
    pub sort: NoteSort,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub offset: Option<u32>,
}

/// A lifecycle change applied to many notes at once.
///
/// Bulk selection is a Manage Notes feature, but doing it as N separate calls
/// would be N transactions and N version-vector bumps racing each other. One
/// action over one transaction is the only shape that is atomic, so it lives
/// here rather than being looped in a shell.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BulkAction {
    Trash,
    Restore,
    Archive,
    Unarchive,
    Pin,
    Unpin,
    /// Irreversible. The UI is expected to confirm before asking for it.
    Delete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub note: Note,
    /// BM25 rank. Lower is a better match, matching SQLite's own convention.
    pub rank: f64,
    /// Body excerpt with matched terms wrapped in `<mark>`.
    ///
    /// Safe to render as HTML: the excerpt text is escaped by the store and
    /// the `<mark>` tags are the only live markup in it. Notes are user-authored
    /// and may contain `<script>` or an `onerror` attribute, so an unescaped
    /// excerpt would be a script-injection route into every shell at once.
    pub snippet: String,
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

pub type ReminderId = String;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReminderKind {
    /// A single alarm at `fire_at`.
    Clock,
    /// Recurring, driven by `rrule` anchored at `dtstart`.
    Calendar,
}

impl ReminderKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReminderKind::Clock => "clock",
            ReminderKind::Calendar => "calendar",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "clock" => Some(ReminderKind::Clock),
            "calendar" => Some(ReminderKind::Calendar),
            _ => None,
        }
    }
}

/// Where a reminder sits in its own lifecycle. Distinct from `Note`'s
/// archived/trashed pair because a reminder's states are mutually exclusive
/// rather than two independent flags.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReminderState {
    /// Waiting for `fire_at`.
    Pending,
    /// Waiting for `snooze_until`, which stands in for `fire_at` until it
    /// passes. Kept distinct from `Pending` so the UI can say "snoozed until
    /// 3:15 PM" rather than just "due".
    Snoozed,
    /// Done firing. A one-shot `Clock` reminder lands here automatically the
    /// moment it fires; a `Calendar` reminder only if the user stops it —
    /// otherwise firing reschedules it and it stays `Pending`.
    Completed,
}

impl ReminderState {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReminderState::Pending => "pending",
            ReminderState::Snoozed => "snoozed",
            ReminderState::Completed => "completed",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "pending" => Some(ReminderState::Pending),
            "snoozed" => Some(ReminderState::Snoozed),
            "completed" => Some(ReminderState::Completed),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reminder {
    pub id: ReminderId,
    pub note_id: NoteId,
    pub kind: ReminderKind,
    /// The next time this reminder is due, ignoring an active snooze. For a
    /// `Clock` reminder this never moves until it fires (then the reminder
    /// completes). For a `Calendar` reminder it is recomputed to the next
    /// RRULE occurrence every time it fires.
    pub fire_at: Timestamp,
    /// `Calendar` only: the immutable RRULE anchor (RFC 5545 DTSTART). Kept
    /// separate from `fire_at` so recurrence math always evaluates the rule
    /// from its true start rather than re-deriving phase from wherever the
    /// chain currently is — the difference matters the moment a rule has any
    /// interval greater than one. Equal to `fire_at` at creation for `Clock`,
    /// and unused for it.
    pub dtstart: Timestamp,
    /// `Calendar` only: RFC 5545 RRULE text, without a DTSTART line — the
    /// anchor lives in `dtstart` instead so it is never duplicated in two
    /// places that could disagree.
    pub rrule: Option<String>,
    /// Set together with `state = Snoozed`; stands in for `fire_at` as the
    /// effective due time until it passes.
    pub snooze_until: Option<Timestamp>,
    pub state: ReminderState,
    /// How it alerts. Rows written before V9 read as `Notification`,
    /// which is what every reminder did until then.
    #[serde(default)]
    pub alert: ReminderAlert,
    /// Which sound an `Alarm` plays: one of [`BUILTIN_SOUNDS`], or the path of
    /// the user's own file. Kept for a `Notification` too, so switching the
    /// type back does not lose the choice.
    #[serde(default = "default_sound")]
    pub sound: String,
    /// What "Snooze N min" on the ringing card means for this reminder.
    #[serde(default = "legacy_snooze_minutes")]
    pub snooze_minutes: u32,
    /// Set while an alarm is ringing: when it started. Cleared by Snooze,
    /// Dismiss, or the ring cap running out (which makes it missed). While
    /// set, the reminder is not "due" again — it is already sounding.
    #[serde(default)]
    pub ringing_since: Option<Timestamp>,
    /// The occurrence that came due and was never acted on — it rang while
    /// Pinlo was closed, or rang past the cap. Shown as Missed until
    /// dismissed or rescheduled. A `Clock` reminder carrying it is otherwise
    /// `Completed`; a `Calendar` one has already moved on to its next
    /// occurrence, which still rings.
    #[serde(default)]
    pub missed_at: Option<Timestamp>,
}

impl Reminder {
    /// The time this reminder is next due, honouring an active snooze.
    pub fn effective_due_at(&self) -> Timestamp {
        self.snooze_until.unwrap_or(self.fire_at)
    }

    /// Due means "the scheduler should act on it now": not finished, not
    /// already ringing, and its time has come.
    pub fn is_due(&self, now: Timestamp) -> bool {
        self.state != ReminderState::Completed
            && self.ringing_since.is_none()
            && self.effective_due_at() <= now
    }

    pub fn alert_settings(&self) -> AlertSettings {
        AlertSettings {
            alert: self.alert,
            sound: self.sound.clone(),
            snooze_minutes: self.snooze_minutes,
        }
    }

    pub fn set_alert_settings(&mut self, settings: AlertSettings) {
        self.alert = settings.alert;
        self.sound = settings.sound;
        self.snooze_minutes = settings.snooze_minutes.clamp(1, MAX_SNOOZE_MINUTES);
    }
}

/// How a reminder gets the user's attention.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReminderAlert {
    /// Sounds from the app core, repeating until Snooze or Dismiss (up to
    /// [`RING_CAP_MS`]), and raises the system notification too.
    Alarm,
    /// The system notification alone — what every reminder was before F1.3.
    #[default]
    Notification,
}

impl ReminderAlert {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReminderAlert::Alarm => "alarm",
            ReminderAlert::Notification => "notification",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "alarm" => Some(ReminderAlert::Alarm),
            "notification" => Some(ReminderAlert::Notification),
            _ => None,
        }
    }
}

/// The four generated voices. Anything else in `Reminder::sound` is a path
/// to the user's own file.
pub const BUILTIN_SOUNDS: [&str; 4] = ["chime", "bell", "soft_rise", "birdsong"];

/// What a reminder written before alerts existed reads as: the sound it never
/// had defaults to the first voice, and its snooze to the 15 minutes the old
/// snooze button gave.
pub const DEFAULT_SOUND: &str = "chime";
pub const LEGACY_SNOOZE_MINUTES: u32 = 15;

/// A brand-new reminder's alert when nobody has pressed "Make this the
/// default": Alarm with sound, Chime, 10 minutes — as drawn in the Alert
/// popover. Existing reminders keep `Notification` / 15.
pub const NEW_REMINDER_ALERT: ReminderAlert = ReminderAlert::Alarm;
pub const NEW_REMINDER_SNOOZE_MINUTES: u32 = 10;

/// Longest snooze the length picker offers is an hour; anything stored past
/// a day is a bad value, not a preference.
pub const MAX_SNOOZE_MINUTES: u32 = 24 * 60;

/// A new note's `sort_index`: the end of manual order. Usually the creation
/// time — any note created (or backfilled, V5) earlier has a smaller one —
/// but never at or below the largest index already there, so notes created
/// in the same millisecond (a fast import, a test) keep their creation order
/// instead of tying and falling back to their random ids. Both stores call
/// this with their current maximum.
pub fn next_sort_index(now: Timestamp, current_max: Option<f64>) -> f64 {
    match current_max {
        Some(max) if max >= now as f64 => max + 1.0,
        _ => now as f64,
    }
}

/// How long an alarm rings before it gives up and the reminder becomes
/// missed — "about 2 minutes".
pub const RING_CAP_MS: Timestamp = 2 * 60 * 1000;

fn default_sound() -> String {
    DEFAULT_SOUND.to_string()
}

fn legacy_snooze_minutes() -> u32 {
    LEGACY_SNOOZE_MINUTES
}

/// The three things the Alert popover edits, and the defaults Settings →
/// Reminders holds for new reminders.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AlertSettings {
    pub alert: ReminderAlert,
    pub sound: String,
    pub snooze_minutes: u32,
}

impl AlertSettings {
    /// What a new reminder gets before any default has been saved.
    pub fn for_new_reminder() -> Self {
        Self {
            alert: NEW_REMINDER_ALERT,
            sound: DEFAULT_SOUND.to_string(),
            snooze_minutes: NEW_REMINDER_SNOOZE_MINUTES,
        }
    }
}

/// What a caller supplies to create or wholesale-replace a reminder.
///
/// Editing resubmits one of these rather than a sparse patch: a reminder's
/// fields are small in number and tightly coupled — changing `kind` without
/// also changing `rrule` produces a `Calendar` reminder with no rule, so a
/// patch that could touch one without the other is a state the type system
/// would rather not allow. `update_reminder` resets `snooze_until` and
/// `state` for the same reason `NotePatch` never mixes overlay axes: a
/// half-applied edit is not a state either surface can produce.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReminderDraft {
    pub kind: ReminderKind,
    /// `Clock`: the alarm time. `Calendar`: the RRULE anchor (`dtstart`) —
    /// also becomes the first `fire_at`.
    pub fire_at: Timestamp,
    /// Required for `Calendar`, ignored for `Clock`.
    #[serde(default)]
    pub rrule: Option<String>,
    /// F1.3. Absent on create means "this device's defaults" (Settings →
    /// Reminders); absent on update means "keep what the reminder has".
    #[serde(default)]
    pub alert: Option<AlertSettings>,
}

// ---------------------------------------------------------------------------
// Folder sync
// ---------------------------------------------------------------------------

/// One note's mapping onto a file in the sync folder, and the vector it had
/// the last time *this device* wrote or read that file.
///
/// Comparing a note's *current* vector against `synced_vector` is how a sync
/// pass tells "I changed this since the last pass" from "nothing local has
/// moved" without re-reading and re-diffing the file every time. It also
/// remembers the file name a title-change would otherwise orphan.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SyncState {
    pub note_id: NoteId,
    pub file_name: String,
    pub synced_vector: VersionVector,
}

/// A note deleted for good on this device while folder sync knew its file
/// (a local tombstone). Deletions are still not
/// synced — a peer keeps its copy and may write the file back — but this
/// device never takes that note in again. `file_name` is the file to remove
/// at the next pass; `None` once it has been removed, so a file a peer
/// writes back is left alone rather than deleted on every pass.
///
/// Device-local, kept in the store's settings (`sync.deleted`), never synced
/// or exported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncTombstone {
    pub note_id: NoteId,
    #[serde(default)]
    pub file_name: Option<String>,
}

/// Adds tombstones for `deleted` (the sync bookkeeping of notes being
/// deleted for good) to the stored list `raw`, returning the list to store.
/// A stored value that no longer parses starts a new list: losing old
/// tombstones only brings back the old behaviour, never loses a note.
pub fn add_sync_tombstones(raw: Option<&str>, deleted: &[SyncState]) -> Option<String> {
    if deleted.is_empty() {
        return None;
    }
    let mut list: Vec<SyncTombstone> = raw
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();
    for state in deleted {
        list.retain(|t| t.note_id != state.note_id);
        list.push(SyncTombstone {
            note_id: state.note_id.clone(),
            file_name: Some(state.file_name.clone()),
        });
    }
    serde_json::to_string(&list).ok()
}

// ---------------------------------------------------------------------------
// Version vectors
// ---------------------------------------------------------------------------

/// Per-device counter set. Sync compares two of these to tell a fast-forward
/// from a genuine conflict; v1 presents concurrent edits to the user rather
/// than auto-merging them ("Sync design").
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct VersionVector(pub BTreeMap<DeviceId, u64>);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VersionOrder {
    Equal,
    /// `self` strictly dominates the other.
    Ahead,
    /// The other strictly dominates `self`.
    Behind,
    /// Neither dominates: a real conflict.
    Concurrent,
}

impl VersionVector {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self, device: &str) -> u64 {
        self.0.get(device).copied().unwrap_or(0)
    }

    pub fn bump(&mut self, device: &str) {
        let counter = self.0.entry(device.to_string()).or_insert(0);
        *counter += 1;
    }

    /// Pointwise maximum — the vector a merged note should carry.
    pub fn merge(&self, other: &Self) -> Self {
        let mut out = self.0.clone();
        for (device, &counter) in &other.0 {
            let slot = out.entry(device.clone()).or_insert(0);
            if counter > *slot {
                *slot = counter;
            }
        }
        Self(out)
    }

    pub fn compare(&self, other: &Self) -> VersionOrder {
        let mut self_greater = false;
        let mut other_greater = false;

        for device in self.0.keys().chain(other.0.keys()) {
            let mine = self.get(device);
            let theirs = other.get(device);
            if mine > theirs {
                self_greater = true;
            } else if theirs > mine {
                other_greater = true;
            }
        }

        match (self_greater, other_greater) {
            (false, false) => VersionOrder::Equal,
            (true, false) => VersionOrder::Ahead,
            (false, true) => VersionOrder::Behind,
            (true, true) => VersionOrder::Concurrent,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_board_place_is_the_desktop_or_one_app() {
        assert!(is_board_place(DESKTOP_PLACE));
        assert_eq!(app_place("code.exe"), "app:code.exe");
        assert!(is_board_place(&app_place("code.exe")));
        for bad in ["", "Desktop", "app:", "app: ", "code.exe"] {
            assert!(!is_board_place(bad), "{bad:?}");
        }
    }

    #[test]
    fn app_label_matches_the_ui_rule() {
        assert_eq!(app_label("pinlo-desktop.exe"), "Pinlo");
        assert_eq!(app_label("code.exe"), "Code");
        assert_eq!(app_label("WhatsApp.exe"), "WhatsApp");
        assert_eq!(app_label("Code.EXE"), "Code");
        assert_eq!(app_label("my_tool"), "My");
    }

    fn named(id: &str, name: &str) -> Tag {
        Tag {
            id: id.into(),
            name: name.into(),
            color: "#C9A27A".into(),
            ..Default::default()
        }
    }

    fn legacy(tag_id: &str, target: &str) -> LegacyBinding {
        LegacyBinding {
            tag_id: tag_id.into(),
            platform: "windows".into(),
            target: target.into(),
        }
    }

    #[test]
    fn split_bindings_keeps_the_first_and_copies_the_notes_onto_the_rest() {
        let tags = vec![named("w", "work"), named("p", "plain")];
        let links = vec![
            NoteTag {
                note_id: "n1".into(),
                tag_id: "w".into(),
            },
            NoteTag {
                note_id: "n2".into(),
                tag_id: "p".into(),
            },
        ];
        let mut next = 0;
        let split = split_bindings(
            &tags,
            &links,
            &[legacy("w", "code.exe"), legacy("w", "pinlo-desktop.exe")],
            || {
                next += 1;
                format!("new{next}")
            },
        );
        assert_eq!(split.updated.len(), 1);
        assert_eq!(split.updated[0].kind, TagKind::App);
        assert_eq!(
            split.updated[0].attached_target.as_deref(),
            Some("code.exe")
        );
        assert_eq!(split.created.len(), 1);
        assert_eq!(split.created[0].name, "work · Pinlo");
        assert_eq!(split.created[0].color, "#C9A27A");
        assert_eq!(split.created[0].attached_label.as_deref(), Some("Pinlo"));
        assert_eq!(
            split.links,
            vec![NoteTag {
                note_id: "n1".into(),
                tag_id: "new1".into()
            }]
        );
    }

    #[test]
    fn split_names_never_clash_with_each_other_or_existing_tags() {
        let tags = vec![
            named("w", "work"),
            named("x", "WORK · Code"),
            named("y", "work · code - project"),
        ];
        let mut next = 0;
        let split = split_bindings(
            &tags,
            &[],
            &[legacy("w", "pinlo-desktop.exe"), legacy("w", "code.exe")],
            || {
                next += 1;
                format!("new{next}")
            },
        );
        assert_eq!(split.created[0].name, "work · Code - project 2");
    }

    #[test]
    fn a_normalised_tag_agrees_with_its_attachment() {
        let mut tag = named("t", "  spaced  ");
        tag.kind = TagKind::Site;
        assert_eq!(tag.normalised().kind, TagKind::Manual);
        assert_eq!(tag.normalised().name, "spaced");
        tag.attached_platform = Some("windows".into());
        tag.attached_target = Some("code.exe".into());
        assert_eq!(tag.normalised().kind, TagKind::App);
        tag.attached_target = Some("  ".into());
        assert_eq!(tag.normalised().attached_platform, None);
    }

    #[test]
    fn a_new_sort_index_is_the_time_unless_that_would_not_be_last() {
        assert_eq!(next_sort_index(1_000, None), 1_000.0);
        assert_eq!(next_sort_index(1_000, Some(400.0)), 1_000.0);
        assert_eq!(
            next_sort_index(1_000, Some(1_000.0)),
            1_001.0,
            "same millisecond"
        );
        assert_eq!(
            next_sort_index(1_000, Some(1_002.0)),
            1_003.0,
            "clock behind"
        );
    }

    fn vv(pairs: &[(&str, u64)]) -> VersionVector {
        VersionVector(pairs.iter().map(|(d, c)| ((*d).to_string(), *c)).collect())
    }

    fn blank_note() -> Note {
        Note {
            id: "n1".into(),
            kind: NoteKind::Simple,
            title: "before".into(),
            body_md: "body".into(),
            checklist: vec![],
            color: "#fff".into(),
            opacity: 1.0,
            pinned: false,
            on_desktop: false,
            locked: false,
            created_at: 0,
            updated_at: 0,
            archived_at: None,
            trashed_at: None,
            device_id: "d".into(),
            version_vector: VersionVector::new(),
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

    #[test]
    fn empty_vectors_are_equal() {
        assert_eq!(vv(&[]).compare(&vv(&[])), VersionOrder::Equal);
    }

    #[test]
    fn a_single_bump_moves_ahead() {
        let base = vv(&[("desktop", 1)]);
        let mut next = base.clone();
        next.bump("desktop");

        assert_eq!(next.get("desktop"), 2);
        assert_eq!(next.compare(&base), VersionOrder::Ahead);
        assert_eq!(base.compare(&next), VersionOrder::Behind);
    }

    #[test]
    fn a_device_absent_from_a_vector_counts_as_zero() {
        assert_eq!(
            vv(&[("desktop", 1), ("laptop", 1)]).compare(&vv(&[("desktop", 1)])),
            VersionOrder::Ahead
        );
    }

    #[test]
    fn independent_edits_are_concurrent_not_ordered() {
        // Both devices edited from the same base without seeing each other.
        let laptop = vv(&[("desktop", 1), ("laptop", 1)]);
        let phone = vv(&[("desktop", 1), ("phone", 1)]);

        assert_eq!(laptop.compare(&phone), VersionOrder::Concurrent);
        assert_eq!(phone.compare(&laptop), VersionOrder::Concurrent);
    }

    #[test]
    fn merging_a_conflict_dominates_both_sides() {
        let laptop = vv(&[("desktop", 1), ("laptop", 3)]);
        let phone = vv(&[("desktop", 2), ("phone", 1)]);
        let merged = laptop.merge(&phone);

        assert_eq!(merged, vv(&[("desktop", 2), ("laptop", 3), ("phone", 1)]));
        assert_eq!(merged.compare(&laptop), VersionOrder::Ahead);
        assert_eq!(merged.compare(&phone), VersionOrder::Ahead);
    }

    #[test]
    fn merge_is_commutative() {
        let a = vv(&[("a", 2), ("b", 1)]);
        let b = vv(&[("b", 5), ("c", 1)]);
        assert_eq!(a.merge(&b), b.merge(&a));
    }

    #[test]
    fn a_patch_leaves_unset_fields_alone() {
        let mut note = blank_note();

        let mut patch = NotePatch::for_note("n1");
        patch.title = Some("after".into());
        patch.apply_to(&mut note);

        assert_eq!(note.title, "after");
        assert_eq!(note.body_md, "body", "body must survive a title-only patch");
        assert_eq!(note.color, "#fff");
    }

    #[test]
    fn an_overlay_move_leaves_everything_else_alone() {
        let mut note = blank_note();
        NotePatch::move_on_overlay("n1", -2400, 300).apply_to(&mut note);

        assert_eq!((note.overlay_x, note.overlay_y), (Some(-2400), Some(300)));
        assert_eq!(note.title, "before", "a drag must not touch the content");
        assert_eq!(note.body_md, "body");
    }

    #[test]
    fn a_patch_that_names_one_axis_moves_nothing() {
        // Half a position is not a position. Persisting one axis of a drag
        // would leave the note somewhere the user never dropped it.
        let mut note = blank_note();
        note.overlay_x = Some(10);
        note.overlay_y = Some(20);

        let mut patch = NotePatch::for_note("n1");
        patch.overlay_x = Some(999);
        patch.apply_to(&mut note);

        assert_eq!((note.overlay_x, note.overlay_y), (Some(10), Some(20)));
    }

    #[test]
    fn an_unplaced_note_stays_unplaced_through_an_ordinary_edit() {
        let mut note = blank_note();
        let mut patch = NotePatch::for_note("n1");
        patch.title = Some("after".into());
        patch.apply_to(&mut note);

        assert_eq!(note.overlay_x, None, "editing must not place the note");
    }

    #[test]
    fn opacity_is_clamped() {
        let mut note = blank_note();

        let mut patch = NotePatch::for_note("n1");
        patch.opacity = Some(4.2);
        patch.apply_to(&mut note);
        assert_eq!(note.opacity, 1.0);

        patch.opacity = Some(-1.0);
        patch.apply_to(&mut note);
        assert_eq!(note.opacity, 0.0);
    }

    #[test]
    fn a_colour_the_overlay_cannot_paint_is_ignored() {
        // No form writes one; a script or a file could.
        let mut note = blank_note();
        let before = note.color.clone();
        for bad in [
            "red",
            "",
            "#",
            "#12345",
            "#GGGGGG",
            "url(https://example.com/x)",
            "#E8C86A;x:y",
            "＃E8C86A",
        ] {
            let mut patch = NotePatch::for_note("n1");
            patch.color = Some(bad.into());
            patch.apply_to(&mut note);
            assert_eq!(note.color, before, "{bad:?}");
        }
        for good in ["#9FB5C4", "#abc", "#11223344"] {
            let mut patch = NotePatch::for_note("n1");
            patch.color = Some(good.into());
            patch.apply_to(&mut note);
            assert_eq!(note.color, good);
        }
    }

    #[test]
    fn a_card_size_of_zero_or_less_is_ignored() {
        // The overlay clamps it when drawing, but it is no size.
        let mut note = blank_note();
        for (w, h) in [(0, 200), (300, 0), (-5, -5), (i32::MIN, 10)] {
            NotePatch::resize_on_overlay("n1", w, h).apply_to(&mut note);
            assert_eq!((note.overlay_w, note.overlay_h), (None, None), "{w} × {h}");
        }
        NotePatch::resize_on_overlay("n1", 300, 200).apply_to(&mut note);
        assert_eq!((note.overlay_w, note.overlay_h), (Some(300), Some(200)));
    }
}

#[cfg(test)]
mod checklist_depth_tests {
    use super::{clean_emoji, ChecklistItem, Note, NoteDraft, NotePatch};

    #[test]
    fn an_item_stored_before_nesting_reads_as_top_level() {
        let item: ChecklistItem =
            serde_json::from_str(r#"{"id":"a","text":"milk","done":false}"#).unwrap();
        assert_eq!(item.depth, 0);
    }

    #[test]
    fn a_top_level_item_is_written_without_a_depth_field() {
        let json = serde_json::to_string(&ChecklistItem::new("milk")).unwrap();
        assert!(!json.contains("depth"));
        let mut nested = ChecklistItem::new("oat");
        nested.depth = 2;
        let back: ChecklistItem =
            serde_json::from_str(&serde_json::to_string(&nested).unwrap()).unwrap();
        assert_eq!(back.depth, 2);
    }

    #[test]
    fn an_emoji_is_set_and_cleared_by_a_patch_and_cleaned() {
        let mut note = sample_for_emoji();
        let set: NotePatch = serde_json::from_str(r#"{"id":"n","emoji":" 🛒 "}"#).unwrap();
        set.apply_to(&mut note);
        assert_eq!(note.emoji.as_deref(), Some("🛒"));
        // Absent leaves it; null clears it; blank clears it.
        let leave: NotePatch = serde_json::from_str(r#"{"id":"n","title":"x"}"#).unwrap();
        leave.apply_to(&mut note);
        assert_eq!(note.emoji.as_deref(), Some("🛒"));
        let clear: NotePatch = serde_json::from_str(r#"{"id":"n","emoji":null}"#).unwrap();
        clear.apply_to(&mut note);
        assert_eq!(note.emoji, None);
        let blank: NotePatch = serde_json::from_str(r#"{"id":"n","emoji":"   "}"#).unwrap();
        blank.apply_to(&mut note);
        assert_eq!(note.emoji, None);
    }

    #[test]
    fn clean_emoji_keeps_a_whole_sequence_and_caps_the_rest() {
        assert_eq!(clean_emoji("👨‍👩‍👧‍👦").as_deref(), Some("👨‍👩‍👧‍👦"));
        assert_eq!(clean_emoji("❤️").as_deref(), Some("❤️"));
        assert_eq!(clean_emoji(""), None);
        assert_eq!(clean_emoji("a\u{7}b"), None);
        let long = "🛒".repeat(40);
        let kept = clean_emoji(&long).unwrap();
        assert!(kept.len() <= 64 && kept.chars().all(|c| c == '🛒'));
        // A kaomoji and a classic emoticon are kept whole.
        assert_eq!(
            clean_emoji(" (╯°□°)╯︵ ┻━┻ ").as_deref(),
            Some("(╯°□°)╯︵ ┻━┻")
        );
        assert_eq!(clean_emoji(":-)").as_deref(), Some(":-)"));
        assert_eq!(clean_emoji("<3").as_deref(), Some("<3"));
    }

    fn sample_for_emoji() -> Note {
        let draft: NoteDraft =
            serde_json::from_str(r#"{"kind":"simple","title":"Groceries"}"#).unwrap();
        assert_eq!(draft.emoji, None, "a draft without an emoji reads as none");
        serde_json::from_str(
            r##"{"id":"n","kind":"simple","title":"Groceries","body_md":"","checklist":[],"color":"#E8C86A",
            "opacity":1.0,"pinned":false,"locked":false,"created_at":0,"updated_at":0,"archived_at":null,
            "trashed_at":null,"device_id":"d","version_vector":{}}"##,
        )
        .expect("a note written before V13 reads without an emoji")
    }
}
