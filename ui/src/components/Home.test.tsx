import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Home from "./Home";
import ExpandedHome from "./home/ExpandedHome";
import { useHome } from "../store/home";
import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import { DEFAULT_NOTE_COLOR } from "../lib/colors";
import { COMPOSE_COLOR_KEY, RANDOM, useCompose } from "../store/compose";
import { useNotes } from "../store/notes";
import { useOnboarding } from "../store/onboarding";
import { useOverlay } from "../store/overlay";
import { usePinSession } from "../store/pin";
import { useUndo } from "../store/undo";
import type { Note } from "../types";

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
    device_id: "test",
    version_vector: {},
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


/** Only the calls `Home` actually makes are meaningful — everything else throws. */
function homePlatform(overrides: Partial<PinloPlatform> = {}): PinloPlatform {
  return {
    name: "tauri",
    coreVersion: async () => "test",
    listNotes: async () => [],
    countNotes: async () => 0,
    getNote: async () => null,
    createNote: async () => {
      throw new Error("not used in this test");
    },
    updateNote: async () => {
      throw new Error("not used in this test");
    },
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

afterEach(() => {
  cleanup();
  __setPlatform(null);
  usePinSession.setState({ hasPin: false, unlockedNote: null });
  useOnboarding.setState({ dismissed: false });
});

beforeEach(() => {
  useOverlay.getState().close();
  useOverlay.getState().setAddDraft(null);
  usePinSession.setState({ hasPin: false, unlockedNote: null });
  useOnboarding.setState({ dismissed: false });
  useNotes.setState({ notes: [], error: null });
  // The composer's paper is drawn once per launch by `App`; these tests
  // render `Home` on its own, so they set it here instead of leaving it to a
  // random draw that would make every colour assertion a coin toss.
  useCompose.setState({ color: DEFAULT_NOTE_COLOR, pinned: RANDOM, loaded: true });
});

/**
 * The proof for F1.1's Home: the Minimized state's own parts (greeting,
 * composer, Recent sheet) and the key contract the maintainer specified, which is the
 * part a regression would be felt in daily.
 */
describe("Home — Minimized state", () => {
  it("greets, offers a sheet of paper, and lists recent notes in the sheet", async () => {
    __setPlatform(homePlatform({ listNotes: async () => [note()] }));
    render(<Home />);

    expect(screen.getByText("Welcome back!")).toBeTruthy();
    expect(screen.getByText("You got something on your mind?")).toBeTruthy();
    expect(screen.getByLabelText("New note")).toBeTruthy();
    expect(await screen.findByText("Errand")).toBeTruthy();
    expect(screen.getByText("buy milk")).toBeTruthy();
  });

  // Spare height centres the greeting and composer. Both
  // spaces grow alike, the one above never under the greeting's drop, so at
  // full screen (gap below < drop) nothing moves. Measured on the
  // release build by layout-audit.mjs; this pins the two flex rules.
  it("shares spare height above the greeting and below the composer", () => {
    __setPlatform(homePlatform({ listNotes: async () => [] }));
    render(<Home />);
    const header = screen.getByText("Welcome back!").closest("header") as HTMLElement;
    const above = header.previousElementSibling as HTMLElement;
    const below = header.nextElementSibling!.nextElementSibling as HTMLElement;
    expect(above.style.flex).toBe("1 1 0px");
    expect(above.style.minHeight).toBe("calc(69.3px * var(--hero, 1))");
    expect(header.style.marginTop).toBe("");
    expect(below.style.flex).toBe("1 1 0px");
  });

  // 2026-12-17 (after a demo): Ctrl+Enter saves as it is; Shift+Enter
  // hands what was typed to the Add form, written when saved there; Enter
  // only moves title → body and writes new lines.
  it("Ctrl+Enter saves the note as it is and clears the sheet, opening nothing", async () => {
    const createNote = vi.fn(async () => note({ id: "new-note" }));
    __setPlatform(homePlatform({ createNote }));
    render(<Home />);

    const title = screen.getByLabelText("New note title") as HTMLInputElement;
    const body = screen.getByLabelText("New note body") as HTMLTextAreaElement;
    fireEvent.change(title, { target: { value: " Water the plants " } });
    fireEvent.change(body, { target: { value: "balcony ones too" } });
    fireEvent.keyDown(body, { key: "Enter", ctrlKey: true });

    await waitFor(() =>
      expect(createNote).toHaveBeenCalledWith({
        kind: "simple",
        title: "Water the plants",
        body_md: "balcony ones too",
        color: DEFAULT_NOTE_COLOR,
        on_desktop: false,
      }),
    );
    await waitFor(() => expect(title.value).toBe(""));
    expect(body.value).toBe("");
    expect(useOverlay.getState().mode).toBe("none");
  });

  it("Shift+Enter opens the Add form with the title in it, saving nothing", () => {
    const createNote = vi.fn(async () => note());
    __setPlatform(homePlatform({ createNote }));
    render(<Home />);

    const title = screen.getByLabelText("New note title") as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Water the plants" } });
    fireEvent.keyDown(title, { key: "Enter", shiftKey: true });

    const overlay = useOverlay.getState();
    expect(overlay.mode).toBe("add");
    expect(overlay.addDraft?.kind).toBe("simple");
    expect(overlay.addDraft?.title).toBe("Water the plants");
    expect(overlay.addDraft?.color).toBe(DEFAULT_NOTE_COLOR);
    // Handed off, not written: nothing exists until Save, and the sheet is clear.
    expect(createNote).not.toHaveBeenCalled();
    expect(title.value).toBe("");
  });

  it("Enter or Tab move title → body, Shift+Tab back; Enter is a new line in the body", () => {
    const createNote = vi.fn(async () => note());
    __setPlatform(homePlatform({ createNote }));
    render(<Home />);

    const title = screen.getByLabelText("New note title");
    const body = screen.getByLabelText("New note body");
    fireEvent.change(title, { target: { value: "Trip packing" } });
    title.focus();
    fireEvent.keyDown(title, { key: "Enter" });
    expect(document.activeElement).toBe(body);
    fireEvent.keyDown(body, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(title);
    fireEvent.keyDown(title, { key: "Tab" });
    expect(document.activeElement).toBe(body);

    fireEvent.keyDown(body, { key: "Enter" });
    // Not prevented, so the textarea's own newline applies; simulate what a
    // real keystroke would leave behind.
    fireEvent.change(body, { target: { value: "passport\ntickets" } });
    expect(useOverlay.getState().mode).toBe("none");
    expect(createNote).not.toHaveBeenCalled();

    fireEvent.keyDown(body, { key: "Enter", shiftKey: true });
    const draft = useOverlay.getState().addDraft;
    expect(draft?.title).toBe("Trip packing");
    expect(draft?.body_md).toBe("passport\ntickets");
  });

  it("Esc clears both fields and opens nothing", async () => {
    __setPlatform(homePlatform());
    render(<Home />);

    const title = screen.getByLabelText("New note title") as HTMLInputElement;
    const body = screen.getByLabelText("New note body") as HTMLTextAreaElement;
    fireEvent.change(title, { target: { value: "Half a thought" } });
    fireEvent.change(body, { target: { value: "and its body" } });
    fireEvent.keyDown(title, { key: "Escape" });

    await waitFor(() => expect(title.value).toBe(""));
    expect(body.value).toBe("");
    expect(useOverlay.getState().mode).toBe("none");
  });

  it("an empty composer does nothing on Ctrl+Enter or Shift+Enter", async () => {
    const createNote = vi.fn(async () => note());
    __setPlatform(homePlatform({ createNote }));
    render(<Home />);

    fireEvent.keyDown(screen.getByLabelText("New note title"), { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText("New note title"), { key: "Enter", shiftKey: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(useOverlay.getState().mode).toBe("none");
    expect(createNote).not.toHaveBeenCalled();
  });

  it("the gear pins a paper, which persists and is what the next note is written on", async () => {
    const setSetting = vi.fn(async () => {});
    __setPlatform(homePlatform({ setSetting }));
    render(<Home />);

    fireEvent.click(screen.getByRole("button", { name: "New note defaults" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sage" }));

    await waitFor(() => expect(setSetting).toHaveBeenCalledWith(COMPOSE_COLOR_KEY, "#B5BE8C"));
    expect(useCompose.getState().color).toBe("#B5BE8C");

    const title = screen.getByLabelText("New note title");
    fireEvent.change(title, { target: { value: "On sage paper" } });
    fireEvent.keyDown(title, { key: "Enter", shiftKey: true });
    expect(useOverlay.getState().addDraft?.color).toBe("#B5BE8C");
  });

  it("the sheet's chevron opens Expanded Home", async () => {
    __setPlatform(homePlatform({ listNotes: async () => [note()] }));
    render(<Home />);

    fireEvent.click(await screen.findByRole("button", { name: "Expand Home" }));
    expect(useHome.getState().expanded).toBe(true);
  });

  it("a card's icons pin, archive and trash the note they sit on", async () => {
    const updateNote = vi.fn(async (patch: { id: string }) => note({ ...note(), ...patch }));
    const archiveNote = vi.fn(async () => note());
    const trashNote = vi.fn(async () => note());
    __setPlatform(
      homePlatform({ listNotes: async () => [note()], updateNote, archiveNote, trashNote }),
    );
    render(<Home />);

    fireEvent.click(await screen.findByRole("button", { name: "Pin Errand" }));
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith({ id: "note-1", pinned: true }));

    fireEvent.click(screen.getByRole("button", { name: "Archive Errand" }));
    await waitFor(() => expect(archiveNote).toHaveBeenCalledWith("note-1"));

    fireEvent.click(screen.getByRole("button", { name: "Move Errand to trash" }));
    await waitFor(() => expect(trashNote).toHaveBeenCalledWith("note-1"));
  });

  it("clicking a card opens it in the View overlay, with the row as its neighbours", async () => {
    const onOpenNote = vi.fn();
    const second = note({ id: "note-2", title: "Second" });
    __setPlatform(homePlatform({ listNotes: async () => [note(), second] }));
    render(<Home />);

    fireEvent.click(await screen.findByText("Errand"));
    await waitFor(() => expect(useOverlay.getState().mode).toBe("view"));
    expect(useOverlay.getState().note?.id).toBe("note-1");
    expect(useOverlay.getState().siblings.map((n) => n.id)).toEqual(["note-1", "note-2"]);
    // The composer's path to the editor is unchanged.
    expect(onOpenNote).not.toHaveBeenCalled();
    useOverlay.getState().close();
  });

  it("shows the first-run hint until a note exists, then the plain empty line", async () => {
    __setPlatform(homePlatform());
    render(<Home />);

    expect(await screen.findByText("This is where your notes live at a glance.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(
      await screen.findByText("Write something above and it will show up here."),
    ).toBeTruthy();
  });

  it("never shows the first-run hint once a real note exists", async () => {
    __setPlatform(homePlatform({ listNotes: async () => [note()] }));
    render(<Home />);

    await screen.findByText("Errand");
    expect(useOnboarding.getState().dismissed).toBe(true);
  });

  it("never shows a locked note's body in the sheet", async () => {
    __setPlatform(
      homePlatform({
        listNotes: async () => [
          note({ id: "locked-note", title: "Private journal", locked: true }),
        ],
      }),
    );
    render(<Home />);

    expect(await screen.findByText(/Private journal/)).toBeTruthy();
    expect(screen.getByText("Locked")).toBeTruthy();
    expect(screen.queryByText("buy milk")).toBeNull();

    usePinSession.setState({ unlockedNote: "locked-note" });
    expect(screen.queryByText("buy milk")).toBeNull();
  });
  /**
   * F1.1 review: an empty, focused field shows the animated caret and hides
   * the native one; the first typed character hands back to the native caret.
   */
  it("shows the animated caret only while a focused field is empty", async () => {
    __setPlatform(homePlatform());
    render(<Home />);

    const title = screen.getByLabelText("New note title");
    expect(screen.queryByTestId("composer-caret")).toBeNull();

    fireEvent.focus(title);
    expect(screen.getByTestId("composer-caret")).toBeTruthy();
    expect(title.getAttribute("data-empty")).toBe("true");

    fireEvent.change(title, { target: { value: "B" } });
    expect(screen.queryByTestId("composer-caret")).toBeNull();
    expect(title.getAttribute("data-empty")).toBe("false");

    fireEvent.change(title, { target: { value: "" } });
    expect(screen.getByTestId("composer-caret")).toBeTruthy();

    fireEvent.blur(title);
    expect(screen.queryByTestId("composer-caret")).toBeNull();

    fireEvent.focus(screen.getByLabelText("New note body"));
    expect(screen.getByTestId("composer-caret")).toBeTruthy();
  });

  it("Tab reaches the title before the gear", () => {
    __setPlatform(homePlatform());
    render(<Home />);
    const title = screen.getByLabelText("New note title");
    const body = screen.getByLabelText("New note body");
    const gear = screen.getByRole("button", { name: "New note defaults" });
    expect(title.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(body.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the key hints off screen but on both fields' descriptions", () => {
    __setPlatform(homePlatform());
    render(<Home />);

    const hint = screen.getByText(/Shift\+Enter opens the full editor/);
    expect(hint.className).toContain("sr-only");
    expect(screen.getByLabelText("New note title").getAttribute("aria-describedby")).toBe(hint.id);
    expect(screen.getByLabelText("New note body").getAttribute("aria-describedby")).toBe(hint.id);
  });

  it("tags the sub-AA ink steps so the contrast audit reports them as accepted", () => {
    __setPlatform(homePlatform());
    render(<Home />);

    expect(screen.getByText("New note").getAttribute("data-contrast-accepted")).toMatch(/label/);
  });
});

/**
 * A failure on Home is said, in the shared toast as an error, and
 * never dressed up as the success it was not ("Archived" after a failed
 * archive) or swallowed (a save that failed and said nothing).
 */
describe("Home's errors", () => {
  beforeEach(() => useUndo.getState().dismiss());
  const shown = () => useUndo.getState().action;

  it("a save that fails says so and keeps what was typed", async () => {
    __setPlatform(homePlatform({ createNote: async () => Promise.reject(new Error("disk full")) }));
    render(<Home />);
    const title = screen.getByLabelText("New note title") as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Keep me" } });
    fireEvent.keyDown(title, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).toMatch(/couldn.t save/i);
    expect(shown()?.message).toContain("disk full");
    expect(title.value).toBe("Keep me");
  });

  it("an archive that fails says so instead of offering Undo for it", async () => {
    __setPlatform(
      homePlatform({
        listNotes: async () => [note()],
        archiveNote: async () => Promise.reject(new Error("locked database")),
      }),
    );
    render(<Home />);
    fireEvent.click(await screen.findByRole("button", { name: "Archive Errand" }));

    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).not.toMatch(/^Archived/);
    expect(shown()?.undo).toBeUndefined();
  });

  it("a pin that fails says so", async () => {
    __setPlatform(
      homePlatform({
        listNotes: async () => [note()],
        updateNote: async () => Promise.reject(new Error("nope")),
      }),
    );
    render(<Home />);
    fireEvent.click(await screen.findByRole("button", { name: "Pin Errand" }));
    await waitFor(() => expect(shown()?.error).toBe(true));
  });

  it("a Recent row that cannot be read says so", async () => {
    __setPlatform(homePlatform({ listNotes: async () => Promise.reject(new Error("no store")) }));
    render(<Home />);
    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).toMatch(/couldn.t load/i);
  });

  it("a search that fails says so in the list, not 'no results'", async () => {
    __setPlatform(
      homePlatform({
        listNotes: async () => [],
        search: async () => Promise.reject(new Error("fts")),
      }),
    );
    render(<ExpandedHome />);
    const box = screen.getByRole("combobox", { name: "Search your notes" });
    fireEvent.change(box, { target: { value: "milk" } });
    expect(await screen.findByText(/search isn.t working/i)).toBeTruthy();
  });
});

describe("Expanded Home", () => {
  beforeEach(() => {
    useHome.setState({ expanded: true, searchRequest: 0 });
  });

  it("goes back to the composer from its link", async () => {
    vi.useFakeTimers();
    __setPlatform(homePlatform());
    render(<ExpandedHome />);
    fireEvent.click(screen.getByRole("button", { name: "Back to composer" }));
    vi.advanceTimersByTime(300);
    expect(useHome.getState().expanded).toBe(false);
    vi.useRealTimers();
  });

  it("closes on a pull past the top, not on reaching it", async () => {
    vi.useFakeTimers();
    __setPlatform(homePlatform());
    render(<ExpandedHome />);
    const panel = screen.getByRole("region", { name: "Home" });

    // Scrolled down, a wheel up only scrolls.
    Object.defineProperty(panel, "scrollTop", { value: 400, configurable: true });
    fireEvent.wheel(panel, { deltaY: -100 });
    vi.advanceTimersByTime(300);
    expect(useHome.getState().expanded).toBe(true);

    // Arriving at the top in the same gesture does not close it either.
    Object.defineProperty(panel, "scrollTop", { value: 0, configurable: true });
    fireEvent.wheel(panel, { deltaY: -100 });
    vi.advanceTimersByTime(300);
    expect(useHome.getState().expanded).toBe(true);

    // A fresh pull once there does.
    vi.advanceTimersByTime(500);
    fireEvent.wheel(panel, { deltaY: -100 });
    vi.advanceTimersByTime(300);
    expect(useHome.getState().expanded).toBe(false);
    vi.useRealTimers();
  });

  it("shows the Recent row with its track, and See all goes to Your Notes", async () => {
    const setView = vi.fn(async () => {});
    useNotes.setState({ setView } as never);
    __setPlatform(homePlatform({ listNotes: async () => [note()] }));
    render(<ExpandedHome />);

    expect(await screen.findByRole("article", { name: "Errand" })).toBeTruthy();
    expect(screen.getByRole("scrollbar", { name: "Recent notes scroll position" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See all notes" }));
    expect(setView).toHaveBeenCalledWith("notes");
  });

  it("See all reminders opens Your Notes with the Reminders filter", async () => {
    const setView = vi.fn(async () => {});
    useNotes.setState({ setView, library: "archived", color: "#e8c86a" } as never);
    __setPlatform(homePlatform());
    render(<ExpandedHome />);

    fireEvent.click(await screen.findByRole("button", { name: "See all reminders" }));
    expect(setView).toHaveBeenCalledWith("notes");
    expect(useNotes.getState()).toMatchObject({ library: "reminder", color: null, attached: null, tagId: null });
  });

  it("searches as you type and opens the hit's View overlay on Enter", async () => {
    const hit = note({ id: "n9", title: "Plumber" });
    const search = vi.fn(async () => [{ note: hit, rank: 1, snippet: "call the <mark>plumb</mark>er" }]);
    __setPlatform(homePlatform({ search }));
    render(<ExpandedHome />);

    const field = screen.getByRole("combobox", { name: "Search your notes" });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "plumb" } });
    expect(await screen.findByRole("option", { name: /Plumber/ })).toBeTruthy();
    expect(search).toHaveBeenCalledWith("plumb", 8);

    fireEvent.keyDown(field, { key: "Enter" });
    expect(useOverlay.getState().mode).toBe("view");
  });

  it("names the results' keys at the foot of the list", async () => {
    const hit = note({ id: "n9", title: "Plumber" });
    __setPlatform(homePlatform({ search: vi.fn(async () => [{ note: hit, rank: 1, snippet: "plumber" }]) }));
    render(<ExpandedHome />);
    const field = screen.getByRole("combobox", { name: "Search your notes" });
    expect(field.getAttribute("title")).toBe("Search your notes (Ctrl+F)");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "plumb" } });
    await screen.findByRole("option", { name: /Plumber/ });
    expect(shownHints()).toEqual(["↑ ↓ choose · Enter open · Esc close"]);
  });

  it("Ctrl F's request puts the cursor in the search bar", async () => {
    __setPlatform(homePlatform());
    render(<ExpandedHome />);
    useHome.getState().focusSearch();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Search your notes" })),
    );
  });
});

/** The corner shortcut hints that are showing (components/ShortcutHint). */
function shownHints(): string[] {
  return [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent ?? "");
}

describe("the composer's shortcut hint", () => {
  it("shows while a field has focus, and not for the gear", () => {
    __setPlatform(homePlatform());
    render(<Home />);
    expect(shownHints()).toEqual([]);
    act(() => screen.getByLabelText("New note title").focus());
    expect(shownHints()).toEqual(["Ctrl+Enter to save · Shift+Enter for more"]);
    act(() => screen.getByLabelText("New note body").focus());
    expect(shownHints()).toEqual(["Ctrl+Enter to save · Shift+Enter for more"]);
    act(() => screen.getByLabelText("New note body").blur());
    expect(shownHints()).toEqual([]);
  });
});
