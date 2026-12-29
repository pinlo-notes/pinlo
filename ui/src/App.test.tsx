/**
 * M1's definition of done, driven through the rendered UI.
 *
 * "A note can be created, edited, coloured, pinned, archived, trashed,
 * restored and found entirely through the UI" is a claim about wiring, and the
 * store tests cannot make it — they call the actions directly, so they would
 * still pass if the Archive button were wired to `trashNote`. This drives the
 * real components and only ever touches buttons and inputs a user can see.
 *
 * The host underneath is an in-memory `PinloPlatform`. It is deliberately
 * thin: enough lifecycle to answer the queries the UI makes, and no attempt to
 * re-create `pinlo-core`, whose behaviour is covered by `core/tests/store.rs`
 * against a real SQLite database.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { __setPlatform, platform } from "./platform";
import type { PinloPlatform } from "./platform";
import { useHome } from "./store/home";
import { useNotes } from "./store/notes";
import { useOverlay } from "./store/overlay";
import type { Note, NoteFilter, NoteState } from "./types";

function memoryPlatform(): PinloPlatform {
  let notes: Note[] = [];
  let counter = 0;

  const matches = (note: Note, state: NoteState | undefined) => {
    switch (state ?? "active") {
      case "active":
        return note.trashed_at === null && note.archived_at === null;
      case "archived":
        return note.trashed_at === null && note.archived_at !== null;
      case "trashed":
        return note.trashed_at !== null;
      default:
        return true;
    }
  };

  const select = (filter: NoteFilter = {}) =>
    notes
      .filter((note) => matches(note, filter.state))
      .filter((note) => (filter.pinned_only ? note.pinned : true))
      .filter((note) => (filter.kind ? note.kind === filter.kind : true))
      .sort((a, b) =>
        filter.sort === "manual"
          ? Number(b.pinned) - Number(a.pinned) || a.sort_index - b.sort_index
          : Number(b.pinned) - Number(a.pinned) || b.updated_at - a.updated_at,
      );

  const find = (id: string) => {
    const note = notes.find((candidate) => candidate.id === id);
    if (!note) throw new Error(`no note ${id}`);
    return note;
  };

  return {
    name: "web",
    coreVersion: async () => "0.1.0-test",

    listNotes: async (filter) => select(filter),
    countNotes: async (filter) => select(filter).length,
    getNote: async (id) => notes.find((note) => note.id === id) ?? null,

    createNote: async (draft) => {
      counter += 1;
      const note: Note = {
        id: `n${counter}`,
        kind: draft.kind,
        title: draft.title ?? "",
        body_md: draft.body_md ?? "",
        checklist: draft.checklist ?? [],
        color: draft.color ?? "#FFF4B8",
        opacity: draft.opacity ?? 1,
        pinned: draft.pinned ?? false,
        on_desktop: draft.on_desktop ?? false,
        locked: false,
        created_at: counter,
        updated_at: counter,
        archived_at: null,
        trashed_at: null,
        device_id: "test",
        version_vector: { test: 1 },
        overlay_x: null,
        overlay_y: null,
        overlay_w: null,
        overlay_h: null,
        sort_index: counter,
        opened_at: null,
        attached_platform: null,
        attached_target: null,
        attached_label: null,
      };
      notes = [...notes, note];
      return note;
    },

    updateNote: async (patch) => {
      const note = find(patch.id);
      const { attach, ...rest } = patch;
      Object.assign(note, rest, { updated_at: note.updated_at + 1 });
      // Missing leaves the attachment alone, null detaches.
      if (attach !== undefined) {
        note.attached_platform = attach?.platform ?? null;
        note.attached_target = attach?.target ?? null;
        note.attached_label = attach?.label ?? null;
      }
      return { ...note };
    },

    trashNote: async (id) => {
      const note = find(id);
      note.trashed_at = 1;
      return { ...note };
    },
    restoreNote: async (id) => {
      const note = find(id);
      note.trashed_at = null;
      return { ...note };
    },
    archiveNote: async (id) => {
      const note = find(id);
      note.archived_at = 1;
      return { ...note };
    },
    unarchiveNote: async (id) => {
      const note = find(id);
      note.archived_at = null;
      return { ...note };
    },
    deleteNote: async (id) => {
      notes = notes.filter((note) => note.id !== id);
    },

    bulkApply: async (ids, action) => {
      let changed = 0;
      for (const id of ids) {
        const note = notes.find((candidate) => candidate.id === id);
        if (!note) continue;

        if (action === "delete") {
          notes = notes.filter((candidate) => candidate.id !== id);
          changed += 1;
          continue;
        }

        // Mirrors the store: a note already in the target state is skipped
        // rather than rewritten, so the count means what it says.
        const before = JSON.stringify([note.archived_at, note.trashed_at, note.pinned]);
        if (action === "archive") note.archived_at = 1;
        if (action === "unarchive") note.archived_at = null;
        if (action === "trash") note.trashed_at = 1;
        if (action === "restore") note.trashed_at = null;
        if (action === "pin") note.pinned = true;
        if (action === "unpin") note.pinned = false;

        if (JSON.stringify([note.archived_at, note.trashed_at, note.pinned]) !== before) {
          changed += 1;
        }
      }
      return changed;
    },
    purgeExpiredTrash: async () => 0,
    emptyTrash: async () => {
      const before = notes.length;
      notes = notes.filter((note) => note.trashed_at === null);
      return before - notes.length;
    },

    search: async (query) => {
      const needle = query.trim().toLowerCase();
      return notes
        .filter((note) => note.trashed_at === null)
        .filter((note) => note.title.toLowerCase().includes(needle) || note.body_md.toLowerCase().includes(needle))
        .map((note) => ({
          note,
          rank: -1,
          // Shaped like what pinlo-core returns: escaped text, live marks.
          snippet: note.body_md.replace(new RegExp(needle, "gi"), (hit) => `<mark>${hit}</mark>`),
        }));
    },

    onTrashPurged: async () => () => {},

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
    foregroundStatus: async () => ({
      supported: false,
      identifier: "",
      window_title: "",
    }),
    onForegroundChanged: async () => () => {},

    // The double stands in for the web build, which has no ambient layer.
    hasDesktopSurfaces: false,
    overlayVisible: async () => false,
    setOverlayVisible: async () => false,
    toggleOverlay: async () => false,
    onOverlayVisibility: async () => () => {},
    setDrawerVisible: async () => {},
    setFocusPlace: async () => {},
    moveBoardCard: async () => {},
    setBoardLayout: async () => {},
    leaveFocus: async () => {},
    enterFocus: async () => {},
    focusNotes: async () => {
      throw new Error("not used in this test");
    },
    exitFocus: async () => {},
    focusReady: async () => {},
    onFocusExited: async () => () => {},
    onDesktopFormClosed: async () => () => {},
    onNotesChanged: async () => () => {},
    closeNewNote: async () => undefined,
    fitNewNote: async () => undefined,
    onNewNoteRequested: async () => () => {},
    onOpenNote: async () => () => {},
    onOpenNoteEmoji: async () => () => {},

    createReminder: async (_noteId, draft) => ({
      id: "reminder-1",
      note_id: _noteId,
      kind: draft.kind,
      fire_at: draft.fire_at,
      dtstart: draft.fire_at,
      rrule: draft.rrule ?? null,
      snooze_until: null,
      state: "pending",
      alert: "notification",
      sound: "chime",
      snooze_minutes: 15,
      ringing_since: null,
      missed_at: null,
    }),
    listRemindersForNote: async () => [],
    listUpcomingReminders: async () => [],
    updateReminder: async (id, draft) => ({
      id,
      note_id: "",
      kind: draft.kind,
      fire_at: draft.fire_at,
      dtstart: draft.fire_at,
      rrule: draft.rrule ?? null,
      snooze_until: null,
      state: "pending",
      alert: "notification",
      sound: "chime",
      snooze_minutes: 15,
      ringing_since: null,
      missed_at: null,
    }),
    snoozeReminder: async (id) => ({
      id,
      note_id: "",
      kind: "clock",
      fire_at: 0,
      dtstart: 0,
      rrule: null,
      snooze_until: 0,
      state: "snoozed",
      alert: "notification",
      sound: "chime",
      snooze_minutes: 15,
      ringing_since: null,
      missed_at: null,
    }),
    completeReminder: async (id) => ({
      id,
      note_id: "",
      kind: "clock",
      fire_at: 0,
      dtstart: 0,
      rrule: null,
      snooze_until: null,
      state: "completed",
      alert: "notification",
      sound: "chime",
      snooze_minutes: 15,
      ringing_since: null,
      missed_at: null,
    }),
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
    syncNow: async () => ({
      written: 0,
      imported_new: 0,
      updated_local: 0,
      conflicts: [],
      skipped: [],
    }),
    onSyncChanged: async () => () => {},
    pickSaveFile: async () => null,
    pickOpenFile: async () => null,
    pickFolder: async () => null,
    getSetting: async () => null,
    crashReport: async () => null,
    dismissCrashReport: async () => {},
    setSetting: async () => {},
  };
}

/**
 * `FilterBar`'s own state-chip row (`nav[aria-label="Notes views"]`),
 * so its "Archive" is never confused with a note card's. Kept the same
 * aria-label as U0's `LegacyNav` row it replaced, so this helper's name and
 * most of its callers didn't need to change — only the chip labels did
 * ("Notes" → "All") and "Manage notes" moved out into its own "Select"
 * toggle button, no longer part of this nav.
 */
/** How many notes the store holds in each slice (one list, every state). */
const counts = () => {
  const notes = useNotes.getState().notes;
  return {
    active: notes.filter((note) => note.archived_at === null && note.trashed_at === null).length,
    archived: notes.filter((note) => note.archived_at !== null && note.trashed_at === null).length,
    trashed: notes.filter((note) => note.trashed_at !== null).length,
  };
};

/** A card's ⋯ menu: Archive and Move to trash live there now. */
async function cardMenu(title: string, item: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: `More actions for ${title}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

const views = () => within(screen.getByRole("navigation", { name: "Notes views" }));
/** The three top tabs. */
const tabs = () => within(screen.getByRole("navigation", { name: "Views" }));

/** Notes already in Trash, written straight to the host (for tests about Trash itself). */
async function trashedNotes(...titles: string[]) {
  const host = await platform();
  for (const title of titles) {
    const note = await host.createNote({ kind: "simple", title });
    await host.trashNote(note.id);
  }
}

/** Creates a note and gives it a title, entirely by clicking and typing. */
async function writeNote(title: string, body: string) {
  fireEvent.click(screen.getByRole("button", { name: "New note" }));

  const titleField = await screen.findByLabelText("Note title");
  fireEvent.change(titleField, { target: { value: title } });
  fireEvent.change(screen.getByLabelText("Note body"), {
    target: { value: body },
  });

  // New note opens the Add form; Save writes the note and closes it.
  fireEvent.click(screen.getByRole("button", { name: /^Save note/ }));
  await waitFor(() => expect(screen.queryByLabelText("Note title")).toBeNull());
}

describe("the note lifecycle, through the UI", () => {
  beforeEach(() => {
    __setPlatform(memoryPlatform());
    // The overlay store outlives a render; a test must not inherit an open one.
    useOverlay.getState().close();
    useNotes.setState({
      view: "notes",
      library: "all",
      attached: null,
      color: null,
      tagId: null,
      kind: null,
      tidy: null,
      folded: [],
      sort: "manual",
      group: "none",
      layout: "grid",
      notes: [],
      noteTags: [],
      hits: [],
      query: "",
      selected: [],
      loading: false,
      error: null,
    });
  });

  afterEach(() => {
    // Unmount before the host goes away. The editor flushes an unsaved draft
    // on unmount, and if that lands after the next test has swapped in a fresh
    // in-memory host it writes to a note that host has never heard of.
    cleanup();
    __setPlatform(null);
  });

  it("creates a note and shows what was typed into it", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    expect(await screen.findByText("Groceries")).toBeTruthy();
    expect(screen.getByText("oat milk")).toBeTruthy();
  });

  it("colours a note from the picker", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(screen.getByText("Groceries"));
    // A card opens View; its Edit button opens the editor.
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "Sage" }));
    fireEvent.click(screen.getByRole("button", { name: /^Done/ }));

    await waitFor(() => expect(useNotes.getState().notes[0]?.color.toLowerCase()).toBe("#b5be8c"));
  });

  it("pins and unpins from the card", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(await screen.findByRole("button", { name: "Pin Groceries" }));
    await waitFor(() => expect(useNotes.getState().notes[0]?.pinned).toBe(true));

    fireEvent.click(await screen.findByRole("button", { name: "Unpin Groceries" }));
    await waitFor(() => expect(useNotes.getState().notes[0]?.pinned).toBe(false));
  });

  it("archives a note out of the list and finds it under Archive", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    await cardMenu("Groceries", /^Archive/);
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());

    fireEvent.click(views().getByRole("button", { name: /^Archived/ }));
    expect(await screen.findByText("Groceries")).toBeTruthy();
  });

  it("trashes a note and restores it back to the active list", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    await cardMenu("Groceries", /^Move to trash/);
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());

    fireEvent.click(views().getByRole("button", { name: /^Trash/ }));
    expect(await screen.findByText("Groceries")).toBeTruthy();
    // The 30-day rule is stated where the user can act on it, not buried.
    expect(screen.getByText(/deleted for good 30 days after you trash them/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Restore Groceries" }));
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());

    fireEvent.click(views().getByRole("button", { name: /^All/ }));
    expect(await screen.findByText("Groceries")).toBeTruthy();
  });

  it("in a narrow window: chips for the sidebar, + New, no Group, and each section a wheel", async () => {
    const wide = window.innerWidth;
    window.innerWidth = 480;
    try {
      render(<App />);
      expect(screen.queryByRole("complementary", { name: "Your Notes filters" })).toBeNull();
      expect(screen.queryByRole("combobox", { name: "Group" })).toBeNull();
      expect(screen.getByRole("combobox", { name: "Sort" })).toBeTruthy();
      expect(views().getAllByRole("button").map((chip) => chip.textContent)).toEqual([
        "Filter",
        "All0",
        "Pinned0",
        "Reminders0",
        "Trash0",
      ]);

      await writeNote("Groceries", "oat milk");
      await writeNote("Car", "book a service");
      expect(views().getByRole("button", { name: /^All/ }).textContent).toBe("All2");
      expect(document.querySelectorAll("[data-wheel]")).toHaveLength(1);
      expect(document.querySelector("[data-wheel-counter]")?.textContent).toBe("1 of 2");

      // Whichever way the sort put them, Car comes to the front to be trashed.
      const bring = screen.queryByRole("button", { name: "Bring Car to the front" });
      if (bring) fireEvent.click(bring);
      await cardMenu("Car", /^Move to trash/);
      fireEvent.click(views().getByRole("button", { name: /^Trash/ }));
      expect(await screen.findByText("Car")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Restore Car" }));
      await waitFor(() => expect(counts().trashed).toBe(0));
    } finally {
      window.innerWidth = wide;
    }
  });

  it("Empty trash asks first; Cancel keeps the notes, confirming deletes them for good", async () => {
    // The notes start in Trash: this test is about Empty trash, and typing
    // them in through the UI first made it the slowest in the file (it
    // timed out under load). Writing and trashing have tests of their own.
    await trashedNotes("Groceries", "Car");
    render(<App />);
    await waitFor(() => expect(counts().trashed).toBe(2));

    fireEvent.click(views().getByRole("button", { name: /^Trash/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Empty trash" }));
    const ask = await screen.findByRole("alertdialog", { name: "Empty the trash?" });
    expect(ask.textContent).toContain("The 2 notes in Trash will be deleted for good");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(counts().trashed).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(counts().trashed).toBe(0));
    expect(await screen.findByText("Trash is empty.")).toBeTruthy();
  });

  it("Delete forever from a trashed card, and from the bulk bar, asks first", async () => {
    // Started in Trash, as Empty trash's test is (this one timed out under load).
    await trashedNotes("Groceries", "Car", "Bike");
    render(<App />);
    await waitFor(() => expect(counts().trashed).toBe(3));
    fireEvent.click(views().getByRole("button", { name: /^Trash/ }));

    fireEvent.click(await screen.findByRole("button", { name: "Delete Groceries forever" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete “Groceries” forever?" });
    // Esc cancels the question and leaves everything as it was.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(ask.isConnected).toBe(false);
    expect(counts().trashed).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Delete Groceries forever" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(counts().trashed).toBe(2));

    // No Select mode: a tick brings the bar, Ctrl+A ticks the rest.
    fireEvent.click(screen.getAllByRole("checkbox", { name: /^Select / })[0]!);
    await screen.findByRole("toolbar", { name: "Bulk actions" });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Bulk actions" })).getByRole("button", { name: "Delete forever" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "Delete 2 notes forever?" })).getByRole("button", {
        name: "Delete forever",
      }),
    );
    await waitFor(() => expect(counts().trashed).toBe(0));
  });

  it("finds a note by search and highlights the match", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");
    await writeNote("Car", "book a service");

    fireEvent.change(screen.getByLabelText("Search notes"), {
      target: { value: "milk" },
    });

    const marks = await screen.findAllByText("milk");
    expect(marks.some((element) => element.tagName === "MARK")).toBe(true);
    expect(screen.queryByText("book a service")).toBeNull();
  });

  it("adds, ticks, reorders and deletes checklist items", async () => {
    render(<App />);
    await writeNote("Packing", "");

    fireEvent.click(screen.getByText("Packing"));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    const field = await screen.findByLabelText("Add a checklist item");

    // Enter adds and keeps the cursor on the add line.
    for (const item of ["passport", "charger"]) {
      fireEvent.change(field, { target: { value: item } });
      fireEvent.keyDown(field, { key: "Enter" });
    }
    expect(screen.getByLabelText("Done: passport")).toBeTruthy();
    expect(screen.getByLabelText("Done: charger")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Done: passport"));
    expect((screen.getByLabelText("Done: passport") as HTMLInputElement).checked).toBe(true);

    // Reorder: "charger" moves above "passport".
    fireEvent.click(screen.getByRole("button", { name: "Move charger up" }));
    await waitFor(() => {
      const rows = screen
        .getAllByRole("checkbox")
        .map((box) => box.getAttribute("aria-label"))
        .filter((label) => label?.startsWith("Done: "));
      expect(rows).toEqual(["Done: charger", "Done: passport"]);
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove charger" }));
    await waitFor(() => expect(screen.queryByLabelText("Done: charger")).toBeNull());

    // Done flushes the save; the note keeps what was left.
    fireEvent.click(screen.getByRole("button", { name: /^Done/ }));
    await waitFor(() => expect(useNotes.getState().notes[0]?.checklist.map((item) => item.text)).toEqual(["passport"]));
  });

  it("bulk-archives a selection", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");
    await writeNote("Car", "book a service");

    // No Select mode: a tick from a card's box brings the bar.
    fireEvent.click(screen.getAllByRole("checkbox", { name: /^Select / })[0]!);

    // Ctrl+A ticks every note shown.
    await screen.findByRole("toolbar", { name: "Bulk actions" });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(screen.getByText("2 selected")).toBeTruthy();

    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Bulk actions" })).getByRole("button", {
        name: "Archive",
      }),
    );

    // The table empties because the rows moved out of the Active filter, and
    // the selection is dropped rather than left aimed at invisible notes.
    await waitFor(() => expect(screen.getByText("No notes yet.")).toBeTruthy());
    expect(useNotes.getState().selected).toEqual([]);
    expect(counts().archived).toBe(2);
  });

  // Re-enabled by F1.2 slice 3, which builds the Complex form this drives.
  it("offers a raw Markdown source view on a complex note", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "New note options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Complex note/ }));

    // The Complex form's Rich text | Markdown switch.
    fireEvent.click(await screen.findByRole("radio", { name: "Markdown" }));

    const source = await screen.findByLabelText("Markdown source");
    const SOURCE = ["# Heading", "", "- one", "- [ ] ==two== [[Groceries]] #home"].join("\n");
    fireEvent.change(source, { target: { value: SOURCE } });
    fireEvent.click(screen.getByRole("button", { name: /^Save note/ }));

    // Stored verbatim: the point of the view is that what the user typed is
    // exactly what lands in `body_md`, with no serialisation round-trip.
    await waitFor(() => expect(useNotes.getState().notes[0]?.body_md).toBe(SOURCE));
    expect(useNotes.getState().notes[0]?.kind).toBe("complex");
  });

  it("switches between the three tabs and keeps the old screens reachable", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(tabs().getByRole("button", { name: "Home" }));
    expect(await screen.findByText("Welcome back!")).toBeTruthy();
    // Home's Recent Sticky Notes row is every active note, so a note
    // just created on Your Notes shows up here too — the opposite of U0's
    // placeholder, which never queried the note list at all.
    expect(await screen.findByText("Groceries")).toBeTruthy();
    expect(screen.getByLabelText("New note")).toBeTruthy();

    fireEvent.click(tabs().getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("radiogroup", { name: "Theme" })).toBeTruthy();
    // U2 folded Tags and Reminders into Settings' own sections — no sub-nav
    // to switch between them any more, everything is on one scrolling page.
    expect(screen.getByRole("heading", { name: "Tags & apps" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Reminders" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "About" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Settings views" })).toBeNull();

    fireEvent.click(tabs().getByRole("button", { name: "Your Notes" }));
    expect(await screen.findByText("Groceries")).toBeTruthy();
    expect(tabs().getByRole("button", { name: "Your Notes" }).getAttribute("aria-current")).toBe("page");
  });

  it("an empty note's card is still one control with a real accessible name (U3 a11y audit)", async () => {
    // Found by an automated sweep for unnamed interactive elements, not by
    // eyeballing: a title-only button plus a separate body button meant an
    // empty-body note (title falls back to "Untitled", body is "") put a
    // second button on the card with nothing in it at all. Merged into one
    // control. F1.2's Add form no longer saves an empty note, so the empty
    // note this needs (an older one, or one emptied later) is made directly.
    render(<App />);
    await useNotes.getState().createNote({ kind: "simple", title: "", body_md: "" });

    // An untitled note with nothing in it is named "Empty note": the card's own.
    const card = (await screen.findAllByText("Empty note")).find((element) => element.closest("article"))!;
    const button = card.closest("button")!;
    expect(button.getAttribute("aria-label") || button.textContent).toBeTruthy();
    const openButtons = within(card.closest("article")!)
      .getAllByRole("button")
      .filter((el) => el.className.includes("text-left"));
    expect(openButtons).toHaveLength(1);
  });

  it("does not load the rich editor for a simple note", async () => {
    // The Suspense fallback only ever appears for a complex note. Seeing it
    // here would mean the simple path is paying for the editor after all.
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(screen.getByText("Groceries"));
    // A card opens View; its Edit button opens the editor.
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    expect(await screen.findByLabelText("Note body")).toBeTruthy();
    expect(screen.queryByText("Loading editor…")).toBeNull();
  });

  it("closes the zoom editor on Escape", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(screen.getByText("Groceries"));
    // A card opens View; its Edit button opens the editor.
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    await screen.findByLabelText("Note title");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Note title")).toBeNull());
  });

  it("closes the zoom editor on a backdrop click but not a click inside the card", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(screen.getByText("Groceries"));
    // A card opens View; its Edit button opens the editor.
    fireEvent.click(await screen.findByRole("button", { name: /^Edit/ }));
    const dialog = await screen.findByRole("dialog", { name: /^Editing/ });

    // A click inside the card must not bubble up as "close".
    fireEvent.click(dialog);
    expect(screen.queryByLabelText("Note title")).toBeTruthy();

    // The backdrop is the dialog's parent; clicking it directly is a click on
    // empty space around the card. The press has to start there too: a click
    // that began inside the card (a drag-select ending outside it, or the
    // Live Preview editor redrawing the line under the pointer) must not close.
    const backdrop = dialog.parentElement as Element;
    fireEvent.pointerDown(dialog);
    fireEvent.click(backdrop);
    expect(screen.queryByLabelText("Note title")).toBeTruthy();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() => expect(screen.queryByLabelText("Note title")).toBeNull());
  });

  it("the / shortcut focuses search unless the user is already typing", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(screen.getByLabelText("Search notes"));
  });

  it("the / shortcut switches to Your Notes from another tab, then focuses search", async () => {
    render(<App />);

    fireEvent.click(tabs().getByRole("button", { name: "Home" }));
    await screen.findByText("Welcome back!");

    fireEvent.keyDown(document.body, { key: "/" });
    await waitFor(() =>
      expect(tabs().getByRole("button", { name: "Your Notes" }).getAttribute("aria-current")).toBe("page"),
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Search notes")));
  });

  it("N creates a note and opens it in the zoom editor, but not while typing", async () => {
    render(<App />);
    fireEvent.click(tabs().getByRole("button", { name: "Home" }));
    const jot = await screen.findByLabelText("New note title");

    // "n" inside a text field is a literal character, not the shortcut.
    fireEvent.keyDown(jot, { key: "n" });
    expect(screen.queryByLabelText("Note title")).toBeNull();

    fireEvent.keyDown(document.body, { key: "n" });
    expect(await screen.findByLabelText("Note title")).toBeTruthy();
  });

  it("Ctrl+1/2/3 switch tabs from anywhere", async () => {
    render(<App />);
    await screen.findByLabelText("Search notes");

    fireEvent.keyDown(document.body, { key: "3", ctrlKey: true });
    expect(await screen.findByRole("radiogroup", { name: "Theme" })).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "1", ctrlKey: true });
    expect(await screen.findByLabelText("Search notes")).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "2", ctrlKey: true });
    expect(await screen.findByLabelText("New note")).toBeTruthy();
  });

  it("Ctrl F goes to Home's search from any tab; Ctrl K no longer does (it is the editor's link)", async () => {
    render(<App />);
    await screen.findByLabelText("Search notes");
    const before = useHome.getState().searchRequest;

    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useHome.getState().searchRequest).toBe(before);

    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(await screen.findByLabelText("New note")).toBeTruthy();
    await waitFor(() => expect(useHome.getState().searchRequest).toBe(before + 1));
  });

  it("arrow keys move focus between note cards", async () => {
    // jsdom never runs real layout, so every element's real
    // getBoundingClientRect() is all zeros — this stubs in the two-cards-in-
    // a-row geometry a real browser would compute, to prove the DOM wiring
    // (refs collected, the real keydown handler runs, a real .focus() call
    // lands). The direction math itself — which of several rects is "to the
    // right" — is `lib/gridNav.test.ts`'s job, against plain objects rather
    // than a layout engine jsdom cannot provide. The real, real-layout proof
    // is the by-hand CDP walkthrough recorded in PROGRESS.md.
    render(<App />);
    await writeNote("Alpha", "");
    await writeNote("Beta", "");

    const alpha = screen.getByRole("button", { name: "Alpha" });
    const beta = screen.getByRole("button", { name: "Beta" });
    const rectOf = (left: number): DOMRect =>
      ({
        left,
        top: 0,
        width: 100,
        height: 100,
        right: left + 100,
        bottom: 100,
      }) as DOMRect;
    alpha.getBoundingClientRect = () => rectOf(0);
    beta.getBoundingClientRect = () => rectOf(120);

    alpha.focus();
    expect(document.activeElement).toBe(alpha);

    fireEvent.keyDown(alpha, { key: "ArrowRight" });
    expect(document.activeElement).toBe(beta);

    fireEvent.keyDown(beta, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(alpha);
  });

  it("Esc clears the ticks before it would close anything else", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Groceries" }));
    expect(await screen.findByRole("toolbar", { name: "Bulk actions" })).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).toBeNull());
    expect(useNotes.getState().selected).toEqual([]);
  });

  it("archiving offers an undo toast that puts the note back", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    await cardMenu("Groceries", /^Archive/);
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());

    expect((await screen.findByRole("status")).textContent).toContain('Archived “Groceries”');
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText("Groceries")).toBeTruthy();
    expect(counts().archived).toBe(0);
  });

  it("trashing offers an undo toast that restores the note", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");

    await cardMenu("Groceries", /^Move to trash/);
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());

    expect((await screen.findByRole("status")).textContent).toContain('Moved “Groceries” to Trash');
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText("Groceries")).toBeTruthy();
    expect(counts().trashed).toBe(0);
  });

  it("bulk undo puts every note in the selection back", async () => {
    render(<App />);
    await writeNote("Groceries", "oat milk");
    await writeNote("Car", "book a service");

    // No Select mode: a tick brings the bar; Ctrl+A ticks every note shown.
    fireEvent.click(screen.getAllByRole("checkbox", { name: /^Select / })[0]!);
    await screen.findByRole("toolbar", { name: "Bulk actions" });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Bulk actions" })).getByRole("button", {
        name: "Archive",
      }),
    );
    await waitFor(() => expect(counts().archived).toBe(2));

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(counts().archived).toBe(0));
    expect(counts().active).toBe(2);
  });

  it("dragging a card to the front persists past a reload", async () => {
    render(<App />);
    await writeNote("Alpha", "");
    await writeNote("Beta", "");

    // Default manual order is creation order: Alpha, then Beta.
    const headingOrder = () => screen.getAllByRole("heading", { level: 3 }).map((el) => el.textContent);
    await waitFor(() => expect(headingOrder()).toEqual(["Alpha", "Beta"]));

    const alphaCard = screen.getByText("Alpha").closest("article") as Element;
    const betaCard = screen.getByText("Beta").closest("article") as Element;

    fireEvent.dragStart(betaCard);
    fireEvent.dragOver(alphaCard);
    fireEvent.drop(alphaCard);
    fireEvent.dragEnd(betaCard);

    // Dropping Beta onto Alpha's slot moves it to the front — persisted via
    // sort_index, not just a local reorder, so a fresh `load()` (what a
    // reload does) must still show it.
    await waitFor(() => expect(headingOrder()).toEqual(["Beta", "Alpha"]));
    await useNotes.getState().load();
    expect(headingOrder()).toEqual(["Beta", "Alpha"]);
  });

  it("reloads when the overlay changes a note behind it", async () => {
    const host = memoryPlatform();
    let notesChanged: () => void = () => {};
    __setPlatform({
      ...host,
      onNotesChanged: async (handler) => {
        notesChanged = handler;
        return () => {};
      },
    });
    const note = await host.createNote({ kind: "simple", title: "Before the overlay" });
    render(<App />);
    expect(await screen.findByText("Before the overlay")).toBeTruthy();

    // Written behind the window's back, as the native overlay does.
    await host.updateNote({ id: note.id, title: "After the overlay" });
    expect(screen.queryByText("After the overlay")).toBeNull();

    notesChanged();
    expect(await screen.findByText("After the overlay")).toBeTruthy();
  });
});

describe("a page that fails to draw", () => {
  afterEach(() => {
    cleanup();
    __setPlatform(null);
    vi.restoreAllMocks();
  });

  it("shows its problem in the page's place; the tabs keep working and Go to Home goes home", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const host = memoryPlatform();
    await host.createNote({ kind: "simple", title: "Groceries" });
    // A note whose checklist is not a list throws inside Your Notes' render.
    const listNotes = host.listNotes;
    __setPlatform({
      ...host,
      listNotes: async (filter) =>
        (await listNotes(filter)).map((note) => ({ ...note, checklist: null as unknown as Note["checklist"] })),
    });
    useNotes.setState({ view: "notes", notes: [], noteTags: [], query: "", hits: [] });
    render(<App />);

    const panel = await screen.findByRole("alert");
    expect(panel.textContent).toContain("This page hit a problem.");
    expect(tabs().getByRole("button", { name: "Settings" })).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Go to Home" }));
    expect(await screen.findByLabelText("New note title")).toBeTruthy();
  });
});

/** The page panels end above the window's edge, rounded at the bottom too. */
describe("the page panel's bottom", () => {
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it.each([
    ["notes", "14px", "var(--radius-well)"],
    ["settings", "12px", "16px"],
  ] as const)("%s: as far above the window's edge as in from its sides, all four corners rounded, bordered all round", async (view, inset, radius) => {
    __setPlatform(memoryPlatform());
    useNotes.setState({ view, notes: [], noteTags: [], query: "", hits: [] });
    render(<App />);
    const main = document.querySelector<HTMLElement>("main")!;
    expect(main.style.marginBottom).toBe(inset);
    expect(main.style.borderRadius).toBe(radius);
    expect(main.className).not.toContain("border-b-0");
  });
});
