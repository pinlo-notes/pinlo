/** Desktop host: every call lands in a `#[tauri::command]` backed by pinlo-core. */

import { convertFileSrc, invoke as rawInvoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open, save } from "@tauri-apps/plugin-dialog";

import type {
  BoardGhost,
  AlertSettings,
  BulkAction,
  BackupInspection,
  BackupStatus,
  SyncStatus,
  ExportFormat,
  ExportGrouping,
  ExportReport,
  FocusNotesResponse,
  ForegroundStatus,
  InstalledApp,
  LeftDesktop,
  NoteImage,
  Note,
  NoteDraft,
  NoteFilter,
  NoteId,
  NoteTag,
  NotePatch,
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
import { exportTypeface } from "../store/theme";
import { picturePath } from "../lib/paths";
import { wellFormed } from "../lib/wellFormed";
import type { CrashReport, GuideMessage, PinloPlatform } from "./index";

/**
 * Ends a command that returns `()`. Tauri resolves those to `null`, not the
 * `undefined` a `Promise<void>` promises, and `null` is what Settings' `track`
 * means by "the write failed": the focus-screens switch flipped itself back
 * after every save that worked.
 */
const done = (): void => undefined;

/**
 * Every command goes through here: its strings made well-formed first, so a
 * lone surrogate from a paste can't hang the call.
 */
function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return rawInvoke<T>(cmd, args === undefined ? undefined : wellFormed(args));
}

export const tauriPlatform: PinloPlatform = {
  name: "tauri",

  coreVersion: () => invoke<string>("core_version"),

  listNotes: (filter: NoteFilter = {}) => invoke<Note[]>("list_notes", { filter }),
  countNotes: (filter: NoteFilter = {}) => invoke<number>("count_notes", { filter }),
  getNote: (id: NoteId) => invoke<Note | null>("get_note", { id }),
  createNote: (draft: NoteDraft) => invoke<Note>("create_note", { draft }),
  updateNote: (patch: NotePatch) => invoke<Note>("update_note", { patch }),
  trashNote: (id: NoteId) => invoke<Note>("trash_note", { id }),
  restoreNote: (id: NoteId) => invoke<Note>("restore_note", { id }),
  archiveNote: (id: NoteId) => invoke<Note>("archive_note", { id }),
  unarchiveNote: (id: NoteId) => invoke<Note>("unarchive_note", { id }),
  deleteNote: (id: NoteId) => invoke<void>("delete_note", { id }).then(done),
  bulkApply: (ids: NoteId[], action: BulkAction) =>
    invoke<number>("bulk_apply", { ids, action }),
  purgeExpiredTrash: () => invoke<number>("purge_expired_trash"),
  emptyTrash: () => invoke<number>("empty_trash"),
  // Mirrors `purge::PURGED_EVENT` in the Rust shell.
  onTrashPurged: (handler) => listen<number>("pinlo://trash-purged", (e) => handler(e.payload)),
  search: (query: string, limit = 50) => invoke<SearchHit[]>("search_notes", { query, limit }),

  listTags: () => invoke<Tag[]>("list_tags"),
  upsertTag: (tag: Tag) => invoke<Tag>("upsert_tag", { tag }),
  deleteTag: (id: TagId) => invoke<void>("delete_tag", { id }).then(done),
  setNoteTags: (noteId: NoteId, tagIds: TagId[]) =>
    invoke<void>("set_note_tags", { noteId, tagIds }).then(done),
  tagsForNote: (noteId: NoteId) => invoke<Tag[]>("tags_for_note", { noteId }),
  listNoteTags: () => invoke<NoteTag[]>("list_note_tags"),

  foregroundStatus: () => invoke<ForegroundStatus>("foreground_status"),
  listInstalledApps: () => invoke<InstalledApp[]>("list_installed_apps"),
  openUrl: (url: string) => invoke<void>("open_url", { url }).then(done),
  openEmojiPanel: () => invoke<void>("open_emoji_panel").then(done),
  imagesFolder: () => invoke<string>("images_folder"),
  importImage: (path: string) => invoke<NoteImage>("import_image", { path }),
  importImageBytes: (data: string) => invoke<NoteImage>("import_image_bytes", { data }),
  pickImages: () => invoke<NoteImage[]>("pick_images"),
  // Mirrors `surfaces::FOREGROUND_EVENT` in the Rust shell.
  onForegroundChanged: (handler) =>
    listen<ForegroundStatus>("pinlo://foreground-app", (e) => handler(e.payload)),

  // The overlay and the drawer are native Win32 surfaces drawn from Rust.
  //  Nothing here renders them; these only ask.
  hasDesktopSurfaces: true,

  overlayVisible: () => invoke<boolean>("overlay_visible"),
  setOverlayVisible: (visible: boolean) => invoke<boolean>("set_overlay_visible", { visible }),
  toggleOverlay: () => invoke<boolean>("toggle_overlay"),
  // Mirrors `surfaces::VISIBILITY_EVENT` in the Rust shell.
  onOverlayVisibility: (handler) =>
    listen<boolean>("pinlo://overlay-visibility", (e) => handler(e.payload)),


  setDrawerVisible: (visible: boolean) => invoke<void>("set_drawer_visible", { visible }).then(done),

  enterFocus: (noteId: NoteId | null) => invoke<void>("enter_focus", { noteId }).then(done),
  focusNotes: (monitor: number) => invoke<FocusNotesResponse>("focus_notes", { monitor }),
  exitFocus: () => invoke<void>("exit_focus").then(done),
  focusReady: (monitor: number) => invoke<void>("focus_ready", { monitor }).then(done),
  setFocusPlace: (place: string) => invoke<void>("set_focus_place", { place }).then(done),
  pickFocusPlace: (place, on) => invoke<void>("pick_focus_place", { place, on }).then(done),
  moveBoardCard: (monitor, noteId, x, y, width, height) =>
    invoke<void>("move_board_card", { monitor, noteId, x, y, width, height }).then(done),
  setBoardLayout: (monitor, positions, cleared) =>
    invoke<void>("set_board_layout", { monitor, positions, cleared }).then(done),
  leaveFocus: (overlay: boolean) => invoke<void>("leave_focus", { overlay }).then(done),
  // Mirrors `surfaces::FOCUS_EXITED_EVENT` in the Rust shell.
  onFocusExited: (handler) => listen<void>("pinlo://focus-exited", () => handler()),
  // Focus mode on every screen, cards cross between windows.
  boardDragHover: (monitor, ghost) => invoke<void>("board_drag_hover", { monitor, ghost }).then(done),
  boardDragDrop: (monitor, ghost) => invoke<boolean>("board_drag_drop", { monitor, ghost }),
  onBoardChanged: (handler) => listen<void>("pinlo://board-changed", () => handler()),
  // Sent to one screen's window. `listen` alone hears what is sent to any:
  // every screen took a dropped card for its own.
  onBoardGhost: (handler) =>
    listen<BoardGhost | null>("pinlo://board-ghost", (e) => handler(e.payload), { target: getCurrentWebviewWindow().label }),
  onBoardCardArrived: (handler) =>
    listen<BoardGhost>("pinlo://board-card-arrived", (e) => handler(e.payload), { target: getCurrentWebviewWindow().label }),
  onOpenNote: (handler) => listen<string>("pinlo://open-note", (e) => handler(e.payload)),
  onOpenNoteEmoji: (handler) => listen<string>("pinlo://open-note-emoji", (e) => handler(e.payload)),
  // Mirrors `surfaces::DESKTOP_FORM_CLOSED_EVENT`.
  onDesktopFormClosed: (handler) => listen<void>("pinlo://desktop-form-closed", () => handler()),
  // Mirrors `surfaces::NOTES_CHANGED_EVENT`.
  onNotesChanged: (handler) => listen<void>("pinlo://notes-changed", () => handler()),
  guide: {
    open: () => invoke<void>("open_guide").then(done),
    close: () => invoke<void>("close_guide").then(done),
    tell: (kind, value, note = null) => invoke<void>("guide_tell", { kind, value, note }).then(done),
    now: () => invoke<GuideMessage>("guide_now"),
    place: (place) => invoke<void>("guide_place", { place }).then(done),
    openNotepad: () => invoke<void>("guide_open_notepad").then(done),
    fit: (height) => invoke<void>("fit_guide", { height }).then(done),
    keepClear: (spots) => invoke<void>("guide_keep_clear", { spots }).then(done),
    // Mirrors `guide::GUIDE_EVENT` in the Rust shell.
    onMessage: (handler) => listen<GuideMessage>("pinlo://guide", (e) => handler(e.payload)),
  },

  closeNewNote: () => invoke<void>("close_new_note").then(done),
  fitNewNote: (size) => invoke<void>("fit_new_note", size).then(done),
  // Mirrors `surfaces::FOCUS_NEW_NOTE_EVENT`.
  onNewNoteRequested: (handler) => listen<void>("pinlo://focus-new-note", () => handler()),

  createReminder: (noteId: NoteId, draft: ReminderDraft) =>
    invoke<Reminder>("create_reminder", { noteId, draft }),
  listRemindersForNote: (noteId: NoteId) =>
    invoke<Reminder[]>("list_reminders_for_note", { noteId }),
  listUpcomingReminders: (limit = 100) =>
    invoke<Reminder[]>("list_upcoming_reminders", { limit }),
  updateReminder: (id: ReminderId, draft: ReminderDraft) =>
    invoke<Reminder>("update_reminder", { id, draft }),
  snoozeReminder: (id: ReminderId, preset: SnoozePreset) =>
    invoke<Reminder>("snooze_reminder", { id, preset }),
  completeReminder: (id: ReminderId) => invoke<Reminder>("complete_reminder", { id }),
  deleteReminder: (id: ReminderId) => invoke<void>("delete_reminder", { id }).then(done),
  dismissReminder: (id: ReminderId) => invoke<Reminder>("dismiss_reminder", { id }),
  snoozeReminderFor: (id: ReminderId, minutes: number | null = null) =>
    invoke<Reminder>("snooze_reminder_for", { id, minutes }),
  ringReminderNow: (id: ReminderId) => invoke<Reminder>("ring_reminder_now", { id }),
  rescheduleReminder: (id: ReminderId, at: number) =>
    invoke<Reminder>("reschedule_reminder", { id, at }),
  setReminderAlert: (id: ReminderId, alert: AlertSettings) =>
    invoke<Reminder>("set_reminder_alert", { id, alert }),
  previewSound: (sound: string) => invoke<void>("preview_sound", { sound }).then(done),
  stopSound: () => invoke<void>("stop_sound").then(done),
  canChooseSoundFile: true,
  importSound: (path: string) => invoke<string>("import_sound", { path }),
  // Raw bytes arrive as an ArrayBuffer over the custom-protocol IPC, but as a
  // plain array of numbers when Tauri falls back to postMessage (seen
  // live): either way the editor gets an ArrayBuffer.
  soundBytes: (path: string) => invoke<ArrayBuffer | number[]>("sound_bytes", { path }).then(asArrayBuffer),
  saveSound: (name: string, data: string) => invoke<string>("save_sound", { name, data }),
  discardSound: (path: string) => invoke<void>("discard_sound", { path }).then(done),
  reminderOccurrences: (from: number, to: number) =>
    invoke<ReminderOccurrence[]>("reminder_occurrences", { from, to }),
  recentlyLeftDesktop: () => invoke<LeftDesktop[]>("recently_left_desktop"),
  markNoteOpened: (id: NoteId) => invoke<void>("mark_note_opened", { id }).then(done),
  listWritingDays: (since: string) => invoke<WritingDay[]>("list_writing_days", { since }),
  // Mirrors `reminders::FIRED_EVENT` in the Rust shell.
  onReminderFired: (handler) =>
    listen<number>("pinlo://reminder-fired", (e) => handler(e.payload)),

  // A Word file and a PDF are set in the typeface picked in Appearance.
  exportNote: (id: NoteId, format: ExportFormat, path: string) =>
    invoke<void>("export_note", { id, format, path, typeface: exportTypeface() }).then(done),
  exportAll: (format: ExportFormat, folder: string, pin?: string, grouping?: ExportGrouping) =>
    invoke<ExportReport>("export_all", { format, folder, pin: pin ?? null, grouping: grouping ?? null, typeface: exportTypeface() }),
  showInFolder: (path: string) => invoke<void>("show_in_folder", { path }).then(done),
  backupStatus: () => invoke<BackupStatus>("backup_status"),
  setBackupEnabled: (enabled: boolean) => invoke<BackupStatus>("set_backup_enabled", { enabled }),
  setBackupFolder: (path: string) => invoke<BackupStatus>("set_backup_folder", { path }),
  backupNow: () => invoke<BackupStatus>("backup_now"),
  inspectBackup: (path: string) => invoke<BackupInspection>("inspect_backup", { path }),
  restoreBackup: (path: string) => invoke<void>("restore_backup", { path }).then(done),
  openBackupFolder: () => invoke<void>("open_backup_folder").then(done),
  onBackupChanged: (handler) => listen("pinlo://backup-changed", () => handler()),
  autostartEnabled: () => invoke<boolean>("autostart_enabled"),
  setAutostart: (enabled: boolean) => invoke<boolean>("set_autostart", { enabled }),
  crashReport: () => invoke<CrashReport | null>("crash_report"),
  dismissCrashReport: () => invoke<void>("dismiss_crash_report").then(done),
  takenShortcuts: () => invoke<string[]>("taken_shortcuts"),
  syncStatus: () => invoke<SyncStatus>("sync_status"),
  onSyncStatus: (handler) => listen("pinlo://sync-status", () => handler()),
  showConflictCopy: (file: string) => invoke<void>("show_conflict_copy", { file }).then(done),
  exportNotes: (ids: NoteId[], format: ExportFormat, folder: string) =>
    invoke<number>("export_notes", { ids, format, folder, typeface: exportTypeface() }),
  importFile: (path: string) => invoke<Note>("import_file", { path }),

  hasPin: () => invoke<boolean>("has_pin"),
  setPin: (pin: string) => invoke<void>("set_pin", { pin }).then(done),
  checkPin: (pin: string) => invoke<boolean>("check_pin", { pin }),
  clearPin: (currentPin: string) => invoke<void>("clear_pin", { currentPin }).then(done),

  getSyncFolder: () => invoke<string | null>("get_sync_folder"),
  setSyncFolder: (path: string | null) => invoke<void>("set_sync_folder", { path }).then(done),
  syncNow: () => invoke<SyncReport>("sync_now"),

  getSetting: (key: string) => invoke<string | null>("get_setting", { key }),
  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }).then(done),
  // Mirrors `sync::SYNCED_EVENT` in the Rust shell.
  onSyncChanged: (handler) =>
    listen<SyncReport>("pinlo://sync-changed", (e) => handler(e.payload)),

  pickSaveFile: async (defaultName: string) => (await save({ defaultPath: defaultName })) ?? null,
  pickOpenFile: async (extensions: string[]) => {
    const result = await open({
      multiple: false,
      filters: [{ name: "Pinlo export", extensions }],
    });
    return typeof result === "string" ? result : null;
  },
  pickFolder: async () => {
    const result = await open({ directory: true, multiple: false });
    return typeof result === "string" ? result : null;
  },
};

/** A picture in Pinlo's images folder, as a URL the webview can load. */
export function imageUrl(folder: string, file: string): string {
  return convertFileSrc(picturePath(folder, file));
}

/** A raw IPC response as an ArrayBuffer, whichever way it travelled. */
export function asArrayBuffer(data: ArrayBuffer | ArrayLike<number> | null): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  return Uint8Array.from(data ?? []).buffer;
}
