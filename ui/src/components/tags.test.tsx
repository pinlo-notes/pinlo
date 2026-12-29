import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import ForegroundStatus from "./ForegroundStatus";
import TagsCard from "./settings/TagsCard";
import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import { useForeground } from "../store/foreground";
import { useNotes } from "../store/notes";
import { useTags } from "../store/tags";
import type { ForegroundStatus as ForegroundStatusValue, Tag } from "../types";

/**
 * M3's tag UI and app-binding UI, driven the way `App.test.tsx` drives the
 * note lifecycle: through rendered components against an in-memory host, not
 * by calling store actions directly.
 */
function memoryTagPlatform(
  overrides: Partial<PinloPlatform> = {},
  foreground: ForegroundStatusValue = { supported: true, identifier: "code.exe", window_title: "VS Code" },
  seed: Tag[] = [],
): PinloPlatform {
  let tags: Tag[] = [...seed];

  return {
    name: "tauri",
    coreVersion: async () => "test",
    listNotes: async () => [],
    countNotes: async () => 0,
    getNote: async () => null,
    createNote: async () => {
      throw new Error("not used by these tests");
    },
    updateNote: async () => {
      throw new Error("not used by these tests");
    },
    trashNote: async () => {
      throw new Error("not used by these tests");
    },
    restoreNote: async () => {
      throw new Error("not used by these tests");
    },
    archiveNote: async () => {
      throw new Error("not used by these tests");
    },
    unarchiveNote: async () => {
      throw new Error("not used by these tests");
    },
    deleteNote: async () => undefined,
    bulkApply: async () => 0,
    purgeExpiredTrash: async () => 0,
    emptyTrash: async () => 0,
    onTrashPurged: async () => () => {},
    search: async () => [],

    listTags: async () => tags,
    upsertTag: async (tag) => {
      tags = tags.some((t) => t.id === tag.id)
        ? tags.map((t) => (t.id === tag.id ? tag : t))
        : [...tags, tag];
      return tag;
    },
    deleteTag: async (id) => {
      tags = tags.filter((t) => t.id !== id);
    },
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
    foregroundStatus: async () => foreground,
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

    createReminder: async () => {
      throw new Error("not used by these tests");
    },
    listRemindersForNote: async () => [],
    listUpcomingReminders: async () => [],
    updateReminder: async () => {
      throw new Error("not used by these tests");
    },
    snoozeReminder: async () => {
      throw new Error("not used by these tests");
    },
    completeReminder: async () => {
      throw new Error("not used by these tests");
    },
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
    importFile: async () => {
      throw new Error("not used in this test");
    },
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

beforeEach(() => {
  useTags.setState({ tags: [], loading: false, error: null });
  useNotes.setState({ notes: [], noteTags: [] });
  useForeground.setState({ seen: [] });
});

const TagsSection = () => <TagsCard id="settings-tags" narrow={false} />;

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("Settings → Tags & apps", () => {
  it("shows nothing to manage until a tag exists", async () => {
    __setPlatform(memoryTagPlatform());
    render(<TagsSection />);

    expect(await screen.findByText("No tags yet.")).toBeTruthy();
  });

  it("makes a tag in the tag editor and renames it there", async () => {
    __setPlatform(memoryTagPlatform());
    render(<TagsSection />);

    fireEvent.click(await screen.findByRole("button", { name: "New tag" }));
    const dialog = await screen.findByRole("dialog", { name: "New tag" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Work" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /save tag/i }));
    expect(await screen.findByText("#Work")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "More for #Work: rename or delete" }));
    const edit = await screen.findByRole("dialog", { name: "Editing tag #Work" });
    fireEvent.change(within(edit).getByLabelText("Name"), { target: { value: "Chores" } });
    fireEvent.click(within(edit).getByRole("button", { name: /save tag/i }));
    expect(await screen.findByText("#Chores")).toBeTruthy();
  });

  it("says what each tag floats with in its dropdown: one app, or Any app for a normal tag", async () => {
    __setPlatform(
      memoryTagPlatform({}, undefined, [
        { id: "a", name: "Coding", color: "#C9A27A", kind: "app", attached_platform: "windows", attached_target: "code.exe", attached_label: "Code" },
        { id: "b", name: "Errands", color: "#9AA88A", kind: "manual" },
      ]),
    );
    render(<TagsSection />);

    const coding = (await screen.findByLabelText("Float #Coding notes while")) as HTMLSelectElement;
    expect(coding.selectedOptions[0]!.textContent).toBe("Code");
    const errands = screen.getByLabelText("Float #Errands notes while") as HTMLSelectElement;
    expect(errands.selectedOptions[0]!.textContent).toBe("Any app (not bound)");
  });

  it("deletes a tag from the editor, after the confirm", async () => {
    __setPlatform(memoryTagPlatform({}, undefined, [{ id: "a", name: "Old", color: "#9AA88A", kind: "manual" }]));
    render(<TagsSection />);

    fireEvent.click(await screen.findByRole("button", { name: "More for #Old: rename or delete" }));
    fireEvent.click(await screen.findByRole("button", { name: /delete tag/i }));
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete tag" }));

    expect(await screen.findByText("No tags yet.")).toBeTruthy();
  });

  it("hides what a tag floats with on a host with no ambient layer", async () => {
    __setPlatform(
      memoryTagPlatform({ hasDesktopSurfaces: false }, undefined, [{ id: "a", name: "Old", color: "#9AA88A", kind: "manual" }]),
    );
    render(<TagsSection />);

    await screen.findByText("#Old");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/float while this is in front/i)).toBeNull();
  });
});

describe("Settings → Tags & apps: the dropdown", () => {
  const normal: Tag = { id: "w", name: "work", color: "#9AA88A", kind: "manual" };
  const bound: Tag = {
    id: "c",
    name: "coding",
    color: "#C9A27A",
    kind: "app",
    attached_platform: "windows",
    attached_target: "code.exe",
    attached_label: "Code",
  };

  it("turns a normal tag into an attachment tag for an app seen in front", async () => {
    const writes: Tag[] = [];
    __setPlatform(
      memoryTagPlatform(
        {
          upsertTag: async (tag) => {
            writes.push(tag);
            return tag;
          },
        },
        undefined,
        [normal],
      ),
    );
    useForeground.setState({
      seen: [
        { target: "notepad.exe", label: "Notepad" },
        { target: "pinlo-desktop.exe", label: "Pinlo" },
      ],
    });
    render(<TagsSection />);

    const select = (await screen.findByLabelText("Float #work notes while")) as HTMLSelectElement;
    // Pinlo itself is never offered.
    expect([...select.options].some((o) => o.value === "pinlo-desktop.exe")).toBe(false);
    fireEvent.change(select, { target: { value: "notepad.exe" } });

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      id: "w",
      kind: "app",
      attached_platform: "windows",
      attached_target: "notepad.exe",
      attached_label: "Notepad",
    });
  });

  it("turns an attachment tag back into a normal tag with Any app (not bound)", async () => {
    __setPlatform(memoryTagPlatform({}, undefined, [bound]));
    render(<TagsSection />);

    const select = (await screen.findByLabelText("Float #coding notes while")) as HTMLSelectElement;
    expect(select.selectedOptions[0]!.textContent).toBe("Code");
    expect(screen.getByText("#coding").querySelector("svg")).toBeTruthy();
    fireEvent.change(select, { target: { value: "__any__" } });

    await waitFor(() => expect(useTags.getState().tags[0]).toMatchObject({ kind: "manual", attached_target: null }));
    // The chip loses its app icon with the attachment.
    await waitFor(() => expect(screen.getByText("#coding").querySelector("svg")).toBeNull());
    expect(select.selectedOptions[0]!.textContent).toBe("Any app (not bound)");
  });

  it("opens the tag editor at its app picker from Choose an app…, writing nothing", async () => {
    __setPlatform(memoryTagPlatform({ upsertTag: async () => { throw new Error("not written"); } }, undefined, [normal]));
    render(<TagsSection />);

    fireEvent.change(await screen.findByLabelText("Float #work notes while"), { target: { value: "__pick__" } });
    const dialog = await screen.findByRole("dialog", { name: "Editing tag #work" });
    expect(within(dialog).getByRole("radio", { name: "Attachment" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText("Float #work notes while") as HTMLSelectElement).value).toBe("__any__");
  });

  // Hidden until they exist.
  it("offers no websites or AI sessions yet", async () => {
    __setPlatform(memoryTagPlatform({}, undefined, [normal]));
    render(<TagsSection />);

    const select = (await screen.findByLabelText("Float #work notes while")) as HTMLSelectElement;
    const later = [...select.options].filter((o) => o.disabled).map((o) => o.textContent);
    expect(later).toEqual([]);
    expect([...select.options].at(-1)!.textContent).toBe("Choose an app…");
  });

  it("counts each tag's active notes", async () => {
    __setPlatform(memoryTagPlatform({}, undefined, [normal, bound]));
    const note = (id: string, trashed = false) => ({ id, trashed_at: trashed ? 1 : null, archived_at: null }) as never;
    useNotes.setState({
      notes: [note("a"), note("b"), note("gone", true)],
      noteTags: [
        { note_id: "a", tag_id: "w" },
        { note_id: "b", tag_id: "w" },
        { note_id: "gone", tag_id: "w" },
        { note_id: "a", tag_id: "c" },
      ],
    });
    render(<TagsSection />);

    expect(await screen.findByText("2 notes")).toBeTruthy();
    expect(screen.getByText("1 note")).toBeTruthy();
  });

  it("drops the header row and widens the dropdown in a narrow window", async () => {
    __setPlatform(memoryTagPlatform({}, undefined, [normal]));
    render(<TagsCard id="settings-tags" narrow />);

    const select = await screen.findByLabelText("Float #work notes while");
    expect(screen.queryByText("Float while this is in front")).toBeNull();
    expect((select.closest("label") as HTMLElement).style.width).toBe("100%");
  });

  it("puts + New tag in the section header", async () => {
    __setPlatform(memoryTagPlatform());
    render(<TagsSection />);

    const button = await screen.findByRole("button", { name: "New tag" });
    expect(button.closest("section")?.querySelector("h2")?.parentElement?.parentElement).toBe(button.parentElement);
  });
});

describe("the detected-app indicator", () => {
  it("names the app the shell currently detects", async () => {
    __setPlatform(memoryTagPlatform());
    render(<ForegroundStatus />);

    // The app's name, not its file.
    expect(await screen.findByText("Code")).toBeTruthy();
  });

  it("says plainly when detection is unsupported, rather than showing a blank", async () => {
    __setPlatform(
      memoryTagPlatform({}, { supported: false, identifier: "", window_title: "" }),
    );
    render(<ForegroundStatus />);

    expect(await screen.findByText(/unavailable on this platform/i)).toBeTruthy();
  });

  it("distinguishes nothing focused from detection being unavailable", async () => {
    __setPlatform(memoryTagPlatform({}, { supported: true, identifier: "", window_title: "" }));
    render(<ForegroundStatus />);

    expect(await screen.findByText("No app detected")).toBeTruthy();
  });

  it("is absent on a host with no ambient layer", async () => {
    __setPlatform(memoryTagPlatform({ hasDesktopSurfaces: false }));
    const { container } = render(<ForegroundStatus />);

    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("updates live when the shell reports a different foreground app", async () => {
    let notify: ((status: ForegroundStatusValue) => void) | undefined;
    __setPlatform(
      memoryTagPlatform({
        onForegroundChanged: async (handler) => {
          notify = handler;
          return () => {};
        },
      }),
    );
    render(<ForegroundStatus />);
    await screen.findByText("Code");

    notify?.({ supported: true, identifier: "chrome.exe", window_title: "Chrome" });
    expect(await screen.findByText("Chrome")).toBeTruthy();
  });
});
