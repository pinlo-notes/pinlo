import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import FocusView from "./FocusView";
import { paperInk } from "../lib/colors";
import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import { useCompose } from "../store/compose";
import { useForeground } from "../store/foreground";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import { usePinSession } from "../store/pin";
import type { FocusNote, FocusNotesResponse, Note, NoteDraft, Reminder, Tag } from "../types";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "note-1",
    kind: "simple",
    title: "Errand",
    body_md: "buy milk",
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
    device_id: "d",
    version_vector: {},
    overlay_x: 100,
    overlay_y: 100,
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

function focusNote(overrides: Partial<Note> = {}): FocusNote {
  return {
    ...note(overrides),
    card: { x: 100, y: 100, width: 232, height: 148 },
    also_in: null,
    placed: true,
  };
}

/** A Desktop board on this window's screen, as `focus_notes` answers it. */
function boardResponse(overrides: Partial<FocusNotesResponse> = {}): FocusNotesResponse {
  return {
    notes: [focusNote()],
    board: true,
    bar: true,
    all_screens: false,
    place: "desktop",
    place_label: "Desktop",
    places: [{ place: "desktop", label: "Desktop", icon: null, count: 1 }],
    picks: [],
    monitor: { x: 0, y: 0, width: 1920, height: 1080 },
    scale: 1,
    open_note_id: null,
    foreground_app: "",
    ...overrides,
  };
}

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: "r1",
    note_id: "note-1",
    kind: "clock",
    fire_at: 1_000,
    dtstart: 1_000,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "notification",
    sound: "chime",
    snooze_minutes: 15,
    ringing_since: null,
    missed_at: null,
    ...overrides,
  };
}

/**
 * A focus-mode fake host. Only the calls `FocusView` actually makes are
 * meaningful; everything else throws so an unexpected call fails loudly
 * rather than returning a plausible-looking empty value.
 */
function focusPlatform(overrides: Partial<PinloPlatform> = {}): PinloPlatform {
  const response = boardResponse();

  return {
    name: "tauri",
    coreVersion: async () => "test",
    listNotes: async () => [],
    countNotes: async () => 0,
    getNote: async () => null,
    createNote: async () => {
      throw new Error("not used in this test");
    },
    updateNote: async (patch) => note({ id: patch.id }),
    trashNote: async () => {
      throw new Error("not used in this test");
    },
    restoreNote: async () => {
      throw new Error("not used in this test");
    },
    archiveNote: async () => {
      throw new Error("not used in this test");
    },
    unarchiveNote: async () => {
      throw new Error("not used in this test");
    },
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
    focusNotes: async () => response,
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
      throw new Error("not used in this test");
    },
    listRemindersForNote: async () => [],
    listUpcomingReminders: async () => [],
    updateReminder: async () => {
      throw new Error("not used in this test");
    },
    snoozeReminder: async () => {
      throw new Error("not used in this test");
    },
    completeReminder: async () => {
      throw new Error("not used in this test");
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

    exportNote: async () => undefined,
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
    setPin: async () => undefined,
    checkPin: async () => false,
    clearPin: async () => undefined,

    getSyncFolder: async () => null,
    setSyncFolder: async () => undefined,
    syncNow: async () => {
      throw new Error("not used in this test");
    },
    onSyncChanged: async () => () => {},

    pickSaveFile: async () => null,
    pickOpenFile: async () => null,
    pickFolder: async () => null,
    getSetting: async () => null,
    setSetting: async () => {},

    ...overrides,
  };
}

/** A card's draggable wrapper, which takes the pointer (hover shows the quick actions). */
async function boardCard(title: string): Promise<HTMLElement> {
  const article = await screen.findByRole("article", { name: title });
  const wrapper = article.closest<HTMLElement>("[data-board-card]");
  if (!wrapper) throw new Error(`no board card for `);
  return wrapper;
}

beforeEach(() => {
  document.documentElement.classList.remove("pinlo-focus-route");
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
  usePinSession.setState({ hasPin: false, unlockedNote: null });
  useCompose.setState({ loaded: false });
  useForeground.setState({ seen: [] });
  useOverlay.getState().close();
  useOverlay.setState({ addDraft: null });
  useNotes.setState({ notes: [] });
});

describe("FocusView", () => {
  it("rounds the board's corners by 2.5% of the screen's shorter side", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);
    const backdrop = await screen.findByTestId("focus-backdrop");
    expect(backdrop.style.borderRadius).toBe("2.5vmin");
    expect(backdrop.className).toContain("overflow-hidden");
  });

  it("shows this monitor's notes, positioned from the focus_notes response", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    expect(await screen.findByText("Errand")).toBeTruthy();
    expect(await screen.findByText("buy milk")).toBeTruthy();
  });

  it("never shows a locked note's body on its card", async () => {
    __setPlatform(
      focusPlatform({
        focusNotes: async () =>
          boardResponse({
            notes: [focusNote({ id: "locked-note", title: "Private journal", locked: true })],
          }),
      }),
    );
    render(<FocusView monitor={0} />);

    expect(await screen.findByText(/Private journal/)).toBeTruthy();
    expect(screen.getByText("Locked · enter PIN to open")).toBeTruthy();
    expect(screen.queryByText("buy milk")).toBeNull();

    usePinSession.setState({ unlockedNote: "locked-note" });
    expect(screen.queryByText("buy milk")).toBeNull();
  });

  it("clicking a card opens the main app's View note overlay over the board", async () => {
    const markNoteOpened = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ markNoteOpened }));
    render(<FocusView monitor={0} />);

    fireEvent.pointerDown(await screen.findByText("Errand"));
    fireEvent.pointerUp(screen.getAllByText("Errand")[0] as HTMLElement);

    const view = await screen.findByRole("dialog", { name: "Errand" });
    expect(view.textContent).toContain("buy milk");
    expect(screen.getByRole("navigation", { name: "Note actions" })).toBeTruthy();
    await waitFor(() => expect(markNoteOpened).toHaveBeenCalledWith("note-1"));
    // E steps to the Edit overlay, as in the main app.
    fireEvent.keyDown(window, { key: "e" });
    expect(await screen.findByRole("dialog", { name: "Editing Errand" })).toBeTruthy();
  });

  it("clicking dimmed empty space exits focus mode", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    // Past BACKDROP_CLICK_GRACE_MS: see that constant's own comment for why
    // an immediate click must NOT exit (WebView2 activation can synthesise
    // one at the current cursor position the instant the window is focused).
    await new Promise((resolve) => setTimeout(resolve, 550));
    fireEvent.click(screen.getByRole("presentation"));

    await waitFor(() => expect(exitFocus).toHaveBeenCalled());
  });

  it("does not exit focus mode on a backdrop click within the post-mount grace period", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("presentation"));

    // Give any (incorrect) async exit a chance to land before asserting it didn't.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(exitFocus).not.toHaveBeenCalled();
  });

  it("the bar's Hide notes closes the board and turns the overlay off too", async () => {
    const leaveFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ leaveFocus }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: "Hide notes" }));

    await waitFor(() => expect(leaveFocus).toHaveBeenCalledWith(false));
  });

  it("\"Focus is on\" stands in for the Focused / Unfocused switch; its × drops the glass and leaves the squares", async () => {
    const leaveFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ leaveFocus }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    expect(screen.queryByRole("button", { name: "Unfocused" })).toBeNull();
    const card = screen.getByRole("region", { name: "Focus is on" });
    expect(card.textContent).toBe("Focus is onDesktop board · 1 note");
    fireEvent.click(within(card).getByRole("button", { name: "Turn focus off" }));

    await waitFor(() => expect(leaveFocus).toHaveBeenCalledWith(true));
  });

  it("Escape closes Filter, then stops: it never leaves focus mode", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    await screen.findByRole("group", { name: "Filter options" });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("group", { name: "Filter options" })).toBeNull());

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(exitFocus).not.toHaveBeenCalled();
    expect(screen.getByRole("toolbar", { name: "Focus mode" })).toBeTruthy();
  });

  it("Escape closes the note overlay first, rather than exiting focus mode", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus }));
    render(<FocusView monitor={0} />);

    fireEvent.pointerDown(await screen.findByText("Errand"));
    fireEvent.pointerUp(screen.getAllByText("Errand")[0] as HTMLElement);
    await screen.findByRole("dialog", { name: "Errand" });

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Errand" })).toBeNull());
    expect(exitFocus).not.toHaveBeenCalled();
  });

  // ---- F1.4 s4: search doubles as create (O1's quick-type, redrawn) ----

  it("with no match on this board, Enter creates the typed note on the create row's paper, opened in Edit", async () => {
    // A ref object, not a bare `let`: TypeScript's control-flow narrowing only
    // sees the synchronous `null` initializer for a plain `let` reassigned
    // solely inside a closure, which would otherwise narrow it to `never`.
    const createdDraft: { current: NoteDraft | null } = { current: null };
    __setPlatform(
      focusPlatform({
        search: async () => [],
        getSetting: async (key: string) => (key === "compose.color" ? "#9FB5C4" : null),
        createNote: async (draft) => {
          createdDraft.current = draft;
          return note({ id: "new-note", title: draft.title ?? "", overlay_x: null, overlay_y: null });
        },
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    const input = screen.getByLabelText("Search notes");
    fireEvent.change(input, { target: { value: "Water the plants" } });
    // The row: its paper is the composer's, placed where it is made.
    expect(await screen.findByText(/On this board · No match/i)).toBeTruthy();
    expect(await screen.findByText("Dusty Blue paper · placed where you made it")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Show on desktop" }).getAttribute("aria-checked")).toBe("true");
    expect(
      screen.getByText("Tab changes the colour. Only notes on the desktop or attached to an app float here."),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });

    await waitFor(() => expect(createdDraft.current).not.toBeNull());
    const created = createdDraft.current;
    if (!created) throw new Error("expected createNote to have been called");
    expect(created.title).toBe("Water the plants");
    expect(created.color).toBe("#9FB5C4");
    expect(created.on_desktop).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Editing Water the plants" })).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("Tab cycles the create row's paper in the ramp's order, Shift+Tab back", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    __setPlatform(
      focusPlatform({
        search: async () => [],
        getSetting: async (key: string) => (key === "compose.color" ? "#E8C86A" : null),
        createNote,
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    const input = screen.getByLabelText("Search notes");
    fireEvent.change(input, { target: { value: "Buy printer ink" } });
    expect(await screen.findByText("Saffron paper · placed where you made it")).toBeTruthy();

    fireEvent.keyDown(input, { key: "Tab" });
    expect(await screen.findByText("Amber paper · placed where you made it")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Tab" });
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(await screen.findByText("Amber paper · placed where you made it")).toBeTruthy();
    expect(document.activeElement === input || document.activeElement === document.body).toBe(true);

    fireEvent.click(screen.getByRole("switch", { name: "Show on desktop" }));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(createNote.mock.calls[0]?.[0]).toMatchObject({ title: "Buy printer ink", color: "#E0A878", on_desktop: false });
  });

  it("on an app's board the created note is attached to the app, Show on desktop off unless switched on", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(
      focusPlatform({
        search: async () => [],
        createNote,
        updateNote,
        focusNotes: async () => boardResponse({ place: "app:code.exe", place_label: "Code" }),
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    const input = screen.getByLabelText("Search notes");
    fireEvent.change(input, { target: { value: "Ship it" } });
    const toggle = await screen.findByRole("switch", { name: "Show on desktop" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /create “ship it”/i }));

    await waitFor(() =>
      expect(updateNote).toHaveBeenCalledWith({
        id: "new-note",
        attach: { platform: "windows", target: "code.exe", label: "Code" },
      }),
    );
    expect(createNote.mock.calls[0]?.[0].on_desktop).toBe(false);
  });

  it("matching cards stay bright and the rest dim to 22 %; Enter opens the first match", async () => {
    const errand = focusNote();
    const other = { ...focusNote({ id: "note-2", title: "Groceries", body_md: "eggs" }) };
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes: [errand, other] }),
        search: async () => [{ note: errand, rank: 1, snippet: "" }],
      }),
    );
    render(<FocusView monitor={0} />);

    const input = await screen.findByLabelText("Search notes");
    await screen.findByText("Groceries");
    fireEvent.change(input, { target: { value: "errand" } });

    expect(await screen.findByText(/On this board · 1 match$/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /create “errand”/i })).toBeNull();
    const groceries = await boardCard("Groceries");
    await waitFor(() => expect(groceries.style.opacity).toBe("0.22"));
    expect((await boardCard("Errand")).style.opacity).toBe("1");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: "Errand" })).toBeTruthy();
  });

  it("Esc in the field clears the search first, and the board stays", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus, search: async () => [] }));
    render(<FocusView monitor={0} />);

    const input = await screen.findByLabelText("Search notes");
    fireEvent.change(input, { target: { value: "zzz" } });
    await screen.findByRole("region", { name: "Search results" });
    fireEvent.keyDown(input, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("region", { name: "Search results" })).toBeNull());
    expect((input as HTMLInputElement).value).toBe("");
    expect(exitFocus).not.toHaveBeenCalled();
  });

  it("matches not on this board are listed apart; Add here on the Desktop board shows it on desktop", async () => {
    const elsewhere = note({ id: "note-9", title: "Printer ink cartridges", body_md: "" });
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    const tag: Tag = { id: "t-home", name: "home", color: "#abcdef", kind: "manual" };
    __setPlatform(
      focusPlatform({
        search: async () => [{ note: elsewhere, rank: 1, snippet: "" }],
        listTags: async () => [tag],
        listNoteTags: async () => [{ note_id: "note-9", tag_id: "t-home" }],
        updateNote,
      }),
    );
    render(<FocusView monitor={0} />);

    const input = await screen.findByLabelText("Search notes");
    fireEvent.change(input, { target: { value: "printer ink" } });

    expect(await screen.findByText(/Not on this board · 1/i)).toBeTruthy();
    expect(await screen.findByText("#home · only in the Pinlo app")).toBeTruthy();
    // Nothing on the board matches, so the create row is offered too.
    expect(screen.getByRole("button", { name: /create “printer ink”/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /add printer ink cartridges here: show it on the desktop/i }));

    await waitFor(() => expect(updateNote).toHaveBeenCalledWith({ id: "note-9", on_desktop: true }));
  });

  it("Add here on an app's board attaches the note to the app", async () => {
    const elsewhere = note({ id: "note-9", title: "Printer ink cartridges", body_md: "" });
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(
      focusPlatform({
        search: async () => [{ note: elsewhere, rank: 1, snippet: "" }],
        updateNote,
        focusNotes: async () => boardResponse({ place: "app:code.exe", place_label: "Code" }),
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.change(await screen.findByLabelText("Search notes"), { target: { value: "printer" } });
    fireEvent.click(await screen.findByRole("button", { name: /add printer ink cartridges here: attach it to code/i }));

    await waitFor(() =>
      expect(updateNote).toHaveBeenCalledWith({
        id: "note-9",
        attach: { platform: "windows", target: "code.exe", label: "Code" },
      }),
    );
  });

  it("a locked note matches on its title only, never its body", async () => {
    const locked = note({ id: "note-7", title: "Private journal", body_md: "printer secrets", locked: true });
    __setPlatform(
      focusPlatform({
        // The core's search matches the body; the board must not show it.
        search: async () => [{ note: locked, rank: 1, snippet: "" }],
      }),
    );
    render(<FocusView monitor={0} />);

    const input = await screen.findByLabelText("Search notes");
    fireEvent.change(input, { target: { value: "printer" } });
    expect(await screen.findByText(/On this board · No match/i)).toBeTruthy();
    expect(screen.queryByText("Private journal")).toBeNull();

    fireEvent.change(input, { target: { value: "private" } });
    expect(await screen.findByText("Private journal")).toBeTruthy();
  });

  // ---- O3: resizable cards, reminder actions, pin to app ----

  it("dragging the resize handle saves the card's new size on this board, not the note's square", async () => {
    const moveBoardCard = vi.fn(async () => undefined);
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(focusPlatform({ moveBoardCard, updateNote }));
    render(<FocusView monitor={0} />);

    const handle = await screen.findByRole("button", { name: /resize errand/i });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 40, clientY: 24 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 40, clientY: 24 });

    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(0, "note-1", 100, 100, 272, 172));
    expect(updateNote).not.toHaveBeenCalled();
  });

  it("arrow keys on the focused resize handle resize and persist too, for anyone not dragging a mouse", async () => {
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ moveBoardCard }));
    render(<FocusView monitor={0} />);

    const handle = await screen.findByRole("button", { name: /resize errand/i });
    fireEvent.keyDown(handle, { key: "ArrowRight" });

    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(0, "note-1", 100, 100, 240, 148));
  });

  it("snoozing a reminder from a focus-mode card uses the preset clicked", async () => {
    const snoozeReminder = vi.fn(async () => reminder());
    __setPlatform(
      focusPlatform({
        listUpcomingReminders: async () => [reminder()],
        snoozeReminder,
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.pointerEnter(await boardCard("Errand"));
    fireEvent.click(await screen.findByRole("button", { name: /snooze errand 15m/i }));

    await waitFor(() => expect(snoozeReminder).toHaveBeenCalledWith("r1", "fifteen_minutes"));
  });

  it("completing a reminder from a focus-mode card marks it done", async () => {
    const completeReminder = vi.fn(async () => reminder({ state: "completed" }));
    __setPlatform(
      focusPlatform({
        listUpcomingReminders: async () => [reminder()],
        completeReminder,
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.pointerEnter(await boardCard("Errand"));
    fireEvent.click(await screen.findByRole("button", { name: /complete reminder for errand/i }));

    await waitFor(() => expect(completeReminder).toHaveBeenCalledWith("r1"));
  });

  it("Attach to app… steps to the app list, and choosing the app in front makes the tag its attachment tag", async () => {
    const upsertTag = vi.fn(async (saved: Tag) => saved);
    const tag: Tag = { id: "tag-1", name: "Work", color: "#abcdef", kind: "manual" };
    __setPlatform(
      focusPlatform({
        listTags: async () => [tag],
        focusNotes: async () => boardResponse({ foreground_app: "code.exe" }),
        upsertTag,
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    fireEvent.click(await screen.findByRole("button", { name: /attach #work to an app/i }));
    // The app that was in front when the board opened is offered first.
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /code/i }));

    await waitFor(() =>
      expect(upsertTag).toHaveBeenCalledWith({
        ...tag,
        kind: "app",
        attached_platform: "windows",
        attached_target: "code.exe",
        attached_label: "Code",
      }),
    );
    // Back on the panel's first page.
    expect(await screen.findByText("Show only")).toBeTruthy();
  });

  it("with no app detected, Attach to app… still takes a typed .exe", async () => {
    const upsertTag = vi.fn(async (saved: Tag) => saved);
    const tag: Tag = { id: "tag-1", name: "Work", color: "#abcdef", kind: "manual" };
    __setPlatform(focusPlatform({ listTags: async () => [tag], upsertTag }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    fireEvent.click(await screen.findByRole("button", { name: /attach #work to an app/i }));
    fireEvent.change(await screen.findByLabelText("Find an app or type its .exe name"), { target: { value: "figma" } });
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach “figma.exe”" }));

    await waitFor(() =>
      expect(upsertTag).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "app", attached_target: "figma.exe", attached_label: "Figma" }),
      ),
    );
  });

  it("an attached tag shows its app's chip, which opens the list with Detach", async () => {
    const upsertTag = vi.fn(async (saved: Tag) => saved);
    const tag: Tag = {
      id: "tag-1",
      name: "research",
      color: "#abcdef",
      kind: "app",
      attached_platform: "windows",
      attached_target: "powershell.exe",
      attached_label: "Powershell",
    };
    __setPlatform(focusPlatform({ listTags: async () => [tag], upsertTag }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    fireEvent.click(await screen.findByRole("button", { name: /#research is attached to powershell\. change/i }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /detach from powershell/i }));

    await waitFor(() =>
      expect(upsertTag).toHaveBeenCalledWith(expect.objectContaining({ kind: "manual", attached_target: null })),
    );
  });

  it("Show only: Also in an app and Has a reminder, with their counts, and Clear", async () => {
    const attached = { ...focusNote({ id: "note-2", title: "Team call" }), also_in: "Code" };
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes: [focusNote(), attached] }),
        listUpcomingReminders: async () => [reminder({ note_id: "note-1" })],
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Team call");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    const filter = await screen.findByRole("group", { name: "Filter options" });
    expect(filter.textContent).toContain("Also in an app1");
    expect(filter.textContent).toContain("Has a reminder1");
    expect(screen.getByText("Tags attached to an app float only while that app is in front.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Also in an app" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Errand" })).toBeNull());
    expect(screen.getByRole("article", { name: "Team call" })).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Has a reminder" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Team call" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /clear the filter/i }));
    expect(await screen.findByRole("article", { name: "Errand" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Team call" })).toBeTruthy();
  });

  it("ticking a tag shows only the cards that carry it", async () => {
    const home: Tag = { id: "t-home", name: "home", color: "#abcdef", kind: "manual" };
    const work: Tag = { id: "t-work", name: "work", color: "#abcdef", kind: "manual" };
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes: [focusNote(), focusNote({ id: "note-2", title: "Team call" })] }),
        listTags: async () => [work, home],
        listNoteTags: async () => [{ note_id: "note-2", tag_id: "t-work" }],
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Team call");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    // A–Z.
    const boxes = (await screen.findAllByRole("checkbox")).map((box) => box.closest("label")?.textContent);
    expect(boxes.slice(2)).toEqual(["#home", "#work"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /work/ }));

    await waitFor(() => expect(screen.queryByRole("article", { name: "Errand" })).toBeNull());
    expect(screen.getByRole("article", { name: "Team call" })).toBeTruthy();
  });

  // ---- F1.4 s3: the Focused board ----

  it("puts the glass alone on a screen that does not hold the board", async () => {
    __setPlatform(focusPlatform({ focusNotes: async () => boardResponse({ board: false, bar: false, notes: [] }) }));
    render(<FocusView monitor={1} />);

    await screen.findByTestId("focus-backdrop");
    expect(screen.queryByRole("toolbar", { name: "Focus mode" })).toBeNull();
  });

  // ---- focus mode on every screen ----

  it("with every screen on, another screen shows its own cards without the bar", async () => {
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ bar: false, all_screens: true, notes: [focusNote({ title: "Second" })] }),
      }),
    );
    render(<FocusView monitor={1} />);

    expect(await screen.findByRole("article", { name: "Second" })).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: "Focus mode" })).toBeNull();
  });

  it("takes a card dropped from another screen, where the pointer let go", async () => {
    let arrive: ((ghost: import("../types").BoardGhost) => void) | null = null;
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ bar: false, all_screens: true, notes: [] }),
        moveBoardCard,
        onBoardCardArrived: async (handler) => {
          arrive = handler;
          return () => {};
        },
      }),
    );
    render(<FocusView monitor={1} />);
    await screen.findByTestId("focus-backdrop");
    await waitFor(() => expect(arrive).not.toBeNull());

    // Held 20, 30 into the card; let go at 500, 400 on this screen.
    act(() => arrive!({ noteId: "far", x: 500, y: 400, grabX: 20, grabY: 30, width: 232, height: 148 }));
    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(1, "far", 480, 370, null, null));

    // Let go with half of it past the edge: whole on this screen.
    act(() => arrive!({ noteId: "far", x: 5, y: 400, grabX: 200, grabY: 30, width: 232, height: 148 }));
    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(1, "far", 0, 370, null, null));
  });

  it("draws the card another screen is dragging, where the pointer has it", async () => {
    let hover: ((ghost: import("../types").BoardGhost | null) => void) | null = null;
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ bar: false, all_screens: true, notes: [] }),
        onBoardGhost: async (handler) => {
          hover = handler;
          return () => {};
        },
      }),
    );
    render(<FocusView monitor={1} />);
    await waitFor(() => expect(hover).not.toBeNull());

    // Still over the other screen: the pointer is 30 px short of this one.
    const face = { note: focusNote({ id: "far", title: "On its way" }), tags: [] };
    act(() => hover!({ noteId: "far", x: -30, y: 400, grabX: 20, grabY: 30, width: 232, height: 148, face }));
    const drawn = document.querySelector<HTMLElement>("[data-board-ghost]");
    expect(drawn?.textContent).toContain("On its way");
    expect([drawn?.style.left, drawn?.style.top]).toEqual(["-50px", "370px"]);

    act(() => hover!(null));
    expect(document.querySelector("[data-board-ghost]")).toBeNull();
  });

  it("a card passes a side that leads to another screen, and is whole again when let go here", async () => {
    const boardDragHover = vi.fn<(monitor: number, ghost: unknown) => Promise<undefined>>(async () => undefined);
    const moveBoardCard = vi.fn(async () => undefined);
    const others = [{ left: -1920, top: 0, right: 0, bottom: 1080 }];
    __setPlatform(focusPlatform({ focusNotes: async () => boardResponse({ all_screens: true, others }), boardDragHover, moveBoardCard }));
    render(<FocusView monitor={1} />);
    await screen.findByText("Errand");
    const box = await boardCard("Errand");

    // Held 100 in from its left at (100, 100): with the pointer at 20, 80 of it is on the next screen.
    fireEvent.pointerDown(box, { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 20, clientY: 300 });
    expect(box.style.left).toBe("-80px");
    await waitFor(() => expect(boardDragHover).toHaveBeenLastCalledWith(1, expect.objectContaining({ x: 20, y: 300, grabX: 100, grabY: 100 })));
    // The board stays: this side is a way through, not an edge to scroll at.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(document.querySelector<HTMLElement>("[data-board-canvas]")?.style.transform).toBe("translate(0px, 0px) scale(1)");

    fireEvent.pointerUp(box, { pointerId: 1, clientX: 20, clientY: 300 });
    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(1, "note-1", 0, 200, null, null));
    await waitFor(() => expect(boardDragHover).toHaveBeenLastCalledWith(1, null));
  });

  it("a card dragged off the window goes to the screen under the pointer", async () => {
    const boardDragHover = vi.fn(async () => undefined);
    const boardDragDrop = vi.fn(async () => true);
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ all_screens: true }),
        boardDragHover,
        boardDragDrop,
        moveBoardCard,
      }),
    );
    render(<FocusView monitor={0} />);
    const card = await screen.findByRole("article", { name: "Errand" });
    const box = card.closest("[data-board-card]") as HTMLElement;

    fireEvent.pointerDown(box, { button: 0, pointerId: 1, clientX: 120, clientY: 110 });
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(box, { pointerId: 1, clientX: window.innerWidth + 80, clientY: 300 });
    await waitFor(() => expect(boardDragHover).toHaveBeenCalled());
    expect(box.dataset.leaving).toBe("true");

    fireEvent.pointerUp(box, { pointerId: 1, clientX: window.innerWidth + 80, clientY: 300 });
    await waitFor(() => expect(boardDragDrop).toHaveBeenCalledWith(0, expect.objectContaining({ noteId: "note-1" })));
    expect(moveBoardCard).not.toHaveBeenCalled();
  });

  it("the place chip lists the places and switches the board to one", async () => {
    const setFocusPlace = vi.fn(async (next: string) => void next);
    let place = "desktop";
    __setPlatform(
      focusPlatform({
        setFocusPlace: async (next: string) => {
          place = next;
          await setFocusPlace(next);
        },
        focusNotes: async () =>
          boardResponse({
            place,
            place_label: place === "desktop" ? "Desktop" : "Code",
            places: [
              { place: "desktop", label: "Desktop", icon: null, count: 1 },
              { place: "app:code.exe", label: "Code", icon: null, count: 2 },
            ],
          }),
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.click(await screen.findByRole("button", { name: /place: desktop/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Code/ }));

    await waitFor(() => expect(setFocusPlace).toHaveBeenCalledWith("app:code.exe"));
    expect(await screen.findByRole("button", { name: /place: code/i })).toBeTruthy();
  });

  it("New note opens the full New note form; on an app's board Save attaches it to the app, switch off", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(
      focusPlatform({
        createNote,
        updateNote,
        focusNotes: async () => boardResponse({ place: "app:code.exe", place_label: "Code" }),
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.click(await screen.findByRole("button", { name: /new note attached to code/i }));
    expect(await screen.findByRole("dialog", { name: "New note" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Quick note" })).toBeNull();
    expect(screen.getByRole("radio", { name: /simple/i })).toBeTruthy();
    expect(useOverlay.getState().addDraft?.on_desktop).toBe(false);

    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Ship it" } });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() =>
      expect(updateNote).toHaveBeenCalledWith({
        id: "new-note",
        attach: { platform: "windows", target: "code.exe", label: "Code" },
      }),
    );
    expect(createNote.mock.calls[0]?.[0]).toMatchObject({ kind: "simple", title: "Ship it", on_desktop: false });
  });

  it("Ctrl Shift Alt N while the board is open opens the board's own New note", async () => {
    let request: (() => void) | null = null;
    __setPlatform(
      focusPlatform({
        onNewNoteRequested: async (handler: () => void) => {
          request = handler;
          return () => {};
        },
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    await waitFor(() => expect(request).not.toBeNull());
    act(() => request?.());
    expect(await screen.findByRole("dialog", { name: "New note" })).toBeTruthy();
    expect(useOverlay.getState().addDraft?.on_desktop).toBe(true);
  });

  it("on the Desktop board the form starts with Show on desktop on, and Save attaches nothing", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(focusPlatform({ createNote, updateNote }));
    render(<FocusView monitor={0} />);

    fireEvent.click(await screen.findByRole("button", { name: /new note on the desktop/i }));
    await screen.findByRole("dialog", { name: "New note" });
    expect(useOverlay.getState().addDraft?.on_desktop).toBe(true);
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Milk" } });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));

    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(createNote.mock.calls[0]?.[0]).toMatchObject({ title: "Milk", on_desktop: true });
    expect(updateNote).not.toHaveBeenCalledWith(expect.objectContaining({ attach: expect.anything() }));
  });

  it("the board's New note can be Complex; nothing is saved until Save", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    __setPlatform(focusPlatform({ createNote }));
    render(<FocusView monitor={0} />);

    fireEvent.click(await screen.findByRole("button", { name: /new note on the desktop/i }));
    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.click(screen.getByRole("radio", { name: /complex/i }));
    await waitFor(() => expect(useOverlay.getState().addDraft?.kind).toBe("complex"));
    expect(createNote).not.toHaveBeenCalled();
  });

  it("Esc closes the New note form and the board stays", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus }));
    render(<FocusView monitor={0} />);

    fireEvent.click(await screen.findByRole("button", { name: /new note on the desktop/i }));
    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New note" })).toBeNull());
    expect(exitFocus).not.toHaveBeenCalled();
    expect(screen.getByRole("toolbar", { name: "Focus mode" })).toBeTruthy();
  });

  it("dragging a card saves its spot on this board, not the note's square", async () => {
    const moveBoardCard = vi.fn(async () => undefined);
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(focusPlatform({ moveBoardCard, updateNote }));
    render(<FocusView monitor={0} />);

    const card = await boardCard("Errand");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 70, clientY: 50 });

    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(0, "note-1", 160, 140, null, null));
    expect(updateNote).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a card attached to an app carries its Also in chip", async () => {
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes: [{ ...focusNote(), also_in: "Code" }] }),
      }),
    );
    render(<FocusView monitor={0} />);

    expect(await screen.findByText("Also in Code")).toBeTruthy();
  });

  it("Tidy lines the board up into columns by first tag, saved at once, with headers and its toast", async () => {
    const setBoardLayout = vi.fn(async () => undefined);
    const work: Tag = { id: "t-work", name: "work", color: "#abcdef", kind: "manual" };
    const design: Tag = { id: "t-design", name: "design", color: "#abcdef", kind: "manual" };
    __setPlatform(
      focusPlatform({
        focusNotes: async () =>
          boardResponse({
            notes: [
              focusNote(),
              { ...focusNote({ id: "note-2", title: "Team call" }), placed: false },
              focusNote({ id: "note-3", title: "Colours" }),
            ],
          }),
        listTags: async () => [work, design],
        listNoteTags: async () => [
          { note_id: "note-2", tag_id: "t-work" },
          { note_id: "note-2", tag_id: "t-design" },
          { note_id: "note-3", tag_id: "t-work" },
        ],
        setBoardLayout,
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Team call");
    const tidy = screen.getByRole("button", { name: /tidy/i });
    expect(tidy.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(tidy);

    // Team call goes under #design (its first tag A–Z), Colours under #work,
    // Errand (no tag) in Other desktop notes; 240 × 150, as drawn.
    await waitFor(() =>
      expect(setBoardLayout).toHaveBeenCalledWith(
        0,
        [
          { noteId: "note-2", x: 68, y: 148, width: 240, height: 150 },
          { noteId: "note-3", x: 368, y: 148, width: 240, height: 150 },
          { noteId: "note-1", x: 668, y: 148, width: 240, height: 150 },
        ],
        [],
      ),
    );
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Tidied 3 notes into 3 groups by tag");
    expect(document.querySelector(".focus-tidy-head")?.textContent).toBe("#design · 1");
    expect(screen.getByText("Other desktop notes")).toBeTruthy();
    expect(tidy.getAttribute("aria-pressed")).toBe("true");
    expect((await boardCard("Errand")).style.transform).toBe("");
  });

  it("Undo puts every card back: its spot, or the row for a card that had none", async () => {
    const setBoardLayout = vi.fn(async () => undefined);
    __setPlatform(
      focusPlatform({
        focusNotes: async () =>
          boardResponse({
            notes: [focusNote(), { ...focusNote({ id: "note-2", title: "Team call" }), placed: false }],
          }),
        setBoardLayout,
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Team call");
    fireEvent.click(screen.getByRole("button", { name: /tidy/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(setBoardLayout).toHaveBeenLastCalledWith(
        0,
        [{ noteId: "note-1", x: 100, y: 100, width: 232, height: 148 }],
        ["note-2"],
      ),
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.queryByText("Other desktop notes")).toBeNull();
  });

  it("moving a card after Tidy ends its Undo and its columns", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /tidy/i }));
    await screen.findByRole("button", { name: "Undo" });

    const card = await boardCard("Errand");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 70, clientY: 50 });

    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
    expect(screen.queryByText("Other desktop notes")).toBeNull();
  });

  it("the quick actions show while the pointer is on a card with a reminder", async () => {
    __setPlatform(focusPlatform({ listUpcomingReminders: async () => [reminder()] }));
    render(<FocusView monitor={0} />);

    const card = await boardCard("Errand");
    expect(screen.queryByRole("button", { name: /snooze errand 1h/i })).toBeNull();
    fireEvent.pointerEnter(card);
    expect(await screen.findByRole("button", { name: /snooze errand 1h/i })).toBeTruthy();
    fireEvent.pointerLeave(card);
    await waitFor(() => expect(screen.queryByRole("button", { name: /snooze errand 1h/i })).toBeNull());
  });
  // ---- F1.4 s4: the board as a canvas ----

  it("Ctrl+wheel zooms the board, the readout shows it, and Reset goes back to 100 %", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    const canvas = document.querySelector<HTMLElement>("[data-board-canvas]");
    expect(canvas?.style.transform).toBe("translate(0px, 0px) scale(1)");
    expect(screen.getByRole("group", { name: "Board view" }).textContent).toContain("100 %");

    fireEvent.wheel(screen.getByTestId("focus-backdrop"), { deltaY: 200, ctrlKey: true, clientX: 0, clientY: 0 });
    // exp(-0.4) ≈ 67 %, around the pointer at the origin.
    await waitFor(() => expect(canvas?.style.transform).toMatch(/scale\(0\.67/));
    expect(screen.getByRole("group", { name: "Board view" }).textContent).toContain("67 %");

    fireEvent.click(screen.getByRole("button", { name: /reset the view/i }));
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(0px, 0px) scale(1)"));
    expect(screen.getByRole("button", { name: /reset the view/i }).getAttribute("aria-disabled")).toBe("true");
  });

  it("the wheel pans, Shift+wheel sideways, and Ctrl 0 comes home", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    const canvas = document.querySelector<HTMLElement>("[data-board-canvas]");
    fireEvent.wheel(screen.getByTestId("focus-backdrop"), { deltaY: 120 });
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(0px, -120px) scale(1)"));
    fireEvent.wheel(screen.getByTestId("focus-backdrop"), { deltaY: 50, shiftKey: true });
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(-50px, -120px) scale(1)"));

    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(0px, 0px) scale(1)"));
  });

  it("the middle button pans the board, from the glass or a card; a left drag on the glass does not", async () => {
    const exitFocus = vi.fn(async () => undefined);
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus, moveBoardCard }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    await new Promise((resolve) => setTimeout(resolve, 550));
    const glass = screen.getByTestId("focus-backdrop");
    const canvas = document.querySelector<HTMLElement>("[data-board-canvas]");

    // Left on the glass: no pan.
    fireEvent.pointerDown(glass, { pointerId: 2, button: 0, clientX: 900, clientY: 600 });
    fireEvent.pointerMove(glass, { pointerId: 2, clientX: 860, clientY: 560 });
    fireEvent.pointerUp(glass, { pointerId: 2, button: 0, clientX: 860, clientY: 560 });
    expect(canvas?.style.transform).toBe("translate(0px, 0px) scale(1)");

    // Middle on the glass.
    fireEvent.pointerDown(glass, { pointerId: 3, button: 1, clientX: 900, clientY: 600 });
    fireEvent.pointerMove(glass, { pointerId: 3, clientX: 860, clientY: 560 });
    fireEvent.pointerUp(glass, { pointerId: 3, button: 1, clientX: 860, clientY: 560 });
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(-40px, -40px) scale(1)"));

    // Middle on a card pans too, and does not move the card.
    const card = await boardCard("Errand");
    fireEvent.pointerDown(card, { pointerId: 4, button: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(glass, { pointerId: 4, clientX: 190, clientY: 180 });
    fireEvent.pointerUp(glass, { pointerId: 4, button: 1, clientX: 190, clientY: 180 });
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(-50px, -60px) scale(1)"));
    expect(moveBoardCard).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(exitFocus).not.toHaveBeenCalled();
  });

  it("a card dragged on a zoomed board moves by the pointer's distance in board px", async () => {
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ moveBoardCard }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    const canvas = document.querySelector<HTMLElement>("[data-board-canvas]");
    await waitFor(() => expect(canvas?.style.transform).toMatch(/scale\(0\.90909/));
    const zoom = 1 / 1.1;

    const card = await boardCard("Errand");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 10 + 50 * zoom, clientY: 10 + 20 * zoom });
    fireEvent.pointerUp(card, { pointerId: 1 });

    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(0, "note-1", 150, 120, null, null));
  });

  // ---- a trackpad on the board ----

  /** The board's zoom and pan, off the canvas. */
  function boardView() {
    const transform = document.querySelector<HTMLElement>("[data-board-canvas]")?.style.transform ?? "";
    const [x, y, zoom] = (transform.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    return { x: x ?? NaN, y: y ?? NaN, zoom: zoom ?? NaN };
  }

  it("a pinch keeps the board under the fingers; Ctrl held on a wheel still takes small steps", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);
    await screen.findByText("Errand");
    const glass = screen.getByTestId("focus-backdrop");

    // Fingers 1.25 times as far apart, in four events: 100 × ln(1.25) in all.
    for (let i = 0; i < 4; i++) fireEvent.wheel(glass, { deltaY: -25 * Math.log(1.25), ctrlKey: true, clientX: 400, clientY: 300 });
    await waitFor(() => expect(boardView().zoom).toBeCloseTo(1.25));
    // The board point under the pointer has not moved.
    expect((400 - boardView().x) / 1.25).toBeCloseTo(400);

    // Ctrl really down: a fine wheel's step is a fifth of that.
    fireEvent.keyDown(window, { key: "Control", ctrlKey: true });
    fireEvent.wheel(glass, { deltaY: -10, ctrlKey: true, clientX: 400, clientY: 300 });
    await waitFor(() => expect(boardView().zoom).toBeCloseTo(1.25 * Math.exp(0.02)));
  });

  it("the zoom bar steps, and Fit shows every note, further out than 50 % if it must", async () => {
    const far = { ...focusNote({ id: "far", title: "far" }), card: { x: 6000, y: 300, width: 224, height: 176 } };
    __setPlatform(focusPlatform({ focusNotes: async () => boardResponse({ notes: [focusNote(), far] }) }));
    render(<FocusView monitor={0} />);
    await screen.findByText("far");

    fireEvent.click(screen.getByRole("button", { name: /reset the view/i }));
    await waitFor(() => expect(boardView()).toEqual({ x: 0, y: 0, zoom: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(boardView().zoom).toBe(1.1));
    // Two quick presses are two steps.
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    await waitFor(() => expect(boardView().zoom).toBe(0.9));

    fireEvent.click(screen.getByRole("button", { name: /^fit/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Zoom out" }).getAttribute("aria-disabled")).toBe("true"));
    const { x, zoom } = boardView();
    expect(zoom).toBeLessThan(0.5);
    expect(x + 100 * zoom).toBeGreaterThanOrEqual(0);
    expect(x + 6224 * zoom).toBeLessThanOrEqual(1920);
  });

  it("Space and a drag move the board, from a card too, and neither opens the note nor closes the board", async () => {
    const exitFocus = vi.fn(async () => undefined);
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus, moveBoardCard }));
    render(<FocusView monitor={0} />);
    await screen.findByText("Errand");
    await new Promise((resolve) => setTimeout(resolve, 550));
    const glass = screen.getByTestId("focus-backdrop");
    const card = await boardCard("Errand");

    fireEvent.keyDown(document.body, { key: " " });
    expect(glass.className).toContain("focus-grab");
    fireEvent.pointerDown(card, { pointerId: 5, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(glass, { pointerId: 5, clientX: 170, clientY: 150 });
    fireEvent.pointerUp(glass, { pointerId: 5, button: 0, clientX: 170, clientY: 150 });
    fireEvent.click(glass);
    expect(boardView()).toEqual({ x: -30, y: -50, zoom: 1 });

    // A press with Space held but no drag does nothing either.
    await new Promise((resolve) => setTimeout(resolve, 450));
    fireEvent.pointerDown(glass, { pointerId: 6, button: 0, clientX: 900, clientY: 600 });
    fireEvent.pointerUp(glass, { pointerId: 6, button: 0, clientX: 900, clientY: 600 });
    fireEvent.click(glass);
    // It keeps its Space from the button that has the keyboard (false: prevented).
    expect(fireEvent.keyUp(document.body, { key: " " })).toBe(false);
    expect(glass.className).not.toContain("focus-grab");
    expect(moveBoardCard).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(exitFocus).not.toHaveBeenCalled();

    // Let go, a click on the glass closes as ever.
    fireEvent.pointerDown(glass, { pointerId: 7, button: 0 });
    fireEvent.pointerUp(glass, { pointerId: 7, button: 0 });
    fireEvent.click(glass);
    await waitFor(() => expect(exitFocus).toHaveBeenCalled());
  });

  it("a tap right after a scroll does not close the board; one a moment later does", async () => {
    const exitFocus = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ exitFocus }));
    render(<FocusView monitor={0} />);
    await screen.findByText("Errand");
    await new Promise((resolve) => setTimeout(resolve, 550));
    const glass = screen.getByTestId("focus-backdrop");

    fireEvent.wheel(glass, { deltaY: 12 });
    fireEvent.click(glass);
    expect(exitFocus).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 450));
    fireEvent.click(glass);
    await waitFor(() => expect(exitFocus).toHaveBeenCalled());
  });

  it("a card held at the edge takes the board along, and is saved where it is let go", async () => {
    const moveBoardCard = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
    __setPlatform(focusPlatform({ moveBoardCard }));
    render(<FocusView monitor={0} />);
    await screen.findByText("Errand");
    const card = await boardCard("Errand");

    // 100 in from the card's left at (100, 100), to the screen's right edge.
    fireEvent.pointerDown(card, { pointerId: 8, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(card, { pointerId: 8, clientX: 1919, clientY: 500 });
    await waitFor(() => expect(boardView().x).toBeLessThan(-100));
    // Back in: the board stops, and the card is still under the pointer.
    fireEvent.pointerMove(card, { pointerId: 8, clientX: 900, clientY: 500 });
    const { x } = boardView();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(boardView().x).toBe(x);
    // Two fingers move it along too.
    fireEvent.wheel(card, { deltaX: 40, deltaY: 0 });
    const held = boardView().x;
    expect(held).toBeCloseTo(x - 40);
    fireEvent.pointerUp(card, { pointerId: 8 });
    await waitFor(() => expect(moveBoardCard).toHaveBeenCalled());
    expect(moveBoardCard.mock.calls[0]?.slice(2, 4)).toEqual([Math.round(900 - held - 100), 400]);
  });

  // ---- the overlay, Focused ----

  it("reloads its cards and tags when a note changes elsewhere", async () => {
    let changed: (() => void) | null = null;
    let calls = 0;
    const listTags = vi.fn(async () => [] as Tag[]);
    __setPlatform(
      focusPlatform({
        onBoardChanged: async (handler) => {
          changed = handler;
          return () => {};
        },
        focusNotes: async () => {
          calls += 1;
          return boardResponse({
            notes: calls === 1 ? [focusNote()] : [focusNote(), focusNote({ id: "note-2", title: "Arrived" })],
          });
        },
        listTags,
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    await waitFor(() => expect(changed).not.toBeNull());
    const tagLoads = listTags.mock.calls.length;
    await act(async () => changed?.());
    expect(await screen.findByText("Arrived")).toBeTruthy();
    expect(listTags.mock.calls.length).toBeGreaterThan(tagLoads);
  });

  it("a card whose spot doesn't save goes back where it was and says so", async () => {
    const moveBoardCard = vi.fn(async () => {
      throw new Error("note note-1 is not on this board");
    });
    __setPlatform(focusPlatform({ moveBoardCard }));
    render(<FocusView monitor={0} />);

    const card = await boardCard("Errand");
    fireEvent.pointerDown(card, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 70, clientY: 50 });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 70, clientY: 50 });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("couldn't save where that card went");
    await waitFor(async () => expect((await boardCard("Errand")).style.left).toBe("100px"));
  });

  it("a Tidy that doesn't save moves nothing and says so", async () => {
    const setBoardLayout = vi.fn(async () => {
      throw new Error("refused");
    });
    __setPlatform(focusPlatform({ setBoardLayout }));
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /tidy/i }));

    expect((await screen.findByRole("alert")).textContent).toContain("couldn't tidy");
    expect(document.querySelector(".focus-tidy-head")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Hide notes says what the ✕ does, in words and in a tooltip the keyboard sees too", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    const hide = await screen.findByRole("button", { name: "Hide notes" });
    expect(hide.textContent).toBe("Hide notes");
    expect(hide.getAttribute("title")).toBeNull();
    const tip = document.getElementById(hide.getAttribute("aria-describedby") ?? "");
    expect(tip?.getAttribute("role")).toBe("tooltip");
    expect(tip?.textContent).toBe("Leaves focus mode and hides the desktop notes. The Drawer shows them again.");
  });

  it("a card is at full strength on the board, whatever its fade on the desktop", async () => {
    __setPlatform(
      focusPlatform({ focusNotes: async () => boardResponse({ notes: [focusNote({ title: "Faded", opacity: 0.4 })] }) }),
    );
    render(<FocusView monitor={0} />);

    const article = await screen.findByRole("article", { name: "Faded" });
    expect(article.style.opacity).toBe("");
  });

  it("a card's controls take their focus ring in the paper's ink", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    const card = await boardCard("Errand");
    expect(card.style.getPropertyValue("--card-ink")).toBe(paperInk("#FFF4B8"));
  });

  it("the arrow keys move a focused card 8 px, Shift 40, saved as a drag is", async () => {
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(focusPlatform({ moveBoardCard }));
    render(<FocusView monitor={0} />);

    const open = await screen.findByRole("button", { name: "Open Errand" });
    expect(document.getElementById(open.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/arrow keys move/i);
    fireEvent.keyDown(open, { key: "ArrowRight" });
    await waitFor(() => expect(moveBoardCard).toHaveBeenLastCalledWith(0, "note-1", 108, 100, null, null));
    fireEvent.keyDown(open, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(moveBoardCard).toHaveBeenLastCalledWith(0, "note-1", 108, 140, null, null));
  });

  it("the Places menu takes the arrow keys, Home and End, first letters, and Esc back to the chip", async () => {
    __setPlatform(
      focusPlatform({
        focusNotes: async () =>
          boardResponse({
            place: "app:code.exe",
            place_label: "Code",
            places: [
              { place: "desktop", label: "Desktop", icon: null, count: 1 },
              { place: "app:code.exe", label: "Code", icon: null, count: 2 },
              { place: "app:winword.exe", label: "Word", icon: null, count: 3 },
            ],
          }),
      }),
    );
    render(<FocusView monitor={0} />);

    const chip = await screen.findByRole("button", { name: /place: code/i });
    fireEvent.click(chip);
    const item = (name: RegExp) => screen.getByRole("menuitemradio", { name });
    await waitFor(() => expect(document.activeElement).toBe(item(/^Code/)));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item(/^Word/));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(document.activeElement).toBe(item(/^Desktop/));
    fireEvent.keyDown(document.activeElement as Element, { key: "End" });
    expect(document.activeElement).toBe(item(/^Word/));
    fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
    expect(document.activeElement).toBe(item(/^Desktop/));
    fireEvent.keyDown(document.activeElement as Element, { key: "w" });
    expect(document.activeElement).toBe(item(/^Word/));
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it("on a narrow screen the bar's buttons drop their words, and Hide notes keeps its", async () => {
    __setPlatform(focusPlatform({ focusNotes: async () => boardResponse({ monitor: { x: 0, y: 0, width: 1920, height: 1080 }, scale: 1.5 }) }));
    render(<FocusView monitor={0} />);

    const newNote = await screen.findByRole("button", { name: "New note on the desktop" });
    expect(newNote.textContent).toBe("");
    expect(screen.getByRole("button", { name: "Filter notes" }).textContent).toBe("");
    expect(screen.getByRole("button", { name: /^tidy/i }).textContent).toBe("");
    expect(screen.getByRole("button", { name: "Hide notes" }).textContent).toBe("Hide notes");
    expect(screen.getByLabelText("Search notes").getAttribute("placeholder")).toBe("Search or create");
  });

  it("Tidy wraps a long column after the rows that fit the screen", async () => {
    const setBoardLayout = vi.fn(async () => undefined);
    const work: Tag = { id: "t-work", name: "work", color: "#abcdef", kind: "manual" };
    const ids = Array.from({ length: 9 }, (_, i) => `n${i}`);
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes: ids.map((id) => focusNote({ id, title: id })) }),
        listTags: async () => [work],
        listNoteTags: async () => ids.map((id) => ({ note_id: id, tag_id: "t-work" })),
        setBoardLayout,
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("n8");
    fireEvent.click(screen.getByRole("button", { name: /tidy/i }));

    await waitFor(() => expect(setBoardLayout).toHaveBeenCalled());
    const spots = (setBoardLayout.mock.calls[0] as unknown as [number, { noteId: string; x: number; y: number }[]])[1];
    expect(spots[6]).toMatchObject({ noteId: "n6", x: 68, y: 148 + 6 * 164 });
    expect(spots[7]).toMatchObject({ noteId: "n7", x: 368, y: 148 });
    expect(document.querySelectorAll(".focus-tidy-head")).toHaveLength(1);
  });

  it("search lists every match not on this board, and the Tab hint only with the create row", async () => {
    const elsewhere = Array.from({ length: 6 }, (_, i) => note({ id: `far-${i}`, title: `Printer ${i}`, body_md: "" }));
    __setPlatform(
      focusPlatform({
        search: async () => [
          { note: note({ title: "Errand printer" }), rank: 1, snippet: "" },
          ...elsewhere.map((n) => ({ note: n, rank: 1, snippet: "" })),
        ],
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.change(await screen.findByLabelText("Search notes"), { target: { value: "printer" } });
    expect(await screen.findByText(/Not on this board · 6/i)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^add printer \d here/i })).toHaveLength(6);
    expect(screen.queryByText(/Tab changes the colour/)).toBeNull();
  });

  it("Attach to… never offers Pinlo itself", async () => {
    const tag: Tag = { id: "tag-1", name: "Work", color: "#abcdef", kind: "manual" };
    useForeground.setState({ seen: [{ target: "pinlo-desktop.exe", label: "Pinlo" }] });
    __setPlatform(
      focusPlatform({
        listTags: async () => [tag],
        focusNotes: async () => boardResponse({ foreground_app: "code.exe" }),
      }),
    );
    render(<FocusView monitor={0} />);

    await screen.findByText("Errand");
    fireEvent.click(screen.getByRole("button", { name: /filter notes/i }));
    fireEvent.click(await screen.findByRole("button", { name: /attach #work to an app/i }));
    expect(await screen.findByRole("menuitemradio", { name: /code/i })).toBeTruthy();
    expect(screen.queryByRole("menuitemradio", { name: /pinlo/i })).toBeNull();
  });

  it.each([
    { names: ["alpha", "beta", "gamma"], room: 150, label: "2 more tags", more: "+2" },
    { names: ["alpha", "beta"], room: 110, label: "1 more tag", more: "+1" },
  ])("a card's footer shows whole tag chips, then $more", async ({ names, room: rowRoom, label, more: moreText }) => {
    const tags: Tag[] = names.map((name) => ({ id: name, name, color: "#abcdef", kind: "manual" }));
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    const room = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset.tagChip !== undefined ? 60 : 0;
      },
    });
    Object.defineProperty(Element.prototype, "clientWidth", {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset?.cardChips !== undefined ? rowRoom : 0;
      },
    });
    try {
      __setPlatform(
        focusPlatform({
          listTags: async () => tags,
          listNoteTags: async () => tags.map((tag) => ({ note_id: "note-1", tag_id: tag.id })),
        }),
      );
      render(<FocusView monitor={0} />);

      const more = await screen.findByLabelText(label);
      expect(more.textContent).toBe(moreText);
      expect(screen.getByText("#alpha")).toBeTruthy();
      expect(screen.getByText("#beta").closest("[data-tag-chip]")?.getAttribute("hidden")).not.toBeNull();
    } finally {
      if (width) Object.defineProperty(HTMLElement.prototype, "offsetWidth", width);
      if (room) Object.defineProperty(Element.prototype, "clientWidth", room);
    }
  });

  it("the board opens zoomed out to hold its cards, at 75 % at most, and N more below pans to the rest", async () => {
    const low = (id: string, y: number) => ({ ...focusNote({ id, title: id }), card: { x: 68, y, width: 224, height: 176 } });
    __setPlatform(focusPlatform({ focusNotes: async () => boardResponse({ notes: [low("top", 108), low("far", 1600)] }) }));
    render(<FocusView monitor={0} />);

    await screen.findByText("far");
    const canvas = document.querySelector<HTMLElement>("[data-board-canvas]");
    await waitFor(() => expect(canvas?.style.transform).toBe("translate(0px, 0px) scale(0.75)"));
    const more = screen.getByRole("button", { name: "1 more below" });
    fireEvent.click(more);
    await waitFor(() => expect(screen.queryByRole("button", { name: /more below/ })).toBeNull());
    expect(canvas?.style.transform).not.toBe("translate(0px, 0px) scale(0.75)");
  });

  it("a card's title gets two lines", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);

    const article = await screen.findByRole("article", { name: "Errand" });
    const title = article.querySelector("h3");
    expect(title?.className).toContain("line-clamp-2");
    expect(title?.className).not.toContain("truncate");
  });

  it("Places shows each app's icon and how many notes each place holds", async () => {
    __setPlatform(
      focusPlatform({
        focusNotes: async () =>
          boardResponse({
            places: [
              { place: "desktop", label: "Desktop", icon: null, count: 1 },
              { place: "app:code.exe", label: "Visual Studio Code", icon: "data:image/png;base64,AA==", count: 4 },
            ],
          }),
      }),
    );
    render(<FocusView monitor={0} />);

    fireEvent.click(await screen.findByRole("button", { name: /place: desktop/i }));
    const code = screen.getByRole("menuitemradio", { name: "Visual Studio Code, 4 notes" });
    expect(code.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AA==");
    expect(screen.getByRole("menuitemradio", { name: "Desktop, 1 note" })).toBeTruthy();
  });

  it("an empty board says so, and how to put a note on it", async () => {
    __setPlatform(focusPlatform({ focusNotes: async () => boardResponse({ notes: [] }) }));
    render(<FocusView monitor={0} />);

    expect(await screen.findByText("Nothing on this board yet")).toBeTruthy();
    expect(screen.getByText("New note puts one here.")).toBeTruthy();
  });
});

/** The corner shortcut hints that are showing (components/ShortcutHint). */
function shownHints(): string[] {
  return [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent ?? "");
}

/** A shell holding a place and Filter's picks, as `surfaces.rs` does, over fixed notes. */
function pickingShell(overrides: Partial<PinloPlatform> = {}) {
  const attached = (id: string, title: string, target: string, label: string, extra: Partial<Note> = {}) => ({
    ...focusNote({ id, title, attached_platform: "windows", attached_target: target, attached_label: label, ...extra }),
    also_in: label,
    placed: false,
  });
  const all = [
    focusNote({ id: "kept", title: "Kept", on_desktop: true }),
    attached("coded", "Coded", "code.exe", "Code"),
    attached("review", "Review", "code.exe", "Code"),
    attached("letter", "Letter", "winword.exe", "Word"),
    attached("chat", "Chat", "slack.exe", "Slack"),
  ];
  const shell = { place: "desktop", picks: [] as string[] };
  const on = (item: FocusNote, place: string) =>
    place === "desktop" ? item.on_desktop : `app:${item.attached_target}` === place;
  const setBoardLayout = vi.fn(async () => undefined);
  const host = focusPlatform({
    setFocusPlace: async (next) => {
      shell.place = next;
      shell.picks = [];
    },
    pickFocusPlace: async (place, ticked) => {
      shell.picks = [...shell.picks.filter((other) => other !== place), ...(ticked ? [place] : [])];
    },
    focusNotes: async () =>
      boardResponse({
        ...shell,
        place_label: shell.place === "desktop" ? "Desktop" : "Slack",
        places: [
          { place: "desktop", label: "Desktop", icon: null, count: 1 },
          { place: "app:code.exe", label: "Code", icon: null, count: 2 },
          { place: "app:slack.exe", label: "Slack", icon: null, count: 1 },
          { place: "app:winword.exe", label: "Word", icon: null, count: 1 },
        ],
        notes: all.filter((item) =>
          shell.picks.length > 0 ? shell.picks.some((pick) => on(item, pick)) : item.on_desktop || on(item, shell.place),
        ),
      }),
    listTags: async () => [{ id: "t-urgent", name: "urgent", color: "#abcdef", kind: "manual" }],
    listNoteTags: async () => [
      { note_id: "coded", tag_id: "t-urgent" },
      { note_id: "letter", tag_id: "t-urgent" },
    ],
    listUpcomingReminders: async () => [reminder({ note_id: "letter" })],
    setBoardLayout,
    ...overrides,
  });
  return { shell, host, setBoardLayout };
}

describe("Filter's apps on the board", () => {
  const cards = () => screen.queryAllByRole("article").map((card) => card.getAttribute("aria-label"));
  const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
  const openFilter = () => fireEvent.click(screen.getByRole("button", { name: "Filter notes" }));

  it("shows the ticked apps' notes together, and the desktop's only when Desktop is ticked", async () => {
    const { host } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });

    openFilter();
    tick("Code");
    await waitFor(() => expect(cards()).toEqual(["Coded", "Review"]));
    tick("Word");
    await waitFor(() => expect(cards()).toEqual(["Coded", "Review", "Letter"]));
    expect(screen.getByRole("button", { name: "Place: Code + Word. Switch place" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Focus is on" }).textContent).toContain("Code + Word board · 3 notes");
    expect(screen.getByRole("button", { name: "Filter notes" }).getAttribute("aria-pressed")).toBe("true");

    tick("Desktop");
    await waitFor(() => expect(cards()).toEqual(["Kept", "Coded", "Review", "Letter"]));
    expect(screen.getByRole("button", { name: /^Place: Desktop \+ 2 more\./ })).toBeTruthy();

    // Unticked one by one, the last leaves the drop-down's board.
    for (const name of ["Desktop", "Word", "Code"]) {
      tick(name);
      await waitFor(() => expect(screen.getByRole<HTMLInputElement>("checkbox", { name }).checked).toBe(false));
    }
    expect(cards()).toEqual(["Kept"]);
    expect(screen.getByRole("button", { name: "Place: Desktop. Switch place" })).toBeTruthy();
  });

  it("works with the tag and reminder filters, and Clear resets them all", async () => {
    const { host, shell } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });

    openFilter();
    tick("Code");
    tick("Word");
    await waitFor(() => expect(cards()).toEqual(["Coded", "Review", "Letter"]));
    fireEvent.click(screen.getByRole("checkbox", { name: /urgent/ }));
    expect(cards()).toEqual(["Coded", "Letter"]);
    tick("Has a reminder");
    expect(cards()).toEqual(["Letter"]);

    fireEvent.click(screen.getByRole("button", { name: "Clear the filter" }));
    await waitFor(() => expect(cards()).toEqual(["Kept"]));
    expect(shell).toEqual({ place: "desktop", picks: [] });
    expect(screen.getAllByRole<HTMLInputElement>("checkbox").some((box) => box.checked)).toBe(false);
  });

  it("the drop-down still shows one place, letting go of what was ticked, even the place it was on", async () => {
    const { host, shell } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });
    const choose = (name: RegExp) => {
      fireEvent.click(screen.getByRole("button", { name: /^Place:/ }));
      fireEvent.click(screen.getByRole("menuitemradio", { name }));
    };

    openFilter();
    tick("Code");
    await waitFor(() => expect(cards()).toEqual(["Coded", "Review"]));
    // Nothing in the drop-down is current while Filter's apps are up.
    fireEvent.click(screen.getByRole("button", { name: /^Place:/ }));
    expect(screen.getAllByRole("menuitemradio").map((item) => item.getAttribute("aria-checked"))).toEqual(Array(4).fill("false"));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Desktop/ }));
    await waitFor(() => expect(cards()).toEqual(["Kept"]));

    openFilter();
    tick("Code");
    await waitFor(() => expect(cards()).toEqual(["Coded", "Review"]));
    choose(/^Slack/);
    await waitFor(() => expect(cards()).toEqual(["Kept", "Chat"]));
    expect(shell).toEqual({ place: "app:slack.exe", picks: [] });
  });

  it("with two or more ticked, Tidy makes a column for each app; with one, for each tag", async () => {
    const { host, setBoardLayout } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });
    const heads = () => [...document.querySelectorAll(".focus-tidy-head")].map((head) => head.textContent);

    openFilter();
    tick("Code");
    await waitFor(() => expect(cards()).toEqual(["Coded", "Review"]));
    fireEvent.click(screen.getByRole("button", { name: "Tidy: line the board up into columns by tag" }));
    await waitFor(() => expect(heads()).toEqual(["#urgent · 1", "Other desktop notes · 1"]));

    openFilter();
    tick("Desktop");
    await waitFor(() => expect(cards()).toEqual(["Kept", "Coded", "Review"]));
    // Another tick turns Tidy off, its cards back in their rows.
    expect(heads()).toEqual([]);
    expect(setBoardLayout).toHaveBeenLastCalledWith(0, [], ["coded", "review"]);
    tick("Word");
    await waitFor(() => expect(cards()).toHaveLength(4));
    const tidy = screen.getByRole("button", { name: "Tidy: line the board up into columns by app" });
    fireEvent.click(tidy);
    await waitFor(() => expect(heads()).toEqual(["Code · 2", "Word · 1", "Desktop · 1"]));
    expect(screen.getByRole("status").textContent).toContain("Tidied 4 notes into 3 groups by app");
    expect(setBoardLayout).toHaveBeenLastCalledWith(
      0,
      [
        { noteId: "coded", x: 68, y: 148, width: 240, height: 150 },
        { noteId: "review", x: 68, y: 312, width: 240, height: 150 },
        { noteId: "letter", x: 368, y: 148, width: 240, height: 150 },
        { noteId: "kept", x: 668, y: 148, width: 240, height: 150 },
      ],
      [],
    );
  });

  it("a new note goes to the drop-down's place if it is ticked, else to the first ticked, so it shows", async () => {
    const { host } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("button", { name: "New note on the desktop" });

    openFilter();
    tick("Word");
    await screen.findByRole("button", { name: "New note attached to Word" });
    tick("Code");
    await screen.findByRole("button", { name: "New note attached to Code" });
    tick("Desktop");
    await screen.findByRole("button", { name: "New note on the desktop" });
  });

  it("offers no apps where the host can't show several, or before any app has a note", async () => {
    const { host } = pickingShell();
    delete host.pickFocusPlace;
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });
    openFilter();
    expect(screen.queryByRole("group", { name: "Apps" })).toBeNull();
    cleanup();

    __setPlatform(focusPlatform({ pickFocusPlace: async () => undefined }));
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Errand" });
    openFilter();
    expect(screen.queryByRole("group", { name: "Apps" })).toBeNull();
  });
});

describe("Tidy's button turns it off again", () => {
  const tidyButton = () => screen.getByRole("button", { name: /^Tidy/ });
  const pressed = () => tidyButton().getAttribute("aria-pressed");

  it("puts every card back where it was, long after the toast's Undo is gone, and tidies again", async () => {
    let notes = [
      focusNote(),
      { ...focusNote({ id: "note-2", title: "Team call" }), placed: false },
      focusNote({ id: "note-3", title: "Gone since" }),
    ];
    let changed = () => {};
    const setBoardLayout = vi.fn(async () => undefined);
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes }),
        setBoardLayout,
        onBoardChanged: async (handler) => {
          changed = handler;
          return () => {};
        },
      }),
    );
    render(<FocusView monitor={0} />);
    await screen.findByText("Team call");
    expect(pressed()).toBe("false");

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(tidyButton());
      await screen.findByRole("button", { name: "Undo" });
      await act(async () => void vi.advanceTimersByTime(60_000));
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(pressed()).toBe("true");

    // A note that left the board meanwhile: the shell would refuse its spot.
    notes = notes.slice(0, 2);
    act(() => changed());
    await waitFor(() => expect(screen.queryByText("Gone since")).toBeNull());

    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("false"));
    expect(setBoardLayout).toHaveBeenLastCalledWith(
      0,
      [{ noteId: "note-1", x: 100, y: 100, width: 232, height: 148 }],
      ["note-2"],
    );
    expect(screen.queryByText("Other desktop notes")).toBeNull();

    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("true"));
    expect(setBoardLayout).toHaveBeenCalledTimes(3);
  });

  it("puts a card that was in the row back where it was dragged to, not in the row", async () => {
    const setBoardLayout = vi.fn(async () => undefined);
    const moveBoardCard = vi.fn(async () => undefined);
    __setPlatform(
      focusPlatform({
        focusNotes: async () => boardResponse({ notes: [{ ...focusNote({ title: "Errand" }), placed: false }] }),
        setBoardLayout,
        moveBoardCard,
      }),
    );
    render(<FocusView monitor={0} />);
    const card = (await screen.findByRole("article", { name: "Errand" })).closest("[data-board-card]") as HTMLElement;
    fireEvent.pointerDown(card, { button: 0, pointerId: 1, clientX: 110, clientY: 110 });
    fireEvent.pointerMove(card, { pointerId: 1, clientX: 150, clientY: 170 });
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 150, clientY: 170 });
    await waitFor(() => expect(moveBoardCard).toHaveBeenCalledWith(0, "note-1", 140, 160, null, null));

    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("true"));
    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("false"));
    expect(setBoardLayout).toHaveBeenLastCalledWith(
      0,
      [{ noteId: "note-1", x: 140, y: 160, width: 232, height: 148 }],
      [],
    );
  });

  it("puts every card of the ticked apps exactly back, the ones never moved too", async () => {
    const { host, setBoardLayout } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });
    fireEvent.click(screen.getByRole("button", { name: "Filter notes" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Code" }));
    await screen.findByRole("article", { name: "Coded" });
    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("true"));
    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("false"));
    const back = { x: 100, y: 100, width: 232, height: 148 };
    expect(setBoardLayout).toHaveBeenLastCalledWith(0, [{ noteId: "coded", ...back }, { noteId: "review", ...back }], []);
  });

  it("stays on for a board while another is looked at", async () => {
    const { host, setBoardLayout } = pickingShell();
    __setPlatform(host);
    render(<FocusView monitor={0} />);
    await screen.findByRole("article", { name: "Kept" });
    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Filter notes" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Code" }));
    await screen.findByRole("article", { name: "Coded" });
    expect(pressed()).toBe("false");
    expect(screen.queryByText("Other desktop notes")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear the filter" }));
    await screen.findByRole("article", { name: "Kept" });
    expect(pressed()).toBe("true");
    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("false"));
    expect(setBoardLayout).toHaveBeenLastCalledWith(0, [{ noteId: "kept", x: 100, y: 100, width: 232, height: 148 }], []);
  });

  it("stays on, and says so, when the cards couldn't be put back", async () => {
    let fail = false;
    __setPlatform(
      focusPlatform({
        setBoardLayout: async () => {
          if (fail) throw new Error("disk full");
        },
      }),
    );
    render(<FocusView monitor={0} />);
    await screen.findByText("Errand");
    fireEvent.click(tidyButton());
    await waitFor(() => expect(pressed()).toBe("true"));
    fail = true;
    fireEvent.click(tidyButton());
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't undo Tidy");
    expect(pressed()).toBe("true");
  });
});

describe("Focus mode's shortcut hints", () => {
  it("names the board's keys while the board has focus, and the search's while the field has", async () => {
    __setPlatform(focusPlatform());
    render(<FocusView monitor={0} />);
    await screen.findByText("Errand");
    expect(shownHints()).toEqual(["/ search · Space drag to move · Ctrl+0 reset zoom"]);
    const input = screen.getByLabelText("Search notes");
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "Water the plants" } });
    expect(await screen.findByText(/On this board · No match/i)).toBeTruthy();
    expect(shownHints()).toEqual(["Enter to create · Tab for paper · Esc to clear"]);
  });
});
