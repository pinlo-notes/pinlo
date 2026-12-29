import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import PinGate from "./PinGate";
import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import { usePinSession } from "../store/pin";

function notUsed(name: string) {
  return async () => {
    throw new Error(`${name} not used by this test`);
  };
}

function pinPlatform(checkPin: PinloPlatform["checkPin"]): PinloPlatform {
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
    hasPin: async () => true,
    setPin: notUsed("setPin"),
    checkPin,
    clearPin: notUsed("clearPin"),
  };
}

beforeEach(() => {
  usePinSession.setState({ hasPin: true, unlockedNote: null });
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("PinGate", () => {
  it("renders children directly when the note is not locked", () => {
    render(
      <PinGate noteId="n1" locked={false}>
        <p>secret body</p>
      </PinGate>,
    );
    expect(screen.getByText("secret body")).toBeTruthy();
  });

  it("renders children directly when the PIN was entered on this note", () => {
    usePinSession.setState({ unlockedNote: "n1" });
    render(
      <PinGate noteId="n1" locked={true}>
        <p>secret body</p>
      </PinGate>,
    );
    expect(screen.getByText("secret body")).toBeTruthy();
  });

  it("hides children behind a PIN prompt when locked", () => {
    __setPlatform(pinPlatform(async () => false));
    render(
      <PinGate noteId="n1" locked={true}>
        <p>secret body</p>
      </PinGate>,
    );
    expect(screen.queryByText("secret body")).not.toBeTruthy();
    expect(screen.getByLabelText("Enter PIN to unlock")).toBeTruthy();
  });

  it("a correct PIN reveals the content", async () => {
    __setPlatform(pinPlatform(async (pin) => pin === "1234"));
    render(
      <PinGate noteId="n1" locked={true}>
        <p>secret body</p>
      </PinGate>,
    );

    fireEvent.change(screen.getByLabelText("Enter PIN to unlock"), {
      target: { value: "1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => expect(screen.getByText("secret body")).toBeTruthy());
  });

  it("a wrong PIN shows an error and keeps the content hidden", async () => {
    __setPlatform(pinPlatform(async (pin) => pin === "1234"));
    render(
      <PinGate noteId="n1" locked={true}>
        <p>secret body</p>
      </PinGate>,
    );

    fireEvent.change(screen.getByLabelText("Enter PIN to unlock"), {
      target: { value: "0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => expect(screen.getByText("Wrong PIN.")).toBeTruthy());
    expect(screen.queryByText("secret body")).not.toBeTruthy();
  });
});
