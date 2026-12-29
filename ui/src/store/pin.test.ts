import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import { usePinSession } from "./pin";

function notUsed(name: string) {
  return async () => {
    throw new Error(`${name} not used by these tests`);
  };
}

/** Only the PIN methods do anything real; everything else is unreachable. */
function pinPlatform(overrides: Partial<PinloPlatform> = {}): PinloPlatform {
  return {
    name: "tauri",
    coreVersion: notUsed("coreVersion"),
    listNotes: notUsed("listNotes"),
    countNotes: notUsed("countNotes"),
    getNote: notUsed("getNote"),
    createNote: notUsed("createNote"),
    updateNote: notUsed("updateNote"),
    trashNote: notUsed("trashNote"),
    restoreNote: notUsed("restoreNote"),
    archiveNote: notUsed("archiveNote"),
    unarchiveNote: notUsed("unarchiveNote"),
    deleteNote: notUsed("deleteNote"),
    bulkApply: notUsed("bulkApply"),
    purgeExpiredTrash: notUsed("purgeExpiredTrash"),
    emptyTrash: notUsed("emptyTrash"),
    onTrashPurged: async () => () => {},
    search: notUsed("search"),
    listTags: notUsed("listTags"),
    upsertTag: notUsed("upsertTag"),
    deleteTag: notUsed("deleteTag"),
    setNoteTags: notUsed("setNoteTags"),
    tagsForNote: notUsed("tagsForNote"),
    listNoteTags: notUsed("listNoteTags"),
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
    overlayVisible: notUsed("overlayVisible"),
    setOverlayVisible: notUsed("setOverlayVisible"),
    toggleOverlay: notUsed("toggleOverlay"),
    onOverlayVisibility: async () => () => {},
    setDrawerVisible: notUsed("setDrawerVisible"),
    setFocusPlace: notUsed("setFocusPlace"),
    moveBoardCard: notUsed("moveBoardCard"),
    setBoardLayout: notUsed("setBoardLayout"),
    leaveFocus: notUsed("leaveFocus"),
    enterFocus: notUsed("enterFocus"),
    focusNotes: notUsed("focusNotes"),
    exitFocus: notUsed("exitFocus"),
    focusReady: notUsed("focusReady"),
    onFocusExited: notUsed("onFocusExited"),
    onDesktopFormClosed: notUsed("onDesktopFormClosed"),
    onNotesChanged: notUsed("onNotesChanged"),
    closeNewNote: notUsed("closeNewNote"),
    fitNewNote: notUsed("fitNewNote"),
    onNewNoteRequested: notUsed("onNewNoteRequested"),
    onOpenNote: async () => () => {},
    onOpenNoteEmoji: async () => () => {},
    createReminder: notUsed("createReminder"),
    listRemindersForNote: notUsed("listRemindersForNote"),
    listUpcomingReminders: notUsed("listUpcomingReminders"),
    updateReminder: notUsed("updateReminder"),
    snoozeReminder: notUsed("snoozeReminder"),
    completeReminder: notUsed("completeReminder"),
    deleteReminder: notUsed("deleteReminder"),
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
    exportNote: notUsed("exportNote"),
    exportAll: notUsed("exportAll"),
    showInFolder: notUsed("showInFolder"),
    backupStatus: notUsed("backupStatus"),
    setBackupEnabled: notUsed("setBackupEnabled"),
    setBackupFolder: notUsed("setBackupFolder"),
    backupNow: notUsed("backupNow"),
    inspectBackup: notUsed("inspectBackup"),
    restoreBackup: notUsed("restoreBackup"),
    openBackupFolder: notUsed("openBackupFolder"),
    onBackupChanged: notUsed("onBackupChanged"),
    autostartEnabled: notUsed("autostartEnabled"),
    setAutostart: notUsed("setAutostart"),
    crashReport: notUsed("crashReport"),
    dismissCrashReport: notUsed("dismissCrashReport"),
    takenShortcuts: notUsed("takenShortcuts"),
    syncStatus: notUsed("syncStatus"),
    onSyncStatus: notUsed("onSyncStatus"),
    showConflictCopy: notUsed("showConflictCopy"),
    exportNotes: notUsed("exportNotes"),
    importFile: notUsed("importFile"),
    onSyncChanged: async () => () => {},
    getSyncFolder: notUsed("getSyncFolder"),
    setSyncFolder: notUsed("setSyncFolder"),
    syncNow: notUsed("syncNow"),
    pickSaveFile: notUsed("pickSaveFile"),
    pickOpenFile: notUsed("pickOpenFile"),
    pickFolder: notUsed("pickFolder"),
    getSetting: notUsed("getSetting"),
    setSetting: notUsed("setSetting"),

    hasPin: async () => false,
    setPin: async () => {},
    checkPin: async () => false,
    clearPin: async () => {},

    ...overrides,
  };
}

beforeEach(() => {
  usePinSession.setState({ hasPin: false, unlockedNote: null });
});

afterEach(() => {
  __setPlatform(null);
});

describe("usePinSession", () => {
  it("starts locked with no PIN known", () => {
    const state = usePinSession.getState();
    expect(state.hasPin).toBe(false);
    expect(state.unlockedNote).toBeNull();
  });

  it("refreshHasPin reflects what the platform reports", async () => {
    __setPlatform(pinPlatform({ hasPin: async () => true }));
    await usePinSession.getState().refreshHasPin();
    expect(usePinSession.getState().hasPin).toBe(true);
  });

  it("refreshHasPin fails closed when the platform cannot answer", async () => {
    // The web preview throws for hasPin() until M6 — this must not crash the
    // app or leave the previous session's answer stuck.
    usePinSession.setState({ hasPin: true });
    __setPlatform(pinPlatform({ hasPin: notUsed("hasPin") }));
    await usePinSession.getState().refreshHasPin();
    expect(usePinSession.getState().hasPin).toBe(false);
  });

  it("a correct PIN unlocks the note it was entered on", async () => {
    __setPlatform(pinPlatform({ checkPin: async (pin) => pin === "1234" }));
    const ok = await usePinSession.getState().unlock("1234", "n1");
    expect(ok).toBe(true);
    expect(usePinSession.getState().unlockedNote).toBe("n1");
  });

  it("a wrong PIN unlocks nothing", async () => {
    __setPlatform(pinPlatform({ checkPin: async (pin) => pin === "1234" }));
    const ok = await usePinSession.getState().unlock("0000", "n1");
    expect(ok).toBe(false);
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });

  it("lock() locks the open note again", async () => {
    __setPlatform(pinPlatform({ checkPin: async () => true }));
    await usePinSession.getState().unlock("1234", "n1");
    expect(usePinSession.getState().unlockedNote).toBe("n1");

    usePinSession.getState().lock();
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });

  it("setPin marks a PIN as configured and opens no note", async () => {
    let stored: string | null = null;
    __setPlatform(
      pinPlatform({
        setPin: async (pin) => {
          stored = pin;
        },
      }),
    );
    await usePinSession.getState().setPin("4321");
    expect(stored).toBe("4321");
    expect(usePinSession.getState().hasPin).toBe(true);
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });

  it("clearPin removes the PIN and re-locks on success", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: "n1" });
    __setPlatform(pinPlatform({ clearPin: async (pin) => {
      if (pin !== "4321") throw new Error("incorrect PIN");
    } }));

    const ok = await usePinSession.getState().clearPin("4321");
    expect(ok).toBe(true);
    expect(usePinSession.getState().hasPin).toBe(false);
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });

  it("clearPin with the wrong PIN changes nothing", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: "n1" });
    __setPlatform(pinPlatform({ clearPin: async (pin) => {
      if (pin !== "4321") throw new Error("incorrect PIN");
    } }));

    const ok = await usePinSession.getState().clearPin("0000");
    expect(ok).toBe(false);
    expect(usePinSession.getState().hasPin).toBe(true);
    expect(usePinSession.getState().unlockedNote).toBe("n1");
  });
});
