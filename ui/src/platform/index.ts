/**
 * The one seam between the shared UI and whatever is hosting it.
 *
 * Everything in `src/` above this file is identical in the desktop app and the
 * web build. That is the whole reason the web demo on the landing page is
 * cheap to ship ("Frontend").
 */

import type {
  AlertSettings,
  BulkAction,
  BackupInspection,
  BackupStatus,
  SyncStatus,
  ExportFormat,
  ExportGrouping,
  ExportReport,
  BoardGhost,
  BoardSpot,
  FocusNotesResponse,
  ForegroundStatus,
  InstalledApp,
  LeftDesktop,
  NoteImage,
  Note,
  NoteDraft,
  NoteFilter,
  NoteId,
  NotePatch,
  NoteTag,
  Reminder,
  ReminderDraft,
  ReminderId,
  ReminderOccurrence,
  SearchHit,
  SnoozePreset,
  SyncReport,
  Tag,
  TagId,
  WritingDay,
} from "../types";


/** A crash's report: where it is and what it says. */
export interface CrashReport {
  path: string;
  text: string;
}

/** What the guide's windows tell each other; mirrors `guide::GuideMessage` in Rust. */
export interface GuideMessage {
  /** `step`: the guide is on this step (empty: over). `did`: the user did this. `ask`: the guide wants this from the page. `page`: what the page shows (`PageNews`, as JSON). */
  kind: string;
  value: string;
  /** With `step`: the practice note it is about. */
  note: NoteId | null;
}

/** The hands-on guide: a card in a window of its own (components/guide). */
export interface GuideHost {
  open(): Promise<void>;
  close(): Promise<void>;
  tell(kind: "step" | "did" | "ask" | "page", value: string, note?: NoteId | null): Promise<void>;
  /** The step it is on; an empty `value` when it isn't running. */
  now(): Promise<GuideMessage>;
  /** Brings up Pinlo's window, or puts it away for the desktop. */
  place(place: "app" | "desktop" | "drawer"): Promise<void>;
  openNotepad(): Promise<void>;
  /** Sizes the card's window to its page, in CSS pixels. */
  fit(height: number): Promise<void>;
  /** Moves the card off these parts of the calling window, in CSS pixels, when it covers any. */
  keepClear(spots: { left: number; top: number; width: number; height: number }[]): Promise<void>;
  onMessage(handler: (message: GuideMessage) => void): Promise<() => void>;
}

export interface PinloPlatform {
  /** Desktop only: left out where there is no desktop to guide anyone round (the website's demo). */
  readonly guide?: GuideHost;

  readonly name: "tauri" | "web";

  coreVersion(): Promise<string>;

  listNotes(filter?: NoteFilter): Promise<Note[]>;
  countNotes(filter?: NoteFilter): Promise<number>;
  getNote(id: NoteId): Promise<Note | null>;
  createNote(draft: NoteDraft): Promise<Note>;
  updateNote(patch: NotePatch): Promise<Note>;
  trashNote(id: NoteId): Promise<Note>;
  restoreNote(id: NoteId): Promise<Note>;
  archiveNote(id: NoteId): Promise<Note>;
  unarchiveNote(id: NoteId): Promise<Note>;
  deleteNote(id: NoteId): Promise<void>;
  /** One transaction for the whole selection. Resolves to the number changed. */
  bulkApply(ids: NoteId[], action: BulkAction): Promise<number>;
  /** Runs the 30-day trash purge now. Resolves to the number removed. */
  purgeExpiredTrash(): Promise<number>;
  /** Deletes every trashed note for good. Resolves to the number removed. */
  emptyTrash(): Promise<number>;
  /**
   * Subscribes to purges the host ran on its own schedule, so an open Trash
   * view stops listing notes that have been removed underneath it. Resolves to
   * an unsubscribe function.
   */
  onTrashPurged(handler: (count: number) => void): Promise<() => void>;
  search(query: string, limit?: number): Promise<SearchHit[]>;

  listTags(): Promise<Tag[]>;
  upsertTag(tag: Tag): Promise<Tag>;
  deleteTag(id: TagId): Promise<void>;
  setNoteTags(noteId: NoteId, tagIds: TagId[]): Promise<void>;
  tagsForNote(noteId: NoteId): Promise<Tag[]>;
  /** Every note-to-tag link in one read (tag chips, counts, Group by Tag). */
  listNoteTags(): Promise<NoteTag[]>;

  /** Which app the desktop shell currently detects as the foreground app. */
  foregroundStatus(): Promise<ForegroundStatus>;
  /** Opens a web or email link from a note in the default browser; others are refused. */
  openUrl(url: string): Promise<void>;
  /** Opens the system's emoji picker at the focused field; a no-op where there is none (the web). */
  openEmojiPanel(): Promise<void>;
  /** The apps installed here, A–Z; empty where there is no such list (the web). */
  listInstalledApps(): Promise<InstalledApp[]>;

  // -- images in notes -------------------------------------
  /** Pinlo's images folder, for the pictures' URLs; null where there is none (the web). */
  imagesFolder(): Promise<string | null>;
  /** Copies the picture at a path (a dropped file) into Pinlo. */
  importImage(path: string): Promise<NoteImage>;
  /** Copies a pasted picture (base64, a data URL's prefix allowed) into Pinlo. */
  importImageBytes(data: string): Promise<NoteImage>;
  /** The system's file picker for pictures; what was chosen, copied in. */
  pickImages(): Promise<NoteImage[]>;
  /**
   * Subscribes to foreground-app changes, so a "detected app" indicator stays
   * live without polling. Resolves to an unsubscribe function.
   */
  onForegroundChanged(handler: (status: ForegroundStatus) => void): Promise<() => void>;

  // -- desktop surfaces ------------------------------------------
  //
  // The overlay and the drawer are native Win32 windows drawn by Rust,
  //  so the UI never renders them — it only asks for
  // them. A browser tab has neither, which is what `hasDesktopSurfaces`
  // is for: the controls are hidden rather than throwing when clicked.

  readonly hasDesktopSurfaces: boolean;

  /** Whether the ambient overlay is currently showing. */
  overlayVisible(): Promise<boolean>;
  /** Reveal all / hide all. Resolves to the state it settled on. */
  setOverlayVisible(visible: boolean): Promise<boolean>;
  toggleOverlay(): Promise<boolean>;
  /**
   * Subscribes to visibility changes made elsewhere — the tray, the global
   * hotkeys — so an open window cannot disagree with the overlay it controls.
   * Resolves to an unsubscribe function.
   */
  onOverlayVisibility(handler: (visible: boolean) => void): Promise<() => void>;

  setDrawerVisible(visible: boolean): Promise<void>;

  // -- focus mode --------------------------------------------------
  //
  // Entering focus mode lives in Rust (`surfaces.rs`): the hotkey, the tray,
  // a click on a desktop note or a Drawer row open the focus windows
  // directly. U2's Home called `enterFocus` from here; since F1.1 no page
  // does — see the Rust command's doc comment for why it had to
  // become `async` before that was safe. A focus window's own page
  // (`?focus=<monitor>`, `FocusView.tsx`) is the only caller of the three
  // below it — it fetches its own notes and leaves focus mode (the "Focus is
  // on" card's ×, Hide notes).

  /**
   * Opens focus mode on the pointer's screen, zoomed to `noteId` if given
   * (`null` opens with nothing zoomed). Idempotent while already active.
   */
  enterFocus(noteId: NoteId | null): Promise<void>;
  /** This monitor's notes, already positioned, and which one (if any) to open zoomed here. */
  focusNotes(monitor: number): Promise<FocusNotesResponse>;
  /** Tears down every focus window and restores the read-only layer and the drawer as they were. */
  exitFocus(): Promise<void>;
  /** The page's own "I have painted" signal, for the cold/warm start measurement. */
  focusReady(monitor: number): Promise<void>;
  /**
   * Switches the board's place (the chip): `desktop` or `app:<target>`.
   *  That place alone: the places ticked in Filter are let go.
   */
  setFocusPlace(place: string): Promise<void>;
  /**
   * Ticks or unticks one place in Filter, desktop only: the board shows the
   * ticked places' notes together until the last is unticked or
   * `setFocusPlace`. What is moved meanwhile is remembered, never saved.
   */
  pickFocusPlace?(place: string, on: boolean): Promise<void>;
  /**
   * Saves where a card was left on this board, in the board window's CSS px;
   * `width`/`height` when it was resized there (V12, never the note's square).
   */
  moveBoardCard(
    monitor: number,
    noteId: NoteId,
    x: number,
    y: number,
    width: number | null,
    height: number | null,
  ): Promise<void>;
  /**
   * Saves a whole board at once (Tidy, and its Undo): every spot in
   * `positions`, and the `cleared` cards back to the row of never-placed
   * ones. All or nothing.
   */
  setBoardLayout(monitor: number, positions: BoardSpot[], cleared: NoteId[]): Promise<void>;
  /**
   * Focus mode on every screen, desktop only: while a card is
   * dragged past this window's edge, the other windows draw what is over
   * them (`onBoardGhost`); `null` once none of it is.
   */
  boardDragHover?(monitor: number, ghost: BoardGhost | null): Promise<void>;
  /**
   * A card let go outside this window: true if another screen's window took
   * it (`onBoardCardArrived` there), false if it goes back.
   */
  boardDragDrop?(monitor: number, ghost: BoardGhost): Promise<boolean>;
  /** Every screen: a card changed screens, or the place changed. Reload. */
  onBoardChanged?(handler: () => void): Promise<() => void>;
  /** The outline of a card being dragged in from another screen, or `null`. */
  onBoardGhost?(handler: (ghost: BoardGhost | null) => void): Promise<() => void>;
  /** A card dropped here from another screen: save it on this board. */
  onBoardCardArrived?(handler: (ghost: BoardGhost) => void): Promise<() => void>;
  /** Leaves focus mode: the "Focus is on" card's × keeps the squares (`true`), the bar's ✕ turns them off. */
  leaveFocus(overlay: boolean): Promise<void>;
  /**
   * Subscribes to focus mode exiting (from any monitor, or the hotkey), so
   * the main window reloads whatever was edited during the session. Resolves
   * to an unsubscribe function.
   */
  onFocusExited(handler: () => void): Promise<() => void>;
  /**
   * Subscribes to a square on the desktop being clicked: the shell
   * brings this window forward and names the note to open in the View
   * overlay. Resolves to an unsubscribe function.
   */
  onOpenNote(handler: (id: NoteId) => void): Promise<() => void>;
  /** A desktop square's Set emoji…: open that note at its emoji field. */
  onOpenNoteEmoji(handler: (id: NoteId) => void): Promise<() => void>;

  // -- the desktop form window (Ctrl Shift Alt N, the Drawer's New note, a
  //    square's note over the desktop: `?compose=1`) ----------------

  /**
   * Subscribes to the desktop form window closing, so an open main window
   * reloads a note it may have made or changed. Resolves to an unsubscribe
   * function.
   */
  onDesktopFormClosed(handler: () => void): Promise<() => void>;
  /**
   * The overlay changed a note the main window shows (put away into
   * the Drawer, its emoji removed), so an open main window reloads its lists.
   * Resolves to an unsubscribe function.
   */
  onNotesChanged(handler: () => void): Promise<() => void>;
  /** Closes the New note window (Ctrl Shift Alt N, `?compose=1`) once its form is done. */
  closeNewNote(): Promise<void>;
  /**
   * Sizes the floating New note window (`float=1`, lib/floatingNote) to what
   * its form asks for, in CSS pixels, and the smallest it may be resized to.
   * The first call centres it on its screen and shows it; later ones (a
   * switch between Simple and Complex) keep its top-left corner, inside the
   * screen, moving its right and bottom edges smoothly when `animate`.
   * Resolves once the window has its new size.
   */
  fitNewNote(size: {
    width: number;
    height: number;
    minWidth: number;
    minHeight: number;
    animate?: boolean;
  }): Promise<void>;
  /**
   * Subscribes to Ctrl Shift Alt N pressed while focus mode is open: the
   * Focused board opens its own New note. Resolves to an unsubscribe function.
   */
  onNewNoteRequested(handler: () => void): Promise<() => void>;

  // -- reminders -----------------------------------------------------

  createReminder(noteId: NoteId, draft: ReminderDraft): Promise<Reminder>;
  listRemindersForNote(noteId: NoteId): Promise<Reminder[]>;
  /** Every not-yet-completed reminder across every note, effective-due-time ascending. */
  listUpcomingReminders(limit?: number): Promise<Reminder[]>;
  /** Wholesale replace — see `ReminderDraft`'s comment. */
  updateReminder(id: ReminderId, draft: ReminderDraft): Promise<Reminder>;
  snoozeReminder(id: ReminderId, preset: SnoozePreset): Promise<Reminder>;
  completeReminder(id: ReminderId): Promise<Reminder>;
  deleteReminder(id: ReminderId): Promise<void>;
  /**
   * Subscribes to the shell's own scheduler firing one or more reminders, so
   * an open window drops due badges and reloads the upcoming list without
   * polling. Resolves to an unsubscribe function.
   */
  onReminderFired(handler: (count: number) => void): Promise<() => void>;

  // -- reminders: the six card states and alerts ---------------------
  //
  // Each is one transition of the core's shared state machine
  // (`pinlo_core::reminder_flow`); the host stamps "now".

  /** Dismiss, from any card. */
  dismissReminder(id: ReminderId): Promise<Reminder>;
  /** Snooze N min; omitted `minutes` = the reminder's own snooze length. */
  snoozeReminderFor(id: ReminderId, minutes?: number | null): Promise<Reminder>;
  /** Ring now: ends a snooze and rings immediately. */
  ringReminderNow(id: ReminderId): Promise<Reminder>;
  /** Reschedule… to an exact time (epoch ms). */
  rescheduleReminder(id: ReminderId, at: number): Promise<Reminder>;
  /** The Alert popover's Done. */
  setReminderAlert(id: ReminderId, alert: AlertSettings): Promise<Reminder>;
  /**
   * The Alert popover's ▶: one of the four voices, or (desktop) a file, played
   * once. Rejects while an alarm is ringing — the alarm has the speakers.
   */
  previewSound(sound: string): Promise<void>;
  /**
   * Every time a reminder comes due in `[from, to)` (epoch ms), soonest
   * first, recurring rules expanded by the core — the week strip.
   */
  reminderOccurrences(from: number, to: number): Promise<ReminderOccurrence[]>;
  /** Stops a preview. Never silences a ringing alarm: Snooze and Dismiss do that. */
  stopSound(): Promise<void>;
  /** Whether "Choose a file…" can be offered: the desktop plays the user's own file; a browser tab cannot. */
  readonly canChooseSoundFile: boolean;
  /**
   * Copies a chosen sound into Pinlo's own sounds folder,
   * so moving or deleting the original never silences an alarm. The copy's path.
   */
  importSound(path: string): Promise<string>;
  /** The bytes of one of Pinlo's sounds, for the trim editor to decode. */
  soundBytes(path: string): Promise<ArrayBuffer>;
  /** Saves a trimmed sound (a WAV, base64) named after `name`; its path. */
  saveSound(name: string, data: string): Promise<string>;
  /** Deletes one of Pinlo's sounds: the full-length copy a trim replaced or was cancelled on. */
  discardSound(path: string): Promise<void>;

  // -- Rediscover and the writing streak ------------------------------

  /** Notes recently taken off the desktop, newest first (On the desktop). */
  recentlyLeftDesktop(): Promise<LeftDesktop[]>;
  /** A note was opened in View/Edit. Not an edit. */
  markNoteOpened(id: NoteId): Promise<void>;
  /** The writing log from `since` (`YYYY-MM-DD`) on, oldest first. */
  listWritingDays(since: string): Promise<WritingDay[]>;

  // -- export / import ------------------------------------------------
  //
  // Markdown is also the folder-sync file format (`crate::export`), so
  // exporting one note and syncing a whole folder can never drift into two
  // dialects of the same idea.

  /** Writes one note to `path` in `format`. `path` comes from `pickSaveFile`. */
  exportNote(id: NoteId, format: ExportFormat, path: string): Promise<void>;
  /**
   * Every active/archived note into `folder`, one file per note or, for Word
   * and Google Docs, as `grouping` asks. Locked notes go in only
   * with the PIN; without it they are left out and counted. A Word
   * file is set in the typeface picked in Appearance, which the host reads.
   */
  exportAll(format: ExportFormat, folder: string, pin?: string, grouping?: ExportGrouping): Promise<ExportReport>;

  // Backups: a daily `.pinlobackup` in a folder the user can see,
  // and a restore that swaps it in at the next start. Desktop only.
  backupStatus(): Promise<BackupStatus>;
  setBackupEnabled(enabled: boolean): Promise<BackupStatus>;
  /** Refused unless Pinlo can write there. */
  setBackupFolder(path: string): Promise<BackupStatus>;
  /** A manual backup, never skipped; rejects with words for the card. */
  backupNow(): Promise<BackupStatus>;
  /** Checks a backup file and says what it holds; changes nothing. */
  inspectBackup(path: string): Promise<BackupInspection>;
  /** Saves the current notes first, stages the backup, and restarts Pinlo. */
  restoreBackup(path: string): Promise<void>;
  openBackupFolder(): Promise<void>;
  /** A backup made or failed, or a setting changed. */
  onBackupChanged(handler: () => void): Promise<() => void>;

  /** Whether Pinlo starts with the computer. Desktop only. */
  autostartEnabled(): Promise<boolean>;
  /** Resolves to whether it now does. */
  setAutostart(enabled: boolean): Promise<boolean>;
  /** The newest report of a crash nobody has been told about. */
  crashReport(): Promise<CrashReport | null>;
  dismissCrashReport(): Promise<void>;
  /** The global shortcuts another app held at start-up, as accelerators. */
  takenShortcuts(): Promise<string[]>;
  /** Folder sync's last result and the conflict copies waiting in the folder. */
  syncStatus(): Promise<SyncStatus>;
  /** After every pass, background or Sync now. */
  onSyncStatus(handler: () => void): Promise<() => void>;
  /** Opens the file manager on the sync folder with that conflict copy selected. */
  showConflictCopy(file: string): Promise<void>;
  /** Opens an export's folder (or the folder a Notion .zip is in) in the file manager. */
  showInFolder(path: string): Promise<void>;
  /** The chosen notes, one file each into `folder` (F1.5 bulk Export). Resolves to the number written. */
  exportNotes(ids: NoteId[], format: ExportFormat, folder: string): Promise<number>;
  /** Imports a `.md` or `.json` export as a **new** note — a fresh id, not the one in the file. */
  importFile(path: string): Promise<Note>;

  // -- PIN note lock ---------------------------------------------------
  //
  // One PIN, device-local, gates whichever notes carry `locked: true`. Not
  // encryption — see ADR 0004. A forgotten PIN has no recovery, by design.

  hasPin(): Promise<boolean>;
  setPin(pin: string): Promise<void>;
  /** `false` for a wrong PIN; rejects if no PIN has ever been set. */
  checkPin(pin: string): Promise<boolean>;
  /** Rejects if `currentPin` is wrong. */
  clearPin(currentPin: string): Promise<void>;

  // -- folder sync ------------------------------------------------------

  /** `null` means folder sync is off. */
  getSyncFolder(): Promise<string | null>;
  /** `null` turns folder sync off. */
  setSyncFolder(path: string | null): Promise<void>;
  /** Runs a sync pass immediately and reports what it did. */
  syncNow(): Promise<SyncReport>;
  /**
   * Subscribes to a background sync pass that changed something, so an open
   * window reloads its note list. Resolves to an unsubscribe function.
   */
  onSyncChanged(handler: (report: SyncReport) => void): Promise<() => void>;

  // -- device-local UI settings ---------------------------------------
  //
  // Home's composer remembers what the gear pinned. The desktop puts it in
  // `pinlo-core`'s `settings` table — the same place the drawer's anchors
  // and the overlay's last visibility live — through two commands whose Rust
  // side only accepts `compose.*` keys, so this is not a general key-value
  // channel into the store. The web build has no such table (`core-wasm`
  // exposes no settings binding) and uses `localStorage`, which is the same
  // class of storage the theme and typeface preferences already use there.
  //
  // Device-local by definition: a "new notes are always Sage" preference is
  // about this machine's habits, not a note anyone would want synced.

  /** `null` when the key has never been written. */
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;

  // -- native pickers ---------------------------------------------------
  //
  // Desktop-only, like everything else gated on `hasDesktopSurfaces`: a
  // browser tab has no native save/open/folder dialog to offer.

  pickSaveFile(defaultName: string): Promise<string | null>;
  pickOpenFile(extensions: string[]): Promise<string | null>;
  pickFolder(): Promise<string | null>;
}

let cached: PinloPlatform | null = null;

/** True when running inside the Tauri webview rather than a browser tab. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Resolves the host lazily and caches it: the check touches `window`, which
 * is not there during SSR or in a bare test runner.
 */
export async function platform(): Promise<PinloPlatform> {
  if (cached) return cached;

  // Pinlo runs only in its own window; a browser tab has no host to talk to
  // unless the page hosting the screens handed one in (`providePlatform`).
  if (!isTauri()) throw new Error("Pinlo runs in its desktop app only.");
  const loaded = (await import("./tauri")).tauriPlatform;

  // Whatever was set while the import was in flight wins (a test's seam, or a
  // concurrent first call), so a late import never replaces it.
  cached ??= loaded;
  return cached;
}

/**
 * Hands the screens a platform from outside the desktop app: the website's
 * demo (pinlonotes.com/demo) supplies its own, over the engine built for the
 * browser. See `docs/hosting-the-screens.md`.
 *
 * Call it once, before anything renders: every later `platform()` resolves to
 * `host`, and the desktop app's own detection is never consulted. Handing in
 * the same object again is harmless; handing in a different one after the
 * screens already hold a platform throws, because mounted screens would keep
 * talking to the old one. The desktop app never calls this.
 */
export function providePlatform(host: PinloPlatform): void {
  if (cached && cached !== host) {
    throw new Error(
      "providePlatform() came too late: the screens already have a platform. Call it before they mount.",
    );
  }
  cached = host;
}

/** Test seam. Never called by application code. */
export function __setPlatform(next: PinloPlatform | null): void {
  cached = next;
}
