import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import type { Note } from "../types";
import { NOTES_SEARCH_LIMIT, useNotes } from "./notes";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "oat milk",
    checklist: [],
    color: "#fff4b8",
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

/** A platform double, so the store can be tested without a Tauri host. */
function fakePlatform(overrides: Partial<PinloPlatform> = {}): PinloPlatform {
  return {
    name: "web",
    coreVersion: vi.fn(async () => "0.1.0"),
    listNotes: vi.fn(async () => [note()]),
    countNotes: vi.fn(async () => 1),
    getNote: vi.fn(async () => note()),
    createNote: vi.fn(async () => note({ id: "new" })),
    updateNote: vi.fn(async () => note({ title: "updated" })),
    trashNote: vi.fn(async () => note()),
    restoreNote: vi.fn(async () => note()),
    archiveNote: vi.fn(async () => note()),
    unarchiveNote: vi.fn(async () => note()),
    deleteNote: vi.fn(async () => undefined),
    bulkApply: vi.fn(async () => 2),
    purgeExpiredTrash: vi.fn(async () => 0),
    emptyTrash: vi.fn(async () => 0),
    search: vi.fn(async () => []),
    onTrashPurged: vi.fn(async () => () => {}),
    listTags: vi.fn(async () => []),
    upsertTag: vi.fn(async (tag) => tag),
    deleteTag: vi.fn(async () => undefined),
    setNoteTags: vi.fn(async () => undefined),
    tagsForNote: vi.fn(async () => []),
    listNoteTags: vi.fn(async () => []),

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
    foregroundStatus: vi.fn(async () => ({ supported: false, identifier: "", window_title: "" })),
    onForegroundChanged: vi.fn(async () => () => {}),

    // The double stands in for the web build, which has no ambient layer.
    hasDesktopSurfaces: false,
    overlayVisible: vi.fn(async () => false),
    setOverlayVisible: vi.fn(async () => false),
    toggleOverlay: vi.fn(async () => false),
    onOverlayVisibility: vi.fn(async () => () => {}),
    setDrawerVisible: vi.fn(async () => undefined),
    setFocusPlace: vi.fn(async () => undefined),
    moveBoardCard: vi.fn(async () => undefined),
    setBoardLayout: vi.fn(async () => undefined),
    leaveFocus: vi.fn(async () => undefined),
    enterFocus: vi.fn(async () => undefined),
    focusNotes: vi.fn(async () => {
      throw new Error("not used in this test");
    }),
    exitFocus: vi.fn(async () => undefined),
    focusReady: vi.fn(async () => undefined),
    onFocusExited: vi.fn(async () => () => {}),
    onDesktopFormClosed: vi.fn(async () => () => {}),
    onNotesChanged: vi.fn(async () => () => {}),
    closeNewNote: vi.fn(async () => undefined),
    fitNewNote: async () => undefined,
    onNewNoteRequested: vi.fn(async () => () => {}),
    onOpenNote: async () => () => {},
    onOpenNoteEmoji: async () => () => {},

    createReminder: vi.fn(async () => {
      throw new Error("not used by these tests");
    }),
    listRemindersForNote: vi.fn(async () => []),
    listUpcomingReminders: vi.fn(async () => []),
    updateReminder: vi.fn(async () => {
      throw new Error("not used by these tests");
    }),
    snoozeReminder: vi.fn(async () => {
      throw new Error("not used by these tests");
    }),
    completeReminder: vi.fn(async () => {
      throw new Error("not used by these tests");
    }),
    deleteReminder: vi.fn(async () => undefined),
    onReminderFired: vi.fn(async () => () => {}),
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

    exportNote: vi.fn(async () => {}),
    exportAll: vi.fn(async () => ({ written: 0, locked_left_out: 0, path: "" })),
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
    exportNotes: vi.fn(async () => 0),
    importFile: vi.fn(async () => note()),
    hasPin: vi.fn(async () => false),
    setPin: vi.fn(async () => {}),
    checkPin: vi.fn(async () => false),
    clearPin: vi.fn(async () => {}),
    getSyncFolder: vi.fn(async () => null),
    setSyncFolder: vi.fn(async () => {}),
    syncNow: vi.fn(async () => ({ written: 0, imported_new: 0, updated_local: 0, conflicts: [], skipped: [] })),
    onSyncChanged: vi.fn(async () => () => {}),
    pickSaveFile: vi.fn(async () => null),
    pickOpenFile: vi.fn(async () => null),
    pickFolder: vi.fn(async () => null),
    getSetting: vi.fn(async () => null),
    setSetting: vi.fn(async () => {}),
    ...overrides,
  };
}

function reset() {
  useNotes.setState({
    view: "notes",
    library: "all",
    attached: null,
    color: null,
    tagId: null,
    sort: "updated_desc",
    group: "none",
    layout: "grid",
    // Already read: only the test about remembering reads them again.
    prefsLoaded: true,
    notes: [],
    noteTags: [],
    hits: [],
    query: "",
    selected: [],
    loading: false,
    error: null,
  });
}

describe("notes store", () => {
  beforeEach(reset);
  afterEach(() => __setPlatform(null));

  it("loads every note, in every state, with every tag link, in one go", async () => {
    // The page filters, counts and groups this one list (lib/notesView.ts);
    // no count query per sidebar row.
    const host = fakePlatform({
      listNoteTags: vi.fn(async () => [{ note_id: "n1", tag_id: "t1" }]),
    });
    __setPlatform(host);

    await useNotes.getState().load();

    expect(host.listNotes).toHaveBeenCalledWith({ state: "all", sort: "updated_desc" });
    expect(host.countNotes).not.toHaveBeenCalled();
    expect(useNotes.getState().notes).toHaveLength(1);
    expect(useNotes.getState().noteTags).toEqual([{ note_id: "n1", tag_id: "t1" }]);
    expect(useNotes.getState().loading).toBe(false);
  });

  it("remembers Sort, Group and grid/list under notes.* and reads them back at launch", async () => {
    const saved: Record<string, string> = {};
    const host = fakePlatform({
      getSetting: vi.fn(async (key: string) => saved[key] ?? null),
      setSetting: vi.fn(async (key: string, value: string) => {
        saved[key] = value;
      }),
    });
    __setPlatform(host);

    await useNotes.getState().setSort("title_asc");
    useNotes.getState().setGroup("tag");
    useNotes.getState().setLayout("list");
    await vi.waitFor(() =>
      expect(saved).toEqual({ "notes.sort": "title_asc", "notes.group": "tag", "notes.view": "list" }),
    );

    // A restart: the store starts from its defaults and reads them back.
    reset();
    useNotes.setState({ prefsLoaded: false });
    await useNotes.getState().load();
    expect(useNotes.getState()).toMatchObject({ sort: "title_asc", group: "tag", layout: "list" });
    expect(host.listNotes).toHaveBeenLastCalledWith({ state: "all", sort: "title_asc" });

    // A value it does not know keeps the default.
    saved["notes.group"] = "nonsense";
    reset();
    useNotes.setState({ prefsLoaded: false });
    await useNotes.getState().load();
    expect(useNotes.getState().group).toBe("none");
  });

  it("surfaces a failure instead of leaving the UI spinning", async () => {
    __setPlatform(
      fakePlatform({ listNotes: vi.fn(async () => Promise.reject(new Error("db locked"))) }),
    );

    await useNotes.getState().load();

    expect(useNotes.getState().error).toBe("db locked");
    expect(useNotes.getState().loading).toBe(false);
  });

  it("re-queries after creating rather than guessing where the note landed", async () => {
    // Under six of the seven sort orders a new note does not belong at the top
    // of the list, and under a non-active filter it does not belong in it at
    // all. Asking the store is the only answer that is right in every case.
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ sort: "title_asc" });

    const created = await useNotes.getState().createNote({ kind: "simple", title: "New" });

    expect(created?.id).toBe("new");
    expect(host.listNotes).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "title_asc" }),
    );
  });

  it("patches an edited note in place without re-querying", async () => {
    // Edits arrive at keystroke frequency. Refreshing here would let the list
    // re-sort under the cursor while the note is still being typed into.
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ notes: [note({ id: "n1" }), note({ id: "n2" })] });

    await useNotes.getState().updateNote({ id: "n1", title: "updated" });

    expect(host.listNotes).not.toHaveBeenCalled();
    expect(useNotes.getState().notes[0]?.title).toBe("updated");
    expect(useNotes.getState().notes[1]?.id).toBe("n2");
  });

  it("reorders by re-querying, unlike a plain edit", async () => {
    // The opposite tradeoff from `updateNote`: a drag is the one edit where
    // the list jumping to its new order immediately is the point.
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ notes: [note({ id: "n1" }), note({ id: "n2" })] });

    await useNotes.getState().reorderNote("n1", 5);

    expect(host.updateNote).toHaveBeenCalledWith({ id: "n1", sort_index: 5 });
    expect(host.listNotes).toHaveBeenCalled();
  });

  it("re-queries for a new sort: the store does the ordering", async () => {
    const host = fakePlatform();
    __setPlatform(host);

    await useNotes.getState().setSort("title_asc");

    expect(host.listNotes).toHaveBeenLastCalledWith({ state: "all", sort: "title_asc" });
  });

  it("narrows what is loaded for a filter, without a re-query, and drops the selection", () => {
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ selected: ["a"] });

    useNotes.getState().setLibrary("archived");
    useNotes.getState().setAttached("code.exe");
    useNotes.getState().setColor("#E8C86A");
    useNotes.getState().setTagId("tag-work");

    expect(host.listNotes).not.toHaveBeenCalled();
    expect(useNotes.getState()).toMatchObject({
      library: "archived",
      attached: "code.exe",
      color: "#E8C86A",
      tagId: "tag-work",
      selected: [],
    });

    useNotes.getState().clearFilter();
    expect(useNotes.getState()).toMatchObject({ library: "all", attached: null, color: null, tagId: null });
  });

  it("attaches and detaches a note through one patch field", async () => {
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ notes: [note({ id: "n1" })] });

    await useNotes.getState().attachNote("n1", { platform: "windows", target: "code.exe", label: "Code" });
    expect(host.updateNote).toHaveBeenLastCalledWith({
      id: "n1",
      attach: { platform: "windows", target: "code.exe", label: "Code" },
    });

    await useNotes.getState().attachNote("n1", null);
    expect(host.updateNote).toHaveBeenLastCalledWith({ id: "n1", attach: null });
  });

  it("empties the trash with one call and re-reads the list", async () => {
    const host = fakePlatform({ emptyTrash: vi.fn(async () => 3) });
    __setPlatform(host);

    expect(await useNotes.getState().emptyTrash()).toBe(3);
    expect(host.emptyTrash).toHaveBeenCalledTimes(1);
    expect(host.listNotes).toHaveBeenCalled();
  });

  it("sends the whole selection to one bulk call", async () => {
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ selected: ["a", "b"] });

    const changed = await useNotes.getState().bulk("archive");

    expect(host.bulkApply).toHaveBeenCalledWith(["a", "b"], "archive");
    expect(changed).toBe(2);
  });

  it("clears the selection once the action lands", async () => {
    // Those ids are in a different state now. Leaving them ticked would aim
    // the next bulk action at notes the user can no longer see.
    __setPlatform(fakePlatform());
    useNotes.setState({ selected: ["a", "b"] });

    await useNotes.getState().bulk("trash");

    expect(useNotes.getState().selected).toEqual([]);
  });

  it("does not call the host for an empty selection", async () => {
    const host = fakePlatform();
    __setPlatform(host);

    expect(await useNotes.getState().bulk("delete")).toBe(0);
    expect(host.bulkApply).not.toHaveBeenCalled();
  });

  it("bulkIds applies to the ids it is given, not the live selection", async () => {
    // The undo toast's whole reason to exist: `bulk` clears `selected` on
    // success, so by the time a 5 s undo window is still open there is
    // nothing left in `selected` to undo. `bulkIds` takes a captured list
    // instead.
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ selected: ["unrelated"] });

    const changed = await useNotes.getState().bulkIds(["a", "b"], "unarchive");

    expect(host.bulkApply).toHaveBeenCalledWith(["a", "b"], "unarchive");
    expect(changed).toBe(2);
  });

  it("toggles and clears selection", () => {
    useNotes.setState({ notes: [note({ id: "a" }), note({ id: "b" })] });

    useNotes.getState().toggleSelected("a");
    expect(useNotes.getState().selected).toEqual(["a"]);

    useNotes.getState().toggleSelected("a");
    expect(useNotes.getState().selected).toEqual([]);

    useNotes.getState().selectAll(["a", "b"]);
    expect(useNotes.getState().selected).toEqual(["a", "b"]);

    useNotes.getState().clearSelection();
    expect(useNotes.getState().selected).toEqual([]);
  });

  it("keeps the list in step when a note is trashed", async () => {
    const host = fakePlatform({ listNotes: vi.fn(async () => []) });
    __setPlatform(host);
    useNotes.setState({ notes: [note({ id: "a" })] });

    await useNotes.getState().trashNote("a");

    expect(host.trashNote).toHaveBeenCalledWith("a");
    expect(useNotes.getState().notes).toEqual([]);
  });

  it("clears hits on an empty query rather than searching for nothing", async () => {
    const host = fakePlatform();
    __setPlatform(host);
    useNotes.setState({ hits: [{ note: note(), rank: -1, snippet: "" }] });

    await useNotes.getState().setQuery("   ");

    expect(useNotes.getState().hits).toEqual([]);
    expect(host.search).not.toHaveBeenCalled();
  });

  it("searches for a non-empty query", async () => {
    const host = fakePlatform({
      search: vi.fn(async () => [{ note: note(), rank: -1.2, snippet: "oat <mark>milk</mark>" }]),
    });
    __setPlatform(host);

    await useNotes.getState().setQuery("milk");

    // Every match, not the platform's 50 (dense check 2026-10-29).
    expect(host.search).toHaveBeenCalledWith("milk", NOTES_SEARCH_LIMIT);
    expect(useNotes.getState().hits).toHaveLength(1);
  });

  it("drops a search result that arrives after the query moved on", async () => {
    // Typing "mi" then "milk" fires two searches; if the first resolves last,
    // the user sees results for text they have already replaced.
    const host = fakePlatform({
      search: vi.fn(async (query: string) => {
        if (query === "mi") {
          useNotes.setState({ query: "milk" });
          return [{ note: note(), rank: -1, snippet: "stale" }];
        }
        return [];
      }),
    });
    __setPlatform(host);

    await useNotes.getState().setQuery("mi");

    expect(useNotes.getState().hits).toEqual([]);
  });
});

/** Round 3: what the management page keeps in the store. */
describe("notes store, round 3", () => {
  beforeEach(reset);
  afterEach(() => __setPlatform(null));

  function remembering() {
    const saved: Record<string, string> = {};
    const host = fakePlatform({
      getSetting: vi.fn(async (key: string) => saved[key] ?? null),
      setSetting: vi.fn(async (key: string, value: string) => {
        saved[key] = value;
      }),
    });
    __setPlatform(host);
    return { saved, host };
  }

  async function restart() {
    reset();
    useNotes.setState({ prefsLoaded: false, layout: null, folded: [], sidebarApps: false });
    await useNotes.getState().load();
  }

  it("remembers the new views, sorts, folds and the Apps group, and reads them back", async () => {
    const { saved, host } = remembering();
    await useNotes.getState().setSort("reminder_desc");
    useNotes.getState().setLayout("compact");
    useNotes.getState().toggleFolded("pinned");
    useNotes.getState().setSidebarApps(true);
    await vi.waitFor(() =>
      expect(saved).toMatchObject({
        "notes.sort": "reminder_desc",
        "notes.view": "compact",
        "notes.folded": JSON.stringify(["pinned"]),
        "notes.sidebar.apps": "true",
      }),
    );

    await restart();
    expect(useNotes.getState()).toMatchObject({
      sort: "reminder_desc",
      layout: "compact",
      folded: ["pinned"],
      sidebarApps: true,
    });
    // A reminder sort reads in edited order; the page sorts it.
    expect(host.listNotes).toHaveBeenLastCalledWith({ state: "all", sort: "updated_desc" });
  });

  it("with nothing remembered the view is unset (List wide, Compact narrow), and Stack reads back", async () => {
    const { saved } = remembering();
    await restart();
    expect(useNotes.getState().layout).toBeNull();
    saved["notes.view"] = "stack";
    await restart();
    expect(useNotes.getState().layout).toBe("stack");
    saved["notes.folded"] = "not json";
    await restart();
    expect(useNotes.getState().folded).toEqual([]);
  });

  it("a fold toggles open and shut", () => {
    useNotes.getState().toggleFolded("rest");
    useNotes.getState().toggleFolded("pinned");
    useNotes.getState().toggleFolded("rest");
    expect(useNotes.getState().folded).toEqual(["pinned"]);
  });

  it("kind and Tidy up are filters like the others; one chip clears alone; Clear all clears every one", () => {
    useNotes.setState({ selected: ["a"] });
    useNotes.getState().setKind("checklist");
    useNotes.getState().setTidy("stale");
    useNotes.getState().setTagId("t1");
    expect(useNotes.getState()).toMatchObject({ kind: "checklist", tidy: "stale", tagId: "t1", selected: [] });

    useNotes.getState().clearFilterKey("tidy");
    expect(useNotes.getState()).toMatchObject({ kind: "checklist", tidy: null, tagId: "t1" });
    useNotes.getState().clearFilterKey("library");
    expect(useNotes.getState().library).toBe("all");

    useNotes.getState().clearFilter();
    expect(useNotes.getState()).toMatchObject({ kind: null, tidy: null, tagId: null });
  });

  it("ticks a range from the last tick, in the order shown", () => {
    const shown = ["a", "b", "c", "d", "e"];
    useNotes.getState().toggleSelected("b");
    useNotes.getState().tickRange("d", shown);
    expect(useNotes.getState().selected).toEqual(["b", "c", "d"]);
    // From the last one ticked, either way.
    useNotes.getState().toggleSelected("a");
    useNotes.getState().tickRange("e", shown);
    expect(useNotes.getState().selected.sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("a range with nothing ticked before ticks just that note", () => {
    useNotes.getState().tickRange("c", ["a", "b", "c"]);
    expect(useNotes.getState().selected).toEqual(["c"]);
  });

  it("has no Select mode any more: the selection is the mode", () => {
    expect("notesPanel" in useNotes.getState()).toBe(false);
    expect("setNotesPanel" in useNotes.getState()).toBe(false);
  });
});
