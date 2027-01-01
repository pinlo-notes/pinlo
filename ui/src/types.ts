/**
 * Mirror of the `pinlo-core` model.
 *
 * Field names are snake_case because they come straight off serde with no
 * rename attribute — renaming at the boundary would mean maintaining the same
 * mapping again in the WASM and UniFFI shells. The wire shape is the Rust
 * shape, everywhere.
 */

export type NoteId = string;
export type TagId = string;
/** Milliseconds since the Unix epoch. */
export type Timestamp = number;

export type NoteKind = "simple" | "complex";
export type TagKind = "manual" | "app" | "site";
export type NoteState = "active" | "archived" | "trashed" | "all";

export type NoteSort =
  | "pinned_then_updated"
  | "updated_desc"
  | "updated_asc"
  | "created_desc"
  | "created_asc"
  | "title_asc"
  | "title_desc"
  | "manual";

/** One lifecycle change applied to a whole selection in a single transaction. */
export type BulkAction =
  | "trash"
  | "restore"
  | "archive"
  | "unarchive"
  | "pin"
  | "unpin"
  | "delete";

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  /** Nesting level, 0 = top level. Absent on items saved before nesting. */
  depth?: number;
}

/**
 * A tag: a **normal** tag (`kind` "manual", no attachment)
 * is for organising; an **attachment** tag (`kind` "app") carries exactly
 * one app, the same three fields a note's own attachment has, and its notes
 * float on the desktop while that app is in front. The store derives `kind`
 * from the attachment on every write. The three fields are optional here so
 * a normal tag can be written without them; the store returns them as `null`.
 */
export interface Tag {
  id: TagId;
  name: string;
  color: string;
  kind: TagKind;
  attached_platform?: string | null;
  attached_target?: string | null;
  attached_label?: string | null;
}

/**
 * What the desktop shell currently detects as the foreground application.
 *
 * `supported: false` means this platform has no foreground-detection API at
 * all (Wayland is the motivating case) — distinct from `supported: true`
 * with an empty `identifier`, which just means nothing is focused right now.
 * Conflating the two is exactly the silent-failure the plan's Wayland
 * fallback exists to avoid.
 */
export interface ForegroundStatus {
  supported: boolean;
  identifier: string;
  window_title: string;
}

/**
 * An app installed on this machine: what the Start menu calls it, its
 * .exe (the attachment target), and its icon as a `data:` URL when one was
 * read. Listed by "Attach to…".
 */
export interface InstalledApp {
  name: string;
  exe: string;
  icon: string | null;
}

/**
 * One image in a note (V15): a file Pinlo copied into its own
 * `images` folder, and its size in pixels.
 */
export interface NoteImage {
  id: string;
  /** The file's name in Pinlo's images folder. */
  file: string;
  width: number;
  height: number;
}

export interface Note {
  id: NoteId;
  kind: NoteKind;
  title: string;
  body_md: string;
  checklist: ChecklistItem[];
  color: string;
  opacity: number;
  /** Kept at the top of lists and of Home's Recent sheet (ordering only). */
  pinned: boolean;
  /** Drawn on the desktop overlay and listed in the drawer (migration V8). */
  on_desktop: boolean;
  locked: boolean;
  created_at: Timestamp;
  updated_at: Timestamp;
  archived_at: Timestamp | null;
  trashed_at: Timestamp | null;
  device_id: string;
  version_vector: Record<string, number>;
  /**
   * Where this note sits on the native overlay, in physical virtual-screen
   * pixels. `null` means never placed, which is what lets the overlay tell a
   * note it should auto-tile from one deliberately dragged to the corner.
   */
  overlay_x: number | null;
  overlay_y: number | null;
  /** The open card's size on the Unfocused desktop, px at 100 %.
   *  `null` means never resized — the card fits its content. Device-local,
   *  like overlay_x/y. */
  overlay_w: number | null;
  overlay_h: number | null;
  /** F1.7 (V14): kept open on the Unfocused desktop as its whole card rather
   *  than a square. Device-local. */
  overlay_open?: boolean;
  /** F1.8 (V16): an open card stays at full strength while the user types.
   *  Device-local. */
  overlay_full?: boolean;
  /** F1.9 (V17): which picture an open card shows, from 0; device-local. */
  overlay_picture?: number;
  /** F1.9 (V17): an open card shows its text instead of its pictures; device-local. */
  overlay_text?: boolean;
  /** Manual board order (U1 drag-to-reorder). Device-local, like overlay_x/y. */
  sort_index: number;
  /** When it was last opened in View/Edit (Rediscover). Device-local;
   *  never an edit. `null` = not opened since the field existed. */
  opened_at: Timestamp | null;
  /** The app this note is attached to (V10): shown on the
   *  overlay while that app is in front. All three set together or all null.
   *  Synced and exported. */
  attached_platform: string | null;
  attached_target: string | null;
  attached_label: string | null;
  /** F1.7 (V13): an emoji the desktop square shows in place of its two
   *  letters, and cards before the title; absent / null = the letters. */
  emoji?: string | null;
  /** The note's images, in order (V15); absent = none. */
  images?: NoteImage[];
}

/** A note's app attachment as one value. */
export interface Attachment {
  /** `"windows"` today — the `AppBinding` vocabulary. */
  platform: string;
  /** Executable name, matching `ForegroundStatus.identifier`. */
  target: string;
  /** The name shown on the card. */
  label: string;
}

/** One note-to-tag link (`list_note_tags`). */
export interface NoteTag {
  note_id: NoteId;
  tag_id: TagId;
}

export interface NoteDraft {
  kind: NoteKind;
  title?: string;
  body_md?: string;
  checklist?: ChecklistItem[];
  color?: string | null;
  opacity?: number | null;
  pinned?: boolean;
  on_desktop?: boolean;
  /** The square's emoji; absent for the two letters. */
  emoji?: string | null;
}

/** Omitted fields are left untouched by the store. */
export interface NotePatch {
  id: NoteId;
  kind?: NoteKind;
  title?: string;
  body_md?: string;
  checklist?: ChecklistItem[];
  color?: string;
  opacity?: number;
  pinned?: boolean;
  on_desktop?: boolean;
  locked?: boolean;
  /** Set together: half a position is not a position. */
  overlay_x?: number;
  overlay_y?: number;
  /** Set together, like overlay_x/y. */
  overlay_w?: number;
  overlay_h?: number;
  /** Keep it open on the Unfocused desktop, or back to its square. */
  overlay_open?: boolean;
  /** Keep an open card at full strength while typing, or let it fade. */
  overlay_full?: boolean;
  /** The open card's picture (from 0), and text instead of pictures. */
  overlay_picture?: number;
  overlay_text?: boolean;
  sort_index?: number;
  /** F1.5. Absent = leave alone; `null` = detach; an object = attach. */
  attach?: Attachment | null;
  /** F1.7. Absent = leave alone; `null` = back to the two letters. */
  emoji?: string | null;
  /** Replaces the note's images (add, remove, reorder). */
  images?: NoteImage[];
}

export interface NoteFilter {
  state?: NoteState;
  tag_id?: string | null;
  kind?: NoteKind | null;
  pinned_only?: boolean;
  /** Overlay auto-filter target: an executable identifier, or `null` for no filtering. */
  app_target?: string | null;
  sort?: NoteSort;
  limit?: number | null;
  offset?: number | null;
}

export interface SearchHit {
  note: Note;
  /** BM25 rank: lower is a better match. */
  rank: number;
  /** Body excerpt with matches wrapped in `<mark>`. */
  snippet: string;
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export type ReminderId = string;
export type ReminderKind = "clock" | "calendar";
export type ReminderState = "pending" | "snoozed" | "completed";

/** The three snooze presets the plan names. The shell stamps "now"; the UI only ever names one of these. */
export type SnoozePreset = "fifteen_minutes" | "one_hour" | "tomorrow";

export interface Reminder {
  id: ReminderId;
  note_id: NoteId;
  kind: ReminderKind;
  /** The next due time, ignoring an active snooze. Moves forward on every fire of a `calendar` reminder. */
  fire_at: Timestamp;
  /** `calendar` only: the immutable RRULE anchor. Equal to `fire_at` at creation for `clock`, unused for it. */
  dtstart: Timestamp;
  /** `calendar` only: RFC 5545 RRULE text, without a DTSTART line. */
  rrule: string | null;
  snooze_until: Timestamp | null;
  state: ReminderState;
  /** F1.3. Pre-F1.3 reminders read as "notification" / "chime" / 15. */
  alert: ReminderAlert;
  /** One of `BuiltinSound`, or the path of the user's own file. */
  sound: string;
  snooze_minutes: number;
  /** Set while an alarm is ringing: when it started. */
  ringing_since: Timestamp | null;
  /** The occurrence that came due and was never acted on (Missed card). */
  missed_at: Timestamp | null;
}

/** How a reminder alerts. */
export type ReminderAlert = "alarm" | "notification";

/** The four generated voices. Any other `sound` is a file path. */
export type BuiltinSound = "chime" | "bell" | "soft_rise" | "birdsong";

/** What the Alert popover edits, and what Settings → Reminders keeps as defaults. */
export interface AlertSettings {
  alert: ReminderAlert;
  sound: string;
  snooze_minutes: number;
}

/** One day of the writing log (F1.3 streak). */
/** A note taken off the desktop, and when (On the desktop). Device-local. */
export interface LeftDesktop {
  note_id: NoteId;
  at: Timestamp;
}

/** One time a reminder comes due inside a window (the week strip). */
export interface ReminderOccurrence {
  reminder_id: ReminderId;
  note_id: NoteId;
  at: Timestamp;
}

export interface WritingDay {
  /** `YYYY-MM-DD`, local. */
  day: string;
  edits: number;
}

/** What the UI supplies to create or wholesale-replace a reminder — see `Reminder::update` on the Rust side for why this replaces rather than patches. */
export interface ReminderDraft {
  kind: ReminderKind;
  /** `clock`: the alarm time. `calendar`: the RRULE anchor — also becomes the first `fire_at`. */
  fire_at: Timestamp;
  /** Required for `calendar`, ignored for `clock`. */
  rrule?: string | null;
  /** Absent: this device's defaults on create, unchanged on update. */
  alert?: AlertSettings | null;
}

// ---------------------------------------------------------------------------
// Portability — export/import, folder sync
// ---------------------------------------------------------------------------

/** Markdown is also the folder-sync file format; PDF is export-only. */
/** Pinlo's own formats, and the destinations a note can be written for. */
export type ExportFormat = "markdown" | "json" | "pdf" | "obsidian" | "notion" | "word" | "google_docs";

/**
 * How Export everything splits a Word or Google Docs export: a
 * file per note (the default), a file per tag (a note with two tags is in
 * both; notes without one go in "Untagged"), or all notes in one file.
 */
export type ExportGrouping = "per_note" | "per_tag" | "one_file";

/** Folder sync's last result. */
export interface SyncStatus {
  last_ok_at: Timestamp | null;
  last_error: string | null;
  skipped: string[];
  conflict_copies: ConflictCopy[];
}

/**
 * A conflict copy in the sync folder, each lost edit once: the
 * note it holds and when it was made, and its file for Show in folder.
 */
export interface ConflictCopy {
  file: string;
  title: string;
  made_at: Timestamp | null;
}

/** One `.pinlobackup` in the backup folder. */
export interface BackupEntry {
  path: string;
  name: string;
  kind: "auto" | "manual" | "before-restore";
  created_at: Timestamp;
  bytes: number;
  /** `null` when the file's manifest can't be read. */
  notes: number | null;
}

/** What Settings → Backup shows. */
export interface BackupStatus {
  enabled: boolean;
  folder: string;
  last_ok_at: Timestamp | null;
  last_checked_at: Timestamp | null;
  last_error: string | null;
  failing_since: Timestamp | null;
  running: boolean;
  /** Newest first. */
  backups: BackupEntry[];
  total_bytes: number;
  /** What a restore at this start did, said once. */
  restored: { ok: boolean; message: string } | null;
}

/** What a backup holds, asked before restoring it. */
export interface BackupInspection {
  created_at: Timestamp;
  notes: number;
  has_pin: boolean;
  current_notes: number;
}

/** What Export everything wrote: locked notes go in only with the PIN. */
export interface ExportReport {
  written: number;
  locked_left_out: number;
  /** Where it went: the folder, or a Notion export's .zip. */
  path: string;
}

/** What one folder-sync pass did — enough to show the user, not enough to need the folder read back. */
export interface SyncReport {
  written: number;
  imported_new: number;
  updated_local: number;
  /** File names of any conflict copies written this pass. */
  conflicts: string[];
  /** `.md` files the pass could not read as a note, left as they are. */
  skipped: string[];
}

// ---------------------------------------------------------------------------
// Focus mode
// ---------------------------------------------------------------------------

/** Physical virtual-screen pixels — the space every focus-mode rect is given in. */
export interface PhysicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A card's place in its focus window, in that window's CSS px. */
export interface CardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A card on the Focused board: the full note, where it sits on this board
 * (its own spot per place, V12; never the note's desktop square), and the app
 * it is attached to, for its "Also in <app>" chip.
 */
export type FocusNote = Note & {
  card: CardRect;
  also_in: string | null;
  /** Whether it has a spot saved on this board; `false` while it sits in the row of never-placed cards. */
  placed: boolean;
};

/** One card's spot as the board saves it (`setBoardLayout`): the window's CSS px, and a size when it has one. */
export interface BoardSpot {
  noteId: NoteId;
  x: number;
  y: number;
  width?: number | null;
  height?: number | null;
}

/**
 * A card dragged across screens in focus mode: the pointer in the window's
 * own CSS px (`x`, `y`: the sender's, which the shell turns into the
 * receiver's), where the card was held (board units), its size, and what is
 * on it, so the other screen draws the card itself.
 */
export interface BoardGhost {
  noteId: NoteId;
  x?: number;
  y?: number;
  grabX: number;
  grabY: number;
  width: number;
  height: number;
  face?: { note: FocusNote; tags: Tag[] };
}

/** A place the board's chip can switch to. */
export interface FocusPlace {
  /** `desktop` or `app:<target>`. */
  place: string;
  /** "Desktop", or the app as Pinlo names it. */
  label: string;
  /** The app's icon as a data URL; null for the desktop or an app the Start menu doesn't list. */
  icon: string | null;
  /** How many notes the place holds: the desktop its desktop notes; an app those attached to it. */
  count: number;
}

/** What `focus_notes(monitor)` answers: the board on its screen, the glass alone elsewhere. */
export interface FocusNotesResponse {
  /** The board's cards; empty where `board` is false. */
  notes: FocusNote[];
  /** Whether this window shows cards: the pointer's screen, or with "every
   *  screen" on, every screen, each its own. */
  board: boolean;
  /** Whether this window has the bar: the screen focus mode opened on. */
  bar: boolean;
  /** "Every screen" on: a card dragged off this window moves to the screen under the pointer. */
  all_screens: boolean;
  /** With every screen on, the other screens, in this window's CSS px. */
  others?: { left: number; top: number; right: number; bottom: number }[];
  /** The board's place and its label. */
  place: string;
  place_label: string;
  /** Desktop, the app that was in front, then every app a note is attached to. */
  places: FocusPlace[];
  /** The places ticked in Filter: while there are any, `notes` are theirs
   *  together, in fresh rows whose changes are not saved, not `place`'s. */
  picks: string[];
  /** This monitor's bounds, physical px. */
  monitor: PhysicalRect;
  /** 1.0 at 100%. */
  scale: number;
  /** The note to open zoomed here, if `enter_focus` was asked to open one and it lives on this monitor. */
  open_note_id: NoteId | null;
  /** The app that was in front when this session was entered; empty when
   *  none was detected. Sampled once at entry, not live — see
   *  `FocusSession::foreground_app`'s doc comment in `surfaces.rs` for why a
   *  live read from inside the focus window would show Pinlo itself. */
  foreground_app: string;
}
