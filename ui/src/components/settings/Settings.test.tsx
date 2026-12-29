import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Settings from "./Settings";
import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import { useHome } from "../../store/home";
import { useNotes } from "../../store/notes";
import { usePinSession } from "../../store/pin";
import { useReminders } from "../../store/reminders";
import { useSettingsSave } from "../../store/settingsSave";
import { useTheme } from "../../store/theme";
import type { BackupEntry, BackupStatus, Note, Reminder } from "../../types";

function notUsed(name: string) {
  return async () => {
    throw new Error(`${name} not used by this test`);
  };
}

function settingsPlatform(overrides: Partial<PinloPlatform> = {}): PinloPlatform {
  return {
    name: "tauri",
    coreVersion: notUsed("coreVersion"),
    // The Tags & apps and Reminders cards load what they show on every mount.
    listNotes: async () => [],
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
    listTags: async () => [],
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
    overlayVisible: async () => true,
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
    listUpcomingReminders: async () => [],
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
    onSyncChanged: async () => () => {},

    exportNote: notUsed("exportNote"),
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
    importFile: notUsed("importFile"),
    getSyncFolder: async () => null,
    setSyncFolder: async () => {},
    syncNow: async () => ({ written: 0, imported_new: 0, updated_local: 0, conflicts: [], skipped: [] }),
    pickSaveFile: async () => null,
    pickOpenFile: async () => null,
    pickFolder: async () => null,
    getSetting: async () => null,
    setSetting: async () => {},
    hasPin: async () => false,
    setPin: async () => {},
    checkPin: async () => false,
    clearPin: async () => {},

    ...overrides,
  };
}

beforeEach(() => {
  usePinSession.setState({ hasPin: false, unlockedNote: null });
  useNotes.setState({ notes: [], noteTags: [] });
  useReminders.setState({ upcoming: [] });
  useSettingsSave.setState({ pending: 0, error: null });
  // Set directly: the actions also mirror into the settings table,
  // and those writes would land in a test's own setSetting.
  useTheme.setState({ preference: "dark", resolved: "dark", typeface: "comfortaa" });
});

const realSetView = useNotes.getState().setView;

afterEach(() => {
  cleanup();
  __setPlatform(null);
  useNotes.setState({ setView: realSetView });
  useHome.setState({ expanded: false });
});

const HOUR = 60 * 60 * 1000;

function reminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: "r",
    note_id: "n",
    kind: "clock",
    fire_at: Date.now() + HOUR,
    dtstart: Date.now() + HOUR,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "alarm",
    sound: "chime",
    snooze_minutes: 10,
    ringing_since: null,
    missed_at: null,
    ...over,
  };
}

describe("Settings: the page", () => {
  it("has a card per section and an index of them, the first lit", async () => {
    __setPlatform(settingsPlatform());
    render(<Settings />);

    for (const name of ["Appearance", "Tags & apps", "Reminders", "Folder sync", "Export & import", "Backup", "PIN lock", "Floating notes", "About"]) {
      expect(await screen.findByRole("heading", { name })).toBeTruthy();
    }
    const index = screen.getByRole("navigation", { name: "On this page" });
    const rows = index.querySelectorAll("a");
    expect([...rows].map((row) => row.textContent)).toEqual([
      "Appearance",
      "Tags & apps",
      "Reminders",
      "Folder sync",
      "Export & import",
      "Backup",
      "PIN lock",
      "Floating notes",
      "About",
    ]);
    expect(rows[0]!.getAttribute("aria-current")).toBe("location");
    expect(index.querySelector('[role="status"]')?.textContent).toContain("All changes saved");
  });

  it("lights the section a click in the index jumps to", async () => {
    __setPlatform(settingsPlatform());
    render(<Settings />);

    fireEvent.click(await screen.findByRole("link", { name: "PIN lock" }));
    expect(screen.getByRole("link", { name: "PIN lock" }).getAttribute("aria-current")).toBe("location");
    expect(screen.getByRole("link", { name: "Appearance" }).getAttribute("aria-current")).toBeNull();
    expect(document.activeElement?.textContent).toBe("PIN lock");
  });

  it("drops the index in a narrow window", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 480 });
    try {
      __setPlatform(settingsPlatform());
      render(<Settings />);
      await screen.findByRole("heading", { name: "About" });
      expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("says the desktop-only cards are unavailable in the web preview, inside each card", async () => {
    __setPlatform(settingsPlatform({ hasDesktopSurfaces: false }));
    render(<Settings />);

    const notices = await screen.findAllByText(/not available in the web preview/i);
    // Folder sync, Export & import, Backup, Floating notes.
    expect(notices).toHaveLength(4);
    for (const notice of notices) expect(notice.closest("[data-settings-card]")).toBeTruthy();
  });
});

describe("Settings: the status box", () => {
  it("says Saving… while a write is in flight, then All changes saved", async () => {
    const pending: (() => void)[] = [];
    const setSetting = vi.fn(() => new Promise<void>((resolve) => pending.push(resolve)));
    __setPlatform(settingsPlatform({ setSetting }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("radio", { name: "Notification only" }));
    expect(await screen.findByText("Saving…")).toBeTruthy();
    // The three reminders.* keys are written one after another.
    for (let i = 0; i < 3; i++) {
      await waitFor(() => expect(pending.length).toBeGreaterThan(i));
      pending[i]!();
    }
    await waitFor(() => expect(screen.getByText("All changes saved")).toBeTruthy());
  });

  it("shows the error when a write fails", async () => {
    __setPlatform(
      settingsPlatform({
        setSetting: async () => {
          throw new Error("disk full");
        },
      }),
    );
    render(<Settings />);

    fireEvent.click(await screen.findByRole("radio", { name: "Notification only" }));
    expect(await screen.findByText("Couldn't save the last change")).toBeTruthy();
    expect(screen.getByText("disk full")).toBeTruthy();
  });
});

describe("Settings: Appearance", () => {
  it("chooses a theme tile and rings only that one", async () => {
    __setPlatform(settingsPlatform());
    render(<Settings />);

    const group = await screen.findByRole("radiogroup", { name: "Theme" });
    expect(group.querySelector('[aria-checked="true"]')?.textContent).toBe("Dark");
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(useTheme.getState().preference).toBe("light");
    expect(group.querySelectorAll('[aria-checked="true"]')).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "Light" }).getAttribute("aria-checked")).toBe("true");
  });

  it("chooses a typeface tile, each set in its own pair", async () => {
    __setPlatform(settingsPlatform());
    render(<Settings />);

    const outfit = await screen.findByRole("radio", { name: /Outfit \+ IBM Plex Sans/ });
    expect(outfit.textContent).toContain("Crisp and compact");
    expect((outfit.querySelector("span[aria-hidden]") as HTMLElement).style.fontFamily).toContain("Outfit");
    fireEvent.click(outfit);
    expect(useTheme.getState().typeface).toBe("outfit");
    expect(outfit.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: /Comfortaa \+ Karla/ }).getAttribute("aria-checked")).toBe("false");
  });
});

const ALARM_LINE = "At the reminder time the sound rings and a notification appears. Both stay until you snooze or dismiss.";
const NOTIFICATION_LINE = "At the reminder time a notification appears, with no sound. It stays until you answer it.";

describe("Settings: Reminders", () => {
  it("lists the sounds with Alarm, and the quiet line instead with Notification only, saving each", async () => {
    const saved: Record<string, string> = {};
    __setPlatform(
      settingsPlatform({
        setSetting: async (key, value) => {
          saved[key] = value;
        },
      }),
    );
    render(<Settings />);

    expect(await screen.findByRole("radio", { name: "Bell" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Preview Chime" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Bell" }));
    await waitFor(() => expect(saved["reminders.sound"]).toBe("bell"));

    // An alarm rings and shows the notification too.
    expect(screen.getByText(ALARM_LINE)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Notification only" }));
    await waitFor(() => expect(saved["reminders.alert"]).toBe("notification"));
    // A notification makes no sound, so there is no sound to pick.
    expect(screen.queryByRole("radio", { name: "Bell" })).toBeNull();
    expect(screen.getByText(NOTIFICATION_LINE)).toBeTruthy();
    expect(screen.queryByText(ALARM_LINE)).toBeNull();
    expect(saved["reminders.sound"]).toBe("bell");

    fireEvent.click(screen.getByRole("radio", { name: "Alarm with sound" }));
    expect(await screen.findByRole("radio", { name: "Bell" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Bell" }).getAttribute("aria-checked")).toBe("true");
  });

  it("offers Choose a file… where the host can pick one", async () => {
    __setPlatform(settingsPlatform({ canChooseSoundFile: true }));
    render(<Settings />);

    expect(await screen.findByRole("radio", { name: "Choose a file…" })).toBeTruthy();
    expect(screen.getByText("MP3, WAV")).toBeTruthy();
  });

  it("saves the snooze length from the app's own choices", async () => {
    const saved: Record<string, string> = {};
    __setPlatform(
      settingsPlatform({
        setSetting: async (key, value) => {
          saved[key] = value;
        },
      }),
    );
    render(<Settings />);

    const select = (await screen.findByLabelText("Snooze length")) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["5", "10", "15", "20", "30", "60"]);
    fireEvent.change(select, { target: { value: "30" } });
    await waitFor(() => expect(saved["reminders.snooze_minutes"]).toBe("30"));
  });

  it("says No reminders set with no link, and no reminder list", async () => {
    __setPlatform(settingsPlatform());
    render(<Settings />);

    expect(await screen.findByText("No reminders set.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "See them on Home" })).toBeNull();
    expect(screen.queryByRole("button", { name: /snooze/i })).toBeNull();
  });

  it("counts the reminders set and opens Home's Expanded page from See them on Home", async () => {
    const reminders = [reminder({ id: "a" }), reminder({ id: "b", fire_at: Date.now() + 2 * HOUR })];
    const setView = vi.fn(async () => {});
    useNotes.setState({ setView, notes: [{ id: "n", trashed_at: null } as unknown as Note] });
    __setPlatform(settingsPlatform({ listUpcomingReminders: async () => reminders }));
    render(<Settings />);

    expect(await screen.findByText(/^2 reminders set, the next/)).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "See them on Home" }));
    expect(setView).toHaveBeenCalledWith("home");
    await waitFor(() => expect(useHome.getState().expanded).toBe(true));
  });
});

describe("Settings: Folder sync", () => {
  it("shows the configured sync folder and can turn it off", async () => {
    let folder: string | null = "/home/me/Dropbox/Pinlo";
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => folder,
        setSyncFolder: async (path) => {
          folder = path;
        },
      }),
    );
    render(<Settings />);

    await screen.findByText(/Dropbox\/Pinlo/);
    expect(screen.getByText("Syncing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(folder).toBeNull());
    expect(await screen.findByRole("button", { name: "Choose folder…" })).toBeTruthy();
    expect(screen.getByText("Not syncing")).toBeTruthy();
  });

  it("choosing a folder persists it and offers Sync now", async () => {
    let folder: string | null = null;
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => folder,
        pickFolder: async () => "/home/me/Drive/Pinlo",
        setSyncFolder: async (path) => {
          folder = path;
        },
      }),
    );
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose folder…" }));

    await waitFor(() => expect(screen.getByText(/Drive\/Pinlo/)).toBeTruthy());
    expect(folder).toBe("/home/me/Drive/Pinlo");
    expect(screen.getByRole("button", { name: "Sync now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change folder…" })).toBeTruthy();
  });

  it("Sync now reports what the pass did", async () => {
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => "/synced",
        syncNow: async () => ({
          written: 2,
          imported_new: 1,
          updated_local: 0,
          conflicts: ["note.conflict-device-1.md"],
          skipped: [],
        }),
      }),
    );
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Sync now" }));

    await waitFor(() => expect(screen.getByText(/2 written, 1 imported, 1 conflict/)).toBeTruthy());
  });

  it("Sync now names the files it could not read", async () => {
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => "/synced",
        syncNow: async () => ({
          written: 1,
          imported_new: 0,
          updated_local: 0,
          conflicts: [],
          skipped: ["bravo-1a2b3c4d.md"],
        }),
      }),
    );
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Sync now" }));

    await waitFor(() =>
      expect(screen.getByText("1 written, 1 file skipped (couldn't read bravo-1a2b3c4d.md)")).toBeTruthy(),
    );
  });
});

describe("Settings: Export & import", () => {
  it("says an export is running while it runs", async () => {
    let finish!: (report: { written: number; locked_left_out: number; path: string }) => void;
    const exportAll = vi.fn(() => new Promise<{ written: number; locked_left_out: number; path: string }>((resolve) => (finish = resolve)));
    __setPlatform(settingsPlatform({ pickFolder: async () => "/exports", exportAll }));
    render(<Settings />);
    await screen.findAllByRole("radio");
    fireEvent.click(screen.getByRole("radio", { name: /^Notion/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export to Notion…" }));
    expect(await screen.findByText("Exporting… this can take a few minutes.")).toBeTruthy();
    finish({ written: 3, locked_left_out: 0, path: "/exports/Pinlo export.zip" });
    expect(await screen.findByText(/^Exported 3 notes to Notion/)).toBeTruthy();
    expect(screen.queryByText("Exporting… this can take a few minutes.")).toBeNull();
  });

  // ADR 0022 (layout A): the destinations, then Pinlo's own formats under "Other formats".
  it("exports everything to a destination, and says what to do next in that app", async () => {
    const exportAll = vi.fn(async () => ({ written: 3, locked_left_out: 0, path: "/exports/Pinlo export.zip" }));
    const showInFolder = vi.fn(async () => {});
    __setPlatform(settingsPlatform({ pickFolder: async () => "/exports", exportAll, showInFolder }));
    render(<Settings />);

    const radios = (await screen.findAllByRole("radio")).filter((r) => r.hasAttribute("data-export-destination"));
    expect(radios.map((r) => r.getAttribute("data-export-destination"))).toEqual(["obsidian", "notion", "word", "google_docs"]);
    fireEvent.click(screen.getByRole("radio", { name: /^Notion/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export to Notion…" }));

    await waitFor(() => expect(exportAll).toHaveBeenCalledWith("notion", "/exports", undefined, "per_note"));
    expect(await screen.findByText(/^Exported 3 notes to Notion\. In Notion, go to Settings → Import/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show the file" }));
    await waitFor(() => expect(showInFolder).toHaveBeenCalledWith("/exports/Pinlo export.zip"));
  });

  // The four destinations ask how to split the files; Pinlo's own formats don't.
  it("offers Obsidian, Notion, Word and Google Docs a file per note, per tag or one file, and sends the choice", async () => {
    const exportAll = vi.fn(async () => ({ written: 3, locked_left_out: 0, path: "/exports/Pinlo notes.docx" }));
    __setPlatform(settingsPlatform({ pickFolder: async () => "/exports", exportAll }));
    const { container } = render(<Settings />);

    await screen.findByRole("button", { name: "Export to Obsidian…" });
    const choicesOf = () => [...screen.getByRole("radiogroup", { name: "Files" }).querySelectorAll('[role="radio"]')].map((c) => c.textContent);
    expect(choicesOf()).toEqual(["One file per note", "One file per tag", "All notes in one file"]);
    expect(screen.getByRole("radio", { name: "One file per note" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "One file per tag" }));
    fireEvent.click(screen.getByRole("button", { name: "Export to Obsidian…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("obsidian", "/exports", undefined, "per_tag"));
    expect(await screen.findByText(/^Exported 3 notes to Obsidian\. Open the folder as a vault in Obsidian, or move the notes into yours\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "All notes in one file" }));
    fireEvent.click(screen.getByRole("button", { name: "Export to Obsidian…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("obsidian", "/exports", undefined, "one_file"));
    expect(await screen.findByText(/^Exported 3 notes to Obsidian\. Open the folder as a vault in Obsidian, or move the file into yours\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /^Notion/ }));
    expect(choicesOf()).toEqual(["One file per note", "One file per tag", "All notes in one file"]);
    expect(screen.getByRole("radio", { name: "All notes in one file" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Export to Notion…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("notion", "/exports", undefined, "one_file"));
    expect(await screen.findByText(/^Exported 3 notes to Notion\. In Notion, go to Settings → Import/)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "One file per note" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Microsoft Word/ }));
    const files = screen.getByRole("radiogroup", { name: "Files" });
    const choices = [...files.querySelectorAll('[role="radio"]')];
    expect(choices.map((c) => c.textContent)).toEqual(["One file per note", "One file per tag", "All notes in one file"]);
    expect(screen.getByRole("radio", { name: "One file per note" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Export to Microsoft Word…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("word", "/exports", undefined, "per_note"));

    fireEvent.click(screen.getByRole("radio", { name: "All notes in one file" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Google Docs/ }));
    expect(screen.getByRole("radio", { name: "All notes in one file" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Export to Google Docs…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("google_docs", "/exports", undefined, "one_file"));
    expect(await screen.findByText(/^Exported 3 notes to Google Docs\. Upload it to Google Drive, then open it with Google Docs\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "One file per tag" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Microsoft Word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export to Microsoft Word…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("word", "/exports", undefined, "per_tag"));
    expect(await screen.findByText(/^Exported 3 notes to Microsoft Word\. Open any of them in Word\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(container.querySelector("[data-export-grouping]")).toBeNull();
  });

  // PDF takes the same Files choice; Markdown and JSON stay a file per note.
  it("offers PDF a file per note, per tag or one file, and sends the choice", async () => {
    const exportAll = vi.fn(async () => ({ written: 3, locked_left_out: 0, path: "/exports/Pinlo notes.pdf" }));
    __setPlatform(settingsPlatform({ pickFolder: async () => "/exports", exportAll }));
    const { container } = render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "PDF" }));
    const files = screen.getByRole("radiogroup", { name: "Files" });
    expect([...files.querySelectorAll('[role="radio"]')].map((c) => c.textContent)).toEqual([
      "One file per note",
      "One file per tag",
      "All notes in one file",
    ]);
    fireEvent.click(screen.getByRole("radio", { name: "All notes in one file" }));
    fireEvent.click(screen.getByRole("button", { name: "Export as PDF…" }));
    await waitFor(() => expect(exportAll).toHaveBeenLastCalledWith("pdf", "/exports", undefined, "one_file"));

    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    expect(container.querySelector("[data-export-grouping]")).toBeNull();
  });

  it("exports everything in one of Pinlo's own formats", async () => {
    const exportAll = vi.fn(async () => ({ written: 3, locked_left_out: 0, path: "/exports" }));
    __setPlatform(settingsPlatform({ pickFolder: async () => "/exports", exportAll }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "JSON" }));
    fireEvent.click(screen.getByRole("button", { name: "Export as JSON…" }));
    await waitFor(() => expect(exportAll).toHaveBeenCalledWith("json", "/exports", undefined));
    expect(await screen.findByText("Exported 3 notes as JSON to /exports.")).toBeTruthy();
  });

  // With locked notes, the PIN first: with it they go in, without it they stay out.
  it("asks for the PIN when there are locked notes, and checks it before exporting", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: null });
    const notes = [{ id: "a", locked: true, trashed_at: null } as unknown as Note, { id: "b", locked: false, trashed_at: null } as unknown as Note];
    useNotes.setState({ notes });
    const exportAll = vi.fn(async () => ({ written: 2, locked_left_out: 0, path: "/exports" }));
    __setPlatform(
      settingsPlatform({
        hasPin: async () => true,
        listNotes: async () => notes,
        checkPin: async (pin: string) => pin === "2468",
        pickFolder: async () => "/exports",
        exportAll,
      }),
    );
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Export to Obsidian…" }));
    expect(await screen.findByText("1 of your notes is locked")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Include them" }));
    expect(await screen.findByText("Wrong PIN.")).toBeTruthy();
    expect(exportAll).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "2468" } });
    fireEvent.click(screen.getByRole("button", { name: "Include them" }));
    await waitFor(() => expect(exportAll).toHaveBeenCalledWith("obsidian", "/exports", "2468", "per_note"));
  });

  // Without the PIN, locked notes stay out, and the card says how many.
  it("says how many locked notes an export left out", async () => {
    const exportAll = vi.fn(async () => ({ written: 3, locked_left_out: 2, path: "/exports" }));
    __setPlatform(settingsPlatform({ pickFolder: async () => "/exports", exportAll }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Export to Obsidian…" }));

    await waitFor(() => expect(screen.getByText(/2 locked notes were left out\.$/)).toBeTruthy());
  });

  it("imports a file", async () => {
    __setPlatform(
      settingsPlatform({
        pickOpenFile: async () => "/in/note.md",
        importFile: async () => ({ title: "Shopping" }) as Note,
      }),
    );
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Import…" }));
    expect(await screen.findByText('Imported "Shopping".')).toBeTruthy();
  });

  it("says so when a picker cannot open, rather than nothing", async () => {
    const refused = async (): Promise<string | null> => {
      throw "Command plugin:dialog|open not allowed by ACL";
    };
    __setPlatform(settingsPlatform({ pickFolder: refused, pickOpenFile: refused }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose folder…" }));
    fireEvent.click(screen.getByRole("button", { name: "Export to Obsidian…" }));
    fireEvent.click(screen.getByRole("button", { name: "Import…" }));
    await waitFor(() => expect(screen.getAllByText(/not allowed by ACL/)).toHaveLength(3));
  });
});

describe("Settings: PIN lock", () => {
  it("says No PIN set, and Set a PIN… opens the form inside the card and saves it", async () => {
    let saved: string | null = null;
    __setPlatform(
      settingsPlatform({
        setPin: async (pin) => {
          saved = pin;
        },
      }),
    );
    render(<Settings />);

    expect(await screen.findByText("No PIN set")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set a PIN…" }));
    const form = screen.getByRole("form", { name: "Set a PIN" });
    expect(form.closest("[data-settings-card]")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "1234" } });
    fireEvent.change(screen.getByLabelText("Confirm PIN"), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Save PIN" }));

    await waitFor(() => expect(saved).toBe("1234"));
    expect(await screen.findByText("PIN set")).toBeTruthy();
    expect(screen.getByText("A locked note opens with the PIN and locks again when you close it.")).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("rejects mismatched PINs before calling the platform", async () => {
    __setPlatform(settingsPlatform({ setPin: notUsed("setPin") }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Set a PIN…" }));
    fireEvent.change(screen.getByLabelText("New PIN"), { target: { value: "1234" } });
    fireEvent.change(screen.getByLabelText("Confirm PIN"), { target: { value: "5678" } });
    fireEvent.click(screen.getByRole("button", { name: "Save PIN" }));

    expect(await screen.findByText("PINs do not match.")).toBeTruthy();
  });

  it("Cancel closes the form without writing", async () => {
    __setPlatform(settingsPlatform({ setPin: notUsed("setPin") }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Set a PIN…" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByRole("button", { name: "Set a PIN…" })).toBeTruthy();
  });

  it("offers to remove a configured PIN, and reports a wrong current PIN", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: null });
    __setPlatform(
      settingsPlatform({
        hasPin: async () => true,
        clearPin: async (pin) => {
          if (pin !== "1234") throw new Error("incorrect PIN");
        },
      }),
    );
    render(<Settings />);

    expect(await screen.findByText("PIN set")).toBeTruthy();
    expect(screen.getByText("A locked note opens with the PIN and locks again when you close it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove PIN" }));
    fireEvent.change(screen.getByLabelText("Current PIN"), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove PIN" }));

    expect(await screen.findByText("Wrong PIN.")).toBeTruthy();
  });

  // Remove PIN unlocks the locked notes, and says so before and after.
  it("says how many locked notes removing the PIN unlocks", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: null });
    const locked = (id: string) => ({ id, locked: true, trashed_at: null }) as unknown as Note;
    useNotes.setState({ notes: [locked("a"), locked("b"), { id: "c", locked: false, trashed_at: null } as unknown as Note] });
    __setPlatform(settingsPlatform({ hasPin: async () => true, clearPin: async () => {} }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove PIN" }));
    expect(screen.getByText("This unlocks your 2 locked notes.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Current PIN"), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove PIN" }));

    expect(await screen.findByText("PIN removed. 2 notes unlocked.")).toBeTruthy();
  });

  // The form closes on Esc, and an empty PIN is asked for rather than called wrong.
  it("closes the PIN form on Esc and asks for an empty PIN", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: null });
    __setPlatform(settingsPlatform({ hasPin: async () => true }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove PIN" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove PIN" }).at(-1)!);
    expect(await screen.findByText("Enter your PIN.")).toBeTruthy();

    fireEvent.keyDown(screen.getByLabelText("Current PIN"), { key: "Escape" });
    expect(screen.queryByLabelText("Current PIN")).toBeNull();
  });
});

describe("Settings: Floating notes and About", () => {
  it("shows the shortcuts as keycaps, the desktop switch and the core version", async () => {
    __setPlatform(settingsPlatform({ coreVersion: async () => "0.1.0" }));
    render(<Settings />);

    expect(await screen.findByText("Version 0.1.0")).toBeTruthy();
    const keys = screen.getByLabelText("Ctrl+Shift+Alt+G");
    expect([...keys.querySelectorAll("kbd")].map((k) => k.textContent)).toEqual(["Ctrl", "Shift", "Alt", "G"]);
    expect(screen.getByLabelText("Ctrl+Shift+Alt+H")).toBeTruthy();
    expect(screen.getByLabelText("Ctrl+Shift+Alt+N")).toBeTruthy();
    // The Drawer, found on the pointer's screen.
    expect(screen.getByText("Find the Drawer on this screen")).toBeTruthy();
    expect(screen.getByLabelText("Ctrl+Shift+Alt+D")).toBeTruthy();
    expect(await screen.findByRole("switch", { name: "Show desktop notes" })).toBeTruthy();
  });

  it("links to the website, support, the source, the two policies and the address, opened outside Pinlo", async () => {
    const opened: string[] = [];
    __setPlatform(settingsPlatform({ coreVersion: async () => "0.1.0", openUrl: async (url: string) => void opened.push(url) }));
    render(<Settings />);

    await screen.findByText("Version 0.1.0");
    const where = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
    expect(where("pinlonotes.com")).toBe("https://pinlonotes.com");
    expect(where("Support Pinlo")).toBe("https://pinlonotes.com/support");
    expect(where("Source code")).toBe("https://github.com/pinlo-notes/pinlo");
    expect(screen.getByText("Free and open source, under the MIT licence")).toBeTruthy();
    expect(where("Privacy policy")).toBe("https://pinlonotes.com/privacy");
    expect(where("Terms of use")).toBe("https://pinlonotes.com/terms");
    expect(where("hello@pinlonotes.com")).toBe("mailto:hello@pinlonotes.com");

    // Pinlo's own window never goes there: the click is handed to the system.
    expect(fireEvent.click(screen.getByRole("link", { name: "Privacy policy" }))).toBe(false);
    expect(fireEvent.click(screen.getByRole("link", { name: "hello@pinlonotes.com" }))).toBe(false);
    await waitFor(() => expect(opened).toEqual(["https://pinlonotes.com/privacy", "mailto:hello@pinlonotes.com"]));
  });
});

describe("Settings: Backup", () => {
  const HOUR = 60 * 60 * 1000;
  const entry = (name: string, kind: BackupEntry["kind"], hoursAgo: number, notes: number | null = 150): BackupEntry => ({
    path: `C:/Backups/${name}.pinlobackup`,
    name: `${name}.pinlobackup`,
    kind,
    created_at: Date.now() - hoursAgo * HOUR,
    bytes: 24 * 1024 * 1024,
    notes,
  });
  const status = (overrides: Partial<BackupStatus> = {}): BackupStatus => ({
    enabled: true,
    folder: "C:/Users/Sam/Documents/Pinlo Backups",
    last_ok_at: Date.now() - 60_000,
    last_checked_at: null,
    last_error: null,
    failing_since: null,
    running: false,
    backups: [
      entry("Pinlo-auto-c", "auto", 0),
      entry("Pinlo-before-restore-x", "before-restore", 1),
      entry("Pinlo-manual-b", "manual", 30),
      entry("Pinlo-auto-a", "auto", 80),
      entry("Pinlo-auto-old", "auto", 200),
    ],
    total_bytes: 5 * 24 * 1024 * 1024,
    restored: null,
    ...overrides,
  });

  it("shows the folder, the last backup, the three newest and the plain note", async () => {
    __setPlatform(settingsPlatform({ backupStatus: async () => status() }));
    render(<Settings />);

    expect(await screen.findByText("C:/Users/Sam/Documents/Pinlo Backups")).toBeTruthy();
    expect(screen.getByText(/^Last backup today, /)).toBeTruthy();
    expect(screen.getByText("Daily backups are on · 5 backups · 120 MB.")).toBeTruthy();
    const rows = document.querySelectorAll("[data-settings-backup]");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toMatch(/^Today, /);
    expect(rows[1]!.textContent).toContain("made by you");
    expect(screen.getByText("Backups include locked notes and aren’t encrypted. Keep them somewhere you trust.")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Back up daily" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("link", { name: "Backup" })).toBeTruthy();
  });

  it("backs up now, and turns daily backups off", async () => {
    const backupNow = vi.fn(async () => status({ last_ok_at: Date.now() }));
    const setBackupEnabled = vi.fn(async (enabled: boolean) => status({ enabled }));
    __setPlatform(settingsPlatform({ backupStatus: async () => status(), backupNow, setBackupEnabled }));
    render(<Settings />);

    fireEvent.click(await screen.findByRole("button", { name: "Back up now" }));
    await waitFor(() => expect(backupNow).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("switch", { name: "Back up daily" }));
    await waitFor(() => expect(setBackupEnabled).toHaveBeenCalledWith(false));
    expect(await screen.findByText(/^Daily backups are off/)).toBeTruthy();
  });

  it("says what is wrong when backups fail, and offers Try again", async () => {
    const error = "The folder E:/Backups can't be reached. Plug the drive in, or choose another folder.";
    __setPlatform(
      settingsPlatform({
        backupStatus: async () => status({ last_ok_at: Date.now() - 3 * 24 * HOUR, last_error: error, failing_since: Date.now() - 3 * 24 * HOUR }),
      }),
    );
    render(<Settings />);

    expect(await screen.findByText(error)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("asks before restoring, then restores", async () => {
    const restoreBackup = vi.fn(async () => {});
    __setPlatform(
      settingsPlatform({
        backupStatus: async () => status(),
        // 24 h, not 30: thirty hours ago is not yesterday before 6 in the morning.
        inspectBackup: async () => ({ created_at: Date.now() - 24 * HOUR, notes: 143, has_pin: true, current_notes: 150 }),
        restoreBackup,
      }),
    );
    render(<Settings />);

    fireEvent.click((await screen.findAllByRole("button", { name: "Restore…" }))[1]!);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Replace your 150 notes with the 143 notes from yesterday");
    expect(dialog.textContent).toContain("Locked notes will need the PIN you had on that date.");
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(restoreBackup).toHaveBeenCalledWith("C:/Backups/Pinlo-manual-b.pinlobackup"));
  });

  // Dense check (P3): a folder with no backups in it names none.
  it("says plainly when the folder has no backups", async () => {
    __setPlatform(settingsPlatform({ backupStatus: async () => status({ backups: [], total_bytes: 0 }) }));
    render(<Settings />);
    expect(await screen.findByText("No backup in this folder yet")).toBeTruthy();
    expect(screen.queryByText(/0 backups/)).toBeNull();
  });

  it("says once what a restore at this start did", async () => {
    __setPlatform(settingsPlatform({ backupStatus: async () => status({ restored: { ok: true, message: "Restored the backup with 143 notes." } }) }));
    render(<Settings />);
    expect(await screen.findByText("Restored the backup with 143 notes.")).toBeTruthy();
  });
});

describe("Settings: start with the computer", () => {
  it("shows the switch on, and turns it off", async () => {
    const setAutostart = vi.fn(async (enabled: boolean) => enabled);
    __setPlatform(settingsPlatform({ autostartEnabled: async () => true, setAutostart }));
    render(<Settings />);

    const toggle = await screen.findByRole("switch", { name: "Start Pinlo with your computer" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(setAutostart).toHaveBeenCalledWith(false));
    expect(await screen.findByText(/Reminders won't ring and desktop notes won't show after a restart/)).toBeTruthy();
  });

  it("is hidden where the host can't start Pinlo with the computer", async () => {
    __setPlatform(settingsPlatform({ autostartEnabled: async () => Promise.reject(new Error("no")) }));
    render(<Settings />);
    await screen.findByRole("switch", { name: "Show desktop notes" });
    expect(screen.queryByRole("switch", { name: "Start Pinlo with your computer" })).toBeNull();
  });
});

describe("Settings: small fixes", () => {
  // Arrow keys move through a radio group, as a native one does.
  it("moves through the theme tiles with the arrow keys", async () => {
    useTheme.setState({ preference: "dark" });
    render(<Settings />);
    const dark = await screen.findByRole("radio", { name: "Dark" });
    dark.focus();
    fireEvent.keyDown(dark, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Light" }).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.textContent).toContain("Light");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Match system" }).getAttribute("aria-checked")).toBe("true");
  });

  // Narrow, with no status box, a failed save is still said.
  it("says a failed save at the top of a narrow page", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 480 });
    try {
      useSettingsSave.setState({ error: "disk full", pending: 0 });
      render(<Settings />);
      expect(await screen.findByText("Couldn't save the last change: disk full")).toBeTruthy();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      useSettingsSave.setState({ error: null, pending: 0 });
    }
  });

  // An archived note isn't on the desktop, so it isn't counted.
  it("counts only active notes kept on the desktop", async () => {
    const kept = (id: string, archived: number | null) =>
      ({ id, on_desktop: true, trashed_at: null, archived_at: archived }) as unknown as Note;
    const notes = [kept("a", null), kept("b", null), kept("c", 1)];
    useNotes.setState({ notes });
    __setPlatform(settingsPlatform({ listNotes: async () => notes }));
    render(<Settings />);
    expect(await screen.findByText("2 notes are kept on the desktop and showing.")).toBeTruthy();
  });

  // A failed write isn't a wrong PIN.
  it("says when the PIN couldn't be removed, apart from a wrong PIN", async () => {
    usePinSession.setState({ hasPin: true, unlockedNote: null });
    __setPlatform(settingsPlatform({ hasPin: async () => true, clearPin: async () => Promise.reject(new Error("disk full")) }));
    render(<Settings />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove PIN" }));
    fireEvent.change(screen.getByLabelText("Current PIN"), { target: { value: "1234" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Remove PIN" }).at(-1)!);
    expect(await screen.findByText("The PIN was not removed.")).toBeTruthy();
  });
});

describe("Settings: a shortcut another app holds", () => {
  it("says so on that shortcut's row", async () => {
    __setPlatform(settingsPlatform({ takenShortcuts: async () => ["CmdOrControl+Shift+Alt+N"] }));
    render(<Settings />);
    expect(await screen.findByText("Taken by another app, so it does nothing in Pinlo.")).toBeTruthy();
    expect(screen.getAllByText("Taken by another app, so it does nothing in Pinlo.")).toHaveLength(1);
  });
});

describe("Settings: folder sync's last result", () => {
  it("says what is wrong, and what waits in the folder", async () => {
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => "E:/Sync",
        syncStatus: async () => ({
          last_ok_at: null,
          last_error: "The folder E:/Sync can't be reached. Plug the drive in, or choose another folder.",
          skipped: ["a.md", "b.md", "c.md", "d.md", "e.md"],
          conflict_copies: [{ file: "plan-1a2b3c4d.conflict-dev-1.md", title: "Plan", made_at: Date.now() - 60_000 }],
        }),
      }),
    );
    render(<Settings />);
    expect(await screen.findByText("The folder E:/Sync can't be reached. Plug the drive in, or choose another folder.")).toBeTruthy();
    expect(screen.getByText("1 conflict copy to look at in the folder:")).toBeTruthy();
    expect(screen.getByText("5 files Pinlo couldn't read: a.md, b.md, c.md and 2 more.")).toBeTruthy();
  });
});

describe("Settings: conflict copies by note", () => {
  const copies = [
    { file: "welcome-to-pinlo-60b7c299.conflict-f6e920ae-1795700080481.md", title: "Welcome to Pinlo", made_at: Date.now() - 60_000 },
    { file: "plan-1a2b3c4d.conflict-dev-1.md", title: "Plan", made_at: null },
    { file: "c-1a2b3c4d.conflict-dev-2.md", title: "Groceries", made_at: null },
    { file: "d-1a2b3c4d.conflict-dev-3.md", title: "Trip", made_at: null },
  ];

  it("names each copy's note and when it was made, three at most, never the file name", async () => {
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => "E:/Sync",
        syncStatus: async () => ({ last_ok_at: null, last_error: null, skipped: [], conflict_copies: copies }),
      }),
    );
    render(<Settings />);
    expect(await screen.findByText("4 conflict copies to look at in the folder:")).toBeTruthy();
    expect(screen.getByText(/^“Welcome to Pinlo”, made today, /)).toBeTruthy();
    expect(screen.getByText("“Plan”")).toBeTruthy();
    expect(screen.getByText("“Groceries”")).toBeTruthy();
    expect(screen.queryByText(/Trip/)).toBeNull();
    expect(screen.getByText("and 1 more.")).toBeTruthy();
    expect(screen.queryByText(/conflict-f6e920ae/)).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Show in folder/ })).toHaveLength(3);
  });

  it("Show in folder asks for that copy, and says why when it can't", async () => {
    const shown: string[] = [];
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => "E:/Sync",
        syncStatus: async () => ({ last_ok_at: null, last_error: null, skipped: [], conflict_copies: copies.slice(0, 2) }),
        showConflictCopy: async (file: string) => {
          shown.push(file);
          if (file.startsWith("plan")) throw new Error("E:\\Sync\\plan.md isn't there any more.");
        },
      }),
    );
    render(<Settings />);
    fireEvent.click(await screen.findByRole("button", { name: "Show in folder: Welcome to Pinlo" }));
    await waitFor(() => expect(shown).toEqual([copies[0]!.file]));
    fireEvent.click(screen.getByRole("button", { name: "Show in folder: Plan" }));
    expect(await screen.findByText(/isn't there any more\./)).toBeTruthy();
  });

  it("says when it last synced", async () => {
    __setPlatform(
      settingsPlatform({
        getSyncFolder: async () => "E:/Sync",
        syncStatus: async () => ({ last_ok_at: Date.now() - 60_000, last_error: null, skipped: [], conflict_copies: [] }),
      }),
    );
    render(<Settings />);
    expect(await screen.findByText(/^Last synced today, /)).toBeTruthy();
  });
});

describe("Settings: Appearance's Shortcut hints switch", () => {
  it("is on by default, and turning it off is remembered on this device", async () => {
    localStorage.removeItem("pinlo.shortcutHints");
    useTheme.setState({ shortcutHints: true });
    __setPlatform(settingsPlatform());
    render(<Settings />);
    const toggle = screen.getByRole("switch", { name: "Shortcut hints" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Show keyboard shortcuts in a corner of what you're using")).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(useTheme.getState().shortcutHints).toBe(false);
    expect(localStorage.getItem("pinlo.shortcutHints")).toBe("off");
    act(() => useTheme.getState().setShortcutHints(true));
  });
});
