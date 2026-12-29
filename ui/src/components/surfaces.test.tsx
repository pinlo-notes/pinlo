import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import OverlayToggle from "./OverlayToggle";
import { __setPlatform, type PinloPlatform } from "../platform";
import type { Note, Reminder } from "../types";

/**
 * The UI half of M2's desktop surfaces.
 *
 * There is deliberately little of it: the overlay and the drawer are native
 * Win32 windows drawn from Rust, so the React app never
 * renders them. What it does own is the controls that ask for them — and the
 * one rule those have to obey is that they are *absent* on the web build
 * rather than present and broken.
 */

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "milk",
    checklist: [],
    color: "#FFF4B8",
    opacity: 1,
    pinned: false,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: 0,
    archived_at: null,
    trashed_at: null,
    device_id: "test",
    version_vector: { test: 1 },
    overlay_x: null,
    overlay_y: null,
    overlay_w: null,
    overlay_h: null,
    sort_index: 0,
    opened_at: null,
    attached_platform: null,
    attached_target: null,
    attached_label: null,
    ...overrides,
  };
}

function host(overrides: Partial<PinloPlatform> = {}): PinloPlatform {
  return {
    name: "tauri",
    coreVersion: async () => "0.1.0",
    listNotes: async () => [],
    countNotes: async () => 0,
    getNote: async () => note(),
    createNote: async () => note(),
    updateNote: async () => note(),
    trashNote: async () => note(),
    restoreNote: async () => note(),
    archiveNote: async () => note(),
    unarchiveNote: async () => note(),
    deleteNote: async () => undefined,
    bulkApply: async () => 0,
    purgeExpiredTrash: async () => 0,
    emptyTrash: async () => 0,
    onTrashPurged: async () => () => {},
    search: async () => [],
    listTags: async () => [],
    upsertTag: async (tag) => tag,
    deleteTag: async () => undefined,
    setNoteTags: async () => undefined,
    tagsForNote: async () => [],
    listNoteTags: async () => [],

    listInstalledApps: async () => [],
    openUrl: async () => undefined,
    openEmojiPanel: async () => undefined,
    imagesFolder: async () => null,
    importImage: async () => {
      throw new Error("no images in tests");
    },
    importImageBytes: async () => {
      throw new Error("no images in tests");
    },
    pickImages: async () => [],
    foregroundStatus: async () => ({ supported: false, identifier: "", window_title: "" }),
    onForegroundChanged: async () => () => {},

    hasDesktopSurfaces: true,
    overlayVisible: async () => true,
    setOverlayVisible: async () => true,
    toggleOverlay: async () => false,
    onOverlayVisibility: async () => () => {},
    setDrawerVisible: async () => undefined,
    setFocusPlace: async () => undefined,
    moveBoardCard: async () => undefined,
    setBoardLayout: async () => undefined,
    leaveFocus: async () => undefined,
    enterFocus: async () => undefined,
    focusNotes: async () => {
      throw new Error("not used in this test");
    },
    exitFocus: async () => undefined,
    focusReady: async () => undefined,
    onFocusExited: async () => () => {},
    onDesktopFormClosed: async () => () => {},
    onNotesChanged: async () => () => {},
    closeNewNote: async () => undefined,
    fitNewNote: async () => undefined,
    onNewNoteRequested: async () => () => {},
    onOpenNote: async () => () => {},
    onOpenNoteEmoji: async () => () => {},

    createReminder: async () => reminder(),
    listRemindersForNote: async () => [],
    listUpcomingReminders: async () => [],
    updateReminder: async () => reminder(),
    snoozeReminder: async () => reminder(),
    completeReminder: async () => reminder(),
    deleteReminder: async () => undefined,
    onReminderFired: async () => () => {},
    dismissReminder: async () => {
      throw new Error("dismissReminder is not used by this test");
    },
    snoozeReminderFor: async () => {
      throw new Error("snoozeReminderFor is not used by this test");
    },
    ringReminderNow: async () => {
      throw new Error("ringReminderNow is not used by this test");
    },
    rescheduleReminder: async () => {
      throw new Error("rescheduleReminder is not used by this test");
    },
    setReminderAlert: async () => {
      throw new Error("setReminderAlert is not used by this test");
    },
    previewSound: async () => undefined,
    stopSound: async () => undefined,
    canChooseSoundFile: false,
    importSound: async () => "",
    soundBytes: async () => new ArrayBuffer(0),
    saveSound: async () => "",
    discardSound: async () => undefined,
    markNoteOpened: async () => undefined,
    listWritingDays: async () => [],
    reminderOccurrences: async () => [],
    recentlyLeftDesktop: async () => [],

    exportNote: async () => {},
    exportAll: async () => ({ written: 0, locked_left_out: 0, path: "" }),
    showInFolder: async () => {},
    backupStatus: async () => ({ enabled: true, folder: "", last_ok_at: null, last_checked_at: null, last_error: null, failing_since: null, running: false, backups: [], total_bytes: 0, restored: null }),
    setBackupEnabled: async () => ({ enabled: true, folder: "", last_ok_at: null, last_checked_at: null, last_error: null, failing_since: null, running: false, backups: [], total_bytes: 0, restored: null }),
    setBackupFolder: async () => ({ enabled: true, folder: "", last_ok_at: null, last_checked_at: null, last_error: null, failing_since: null, running: false, backups: [], total_bytes: 0, restored: null }),
    backupNow: async () => ({ enabled: true, folder: "", last_ok_at: null, last_checked_at: null, last_error: null, failing_since: null, running: false, backups: [], total_bytes: 0, restored: null }),
    inspectBackup: async () => ({ created_at: 0, notes: 0, has_pin: false, current_notes: 0 }),
    restoreBackup: async () => {},
    openBackupFolder: async () => {},
    onBackupChanged: async () => () => {},
    autostartEnabled: async () => true,
    setAutostart: async (enabled: boolean) => enabled,
    crashReport: async () => null,
    dismissCrashReport: async () => {},
    takenShortcuts: async () => [],
    syncStatus: async () => ({ last_ok_at: null, last_error: null, skipped: [], conflict_copies: [] }),
    onSyncStatus: async () => () => {},
    showConflictCopy: async () => {},
    exportNotes: async () => 0,
    importFile: async () => note(),
    hasPin: async () => false,
    setPin: async () => {},
    checkPin: async () => false,
    clearPin: async () => {},
    getSyncFolder: async () => null,
    setSyncFolder: async () => {},
    syncNow: async () => ({ written: 0, imported_new: 0, updated_local: 0, conflicts: [], skipped: [] }),
    onSyncChanged: async () => () => {},
    pickSaveFile: async () => null,
    pickOpenFile: async () => null,
    pickFolder: async () => null,
    getSetting: async () => null,
    setSetting: async () => {},
    ...overrides,
  };
}

function reminder(): Reminder {
  return {
    id: "reminder-1",
    note_id: "note-1",
    kind: "clock",
    fire_at: 0,
    dtstart: 0,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "notification",
    sound: "chime",
    snooze_minutes: 15,
    ringing_since: null,
    missed_at: null,
  };
}

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("the Show desktop notes switch (was the overlay toggle)", () => {
  it("shows the current state and flips it when clicked, its description following", async () => {
    const toggleOverlay = vi.fn(async () => false);
    __setPlatform(host({ overlayVisible: async () => true, toggleOverlay }));

    render(<OverlayToggle />);
    const toggle = await screen.findByRole("switch", { name: "Show desktop notes" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByText(/kept on the desktop/)).toBeTruthy();

    fireEvent.click(toggle);

    await waitFor(() => expect(toggleOverlay).toHaveBeenCalledOnce());
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    expect(screen.getByText(/^Hidden. Notes kept on the desktop stay hidden/)).toBeTruthy();
  });

  it("follows the overlay when the tray or a hotkey changes it", async () => {
    // The same thing can be toggled from three places. A switch that stays
    // on after Ctrl+Shift+Alt+H is worse than no switch at all.
    let notify: ((visible: boolean) => void) | undefined;
    __setPlatform(
      host({
        overlayVisible: async () => true,
        onOverlayVisibility: async (handler) => {
          notify = handler;
          return () => {};
        },
      }),
    );

    render(<OverlayToggle />);
    const toggle = await screen.findByRole("switch", { name: "Show desktop notes" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));

    notify?.(false);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  });

  it("is not rendered at all on a host with no ambient layer", async () => {
    // The web build is the Main Software only. Offering a control
    // that throws when clicked would be worse than not offering it.
    __setPlatform(host({ hasDesktopSurfaces: false }));

    const { container } = render(<OverlayToggle />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("unsubscribes when it goes away", async () => {
    const unsubscribe = vi.fn();
    __setPlatform(host({ onOverlayVisibility: async () => unsubscribe }));

    const { unmount } = render(<OverlayToggle />);
    await screen.findByRole("switch");
    unmount();

    await waitFor(() => expect(unsubscribe).toHaveBeenCalled());
  });
});
