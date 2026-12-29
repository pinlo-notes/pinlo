import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../platform";
import { NO_FILTER } from "../lib/notesView";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import { useReminders } from "../store/reminders";
import { useTags } from "../store/tags";
import { useUndo } from "../store/undo";
import type { Note } from "../types";
import YourNotesView from "./YourNotesView";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Errand",
    body_md: "Post office.",
    checklist: [],
    color: "#E8C86A",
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

/** Every call the page makes resolves to nothing unless overridden. */
function fakePlatform(overrides: Partial<PinloPlatform>): PinloPlatform {
  const base: Partial<PinloPlatform> = {
    name: "web",
    hasDesktopSurfaces: false,
    listNotes: async () => [],
    listNoteTags: async () => [],
    getSetting: async () => null,
    setSetting: async () => undefined,
  };
  return new Proxy({ ...base, ...overrides } as PinloPlatform, {
    // Not `then`: an object with one is awaited as a promise.
    get: (target, key) => (key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => []),
  });
}

/** The page over `notes`, in the Cards view unless another is asked for. */
function show(notes: Note[], layout: "grid" | "list" | "compact" | null = "grid") {
  useNotes.setState({ notes, noteTags: [], ...NO_FILTER, query: "", hits: [], error: null, loading: false, selected: [], layout, folded: [] });
  render(<YourNotesView />);
}

function menu(title: string, item: string) {
  fireEvent.contextMenu(screen.getByRole("article", { name: title }), { clientX: 10, clientY: 10 });
  fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(item) }));
}

/**
 * A failure on Your Notes is said in the shared toast as an error
 * (Home's) and never dressed up as the success it was not.
 */
describe("Your Notes' errors", () => {
  const shown = () => useUndo.getState().action;
  beforeEach(() => {
    useUndo.getState().dismiss();
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("an archive that fails says so instead of offering Undo for it", async () => {
    __setPlatform(fakePlatform({ archiveNote: async () => Promise.reject(new Error("locked database")) }));
    show([note()]);
    menu("Errand", "Archive");
    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).toMatch(/couldn.t archive/i);
    expect(shown()?.message).toContain("locked database");
    expect(shown()?.undo).toBeUndefined();
  });

  it("a move to Trash that fails says so instead of offering Undo for it", async () => {
    __setPlatform(fakePlatform({ trashNote: async () => Promise.reject(new Error("disk full")) }));
    show([note()]);
    menu("Errand", "Move to trash");
    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).not.toMatch(/^Moved/);
    expect(shown()?.undo).toBeUndefined();
  });

  it("a pin that fails says so, in the toast, not in a banner that stays", async () => {
    __setPlatform(fakePlatform({ updateNote: async () => Promise.reject(new Error("nope")) }));
    show([note()]);
    fireEvent.click(screen.getByRole("button", { name: "Pin Errand" }));
    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).toContain("nope");
    // The page's old red banner is gone: one place says what failed.
    expect(document.querySelector("[data-notes-head] [role=alert]")).toBeNull();
  });

  it("a restore that fails says so", async () => {
    __setPlatform(fakePlatform({ restoreNote: async () => Promise.reject(new Error("gone")) }));
    useNotes.setState({ library: "trash" });
    show([note({ trashed_at: 1 })]);
    useNotes.setState({ library: "trash" });
    fireEvent.click(await screen.findByRole("button", { name: "Restore Errand" }));
    await waitFor(() => expect(shown()?.error).toBe(true));
    expect(shown()?.message).toContain("gone");
  });
});

/** One Esc does one thing; an open note form or View takes it first. */
describe("Esc on Your Notes", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
    __setPlatform(fakePlatform({}));
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
    useOverlay.setState({ mode: "none" });
  });

  it("closing a note opened while notes are ticked keeps the ticks", () => {
    show([note()]);
    act(() => {
      useNotes.setState({ selected: ["n1"] });
      useOverlay.setState({ mode: "edit" });
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useNotes.getState().selected).toEqual(["n1"]);
  });

  it("with nothing open, Esc clears the ticks", async () => {
    show([note()]);
    act(() => useNotes.setState({ selected: ["n1"] }));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(useNotes.getState().selected).toEqual([]));
  });
});

/** Search results tick like any note; a new search drops the ticks, as a filter does. */
describe("ticking while searching", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("ticks a search result and shows the bar", async () => {
    const hit = note({ id: "n2", title: "Milk run" });
    __setPlatform(fakePlatform({ search: async () => [{ note: hit, snippet: "", rank: 0 }] }));
    show([note(), hit]);
    await act(() => useNotes.getState().setQuery("milk"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Milk run" }));
    expect(useNotes.getState().selected).toEqual(["n2"]);
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeTruthy();
  });

  it("a changed search drops the ticks", async () => {
    __setPlatform(fakePlatform({ search: async () => [] }));
    show([note()]);
    act(() => useNotes.setState({ selected: ["n1"] }));
    await act(() => useNotes.getState().setQuery("x"));
    expect(useNotes.getState().selected).toEqual([]);
  });
});

/** The web build has no desktop, so nothing on the page may speak of one. */
describe("Your Notes on the web build", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("has no On the desktop, no apps, no desktop icon", async () => {
    __setPlatform(fakePlatform({ hasDesktopSurfaces: false }));
    show([note({ on_desktop: true })]);
    await waitFor(() => expect(screen.queryByRole("button", { name: /On the desktop/ })).toBeNull());
    expect(screen.queryByRole("group", { name: "Attached to" })).toBeNull();
    // The folded group is only Colours there.
    expect(screen.getByRole("group", { name: "Colours" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Apps · Colours" })).toBeNull();
    const group = screen.getByRole("combobox", { name: "Group" });
    expect(within(group).queryByRole("option", { name: "Attached to" })).toBeNull();
    expect(screen.queryByRole("img", { name: "Kept on the desktop" })).toBeNull();
  });

  it("keeps them on the desktop app", async () => {
    __setPlatform(
      fakePlatform({
        hasDesktopSurfaces: true,
        overlayVisible: async () => true,
        onOverlayVisibility: async () => () => {},
        foregroundStatus: async () => ({ supported: true, identifier: "", window_title: "" }),
        onForegroundChanged: async () => () => {},
      }),
    );
    show([note({ on_desktop: true })]);
    expect(await screen.findByRole("button", { name: /On the desktop/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Apps · Colours" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Kept on the desktop" })).toBeTruthy();
    // Hide / Show desktop notes sits on the On the desktop row now.
    expect(await screen.findByRole("button", { name: "Hide desktop notes" })).toBeTruthy();
  });
});

/** Round 3: the management page as a whole. */
describe("Your Notes as a management page (round 3)", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
    useUndo.getState().dismiss();
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("opens on the List, as a table with headings", () => {
    __setPlatform(fakePlatform({}));
    show([note()], null);
    expect(screen.getByRole("columnheader", { name: "Title" })).toBeTruthy();
    expect(screen.getByRole("listitem", { name: "Errand" })).toBeTruthy();
  });

  it("has no Select button: a tick brings the bar, Clear drops the ticks", () => {
    __setPlatform(fakePlatform({}));
    show([note()], "list");
    expect(screen.queryByRole("button", { name: "Select" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Errand" }));
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the selection" }));
    expect(useNotes.getState().selected).toEqual([]);
    expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).toBeNull();
  });

  it("every filter on is a chip; × clears that one, Clear all the rest", () => {
    __setPlatform(fakePlatform({}));
    show([note({ checklist: [{ id: "c", text: "x", done: false }] })], "list");
    act(() => {
      useNotes.getState().setKind("checklist");
      useNotes.getState().setColor("#E8C86A");
    });
    const chips = screen.getByRole("group", { name: "Filters on" });
    expect(within(chips).getByText("Checklists")).toBeTruthy();
    expect(within(chips).getByText("Saffron")).toBeTruthy();
    expect(screen.getByText("Filtered · 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove the filter Saffron" }));
    expect(useNotes.getState()).toMatchObject({ color: null, kind: "checklist" });
    fireEvent.click(within(screen.getByRole("group", { name: "Filters on" })).getByRole("button", { name: "Clear all" }));
    expect(useNotes.getState().kind).toBeNull();
  });

  it("the sidebar's Kind and Tidy up filter the page", () => {
    __setPlatform(fakePlatform({}));
    show([note(), note({ id: "n2", title: "", body_md: "Call mum" }), note({ id: "n3", title: "Plan", kind: "complex" })], "list");
    fireEvent.click(within(screen.getByRole("group", { name: "Kind" })).getByRole("button", { name: /Complex/ }));
    expect(screen.getAllByRole("listitem").map((row) => row.getAttribute("data-note-id"))).toEqual(["n3"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Kind" })).getByRole("button", { name: /Complex/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "Tidy up" })).getByRole("button", { name: /Untitled/ }));
    expect(screen.getAllByRole("listitem").map((row) => row.getAttribute("data-note-id"))).toEqual(["n2"]);
  });

  it("Sort's direction button flips the order", async () => {
    const listNotes = vi.fn(async () => [] as Note[]);
    __setPlatform(fakePlatform({ listNotes }));
    show([note()], "list");
    fireEvent.click(screen.getByRole("button", { name: "Order: Newest first" }));
    await waitFor(() => expect(useNotes.getState().sort).toBe("updated_asc"));
    expect(listNotes).toHaveBeenLastCalledWith({ state: "all", sort: "updated_asc" });
  });

  it("drops a note on Archived: archived, with an Undo", async () => {
    const bulkApply = vi.fn(async (ids: string[]) => ids.length);
    __setPlatform(fakePlatform({ bulkApply }));
    show([note()], "list");
    const archived = within(screen.getByRole("navigation", { name: "Notes views" })).getByRole("button", { name: /Archived/ });
    const types = ["application/x-pinlo-notes"];
    fireEvent.dragOver(archived, { dataTransfer: { types, dropEffect: "" } });
    fireEvent.drop(archived, { dataTransfer: { types, getData: () => JSON.stringify(["n1"]) } });
    await waitFor(() => expect(bulkApply).toHaveBeenCalledWith(["n1"], "archive"));
    await waitFor(() => expect(useUndo.getState().action?.message).toBe("Archived 1 note"));
    expect(useUndo.getState().action?.undo).toBeDefined();
  });

  it("Manage tags goes to Settings' tag list", async () => {
    __setPlatform(fakePlatform({}));
    show([note()], "list");
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    await waitFor(() => expect(useNotes.getState().view).toBe("settings"));
  });

  it("from 1280 wide the details pane is always there, on the first note until a click picks another", () => {
    __setPlatform(fakePlatform({}));
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    try {
      // Dentist is pinned, so drawn first though Errand was edited last.
      show([note({ updated_at: 9 }), note({ id: "n2", title: "Dentist", pinned: true })], "list");
      const first = document.querySelector("[data-note-focus]")!.getAttribute("aria-label")!;
      expect(first).toBe("Dentist");
      const other = first === "Errand" ? "Dentist" : "Errand";
      const pane = () => screen.getByRole("complementary", { name: "Note details" });
      expect(within(pane()).getByText(first)).toBeTruthy();
      expect(within(pane()).getByText("Last edited")).toBeTruthy();
      fireEvent.click(screen.getByRole("listitem", { name: other }));
      expect(within(pane()).getByText(other)).toBeTruthy();
      expect(useOverlay.getState().mode).toBe("none");
      // No switch and no ×: the pane is part of the page; Esc leaves it be.
      expect(screen.queryByRole("button", { name: "Details panel" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Close the details" })).toBeNull();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(pane()).toBeTruthy();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("below 1280 there is no pane: a click opens View, and a second click there edits", () => {
    __setPlatform(fakePlatform({}));
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    try {
      useOverlay.getState().close();
      show([note()], "list");
      expect(screen.queryByRole("complementary", { name: "Note details" })).toBeNull();
      fireEvent.click(screen.getByRole("listitem", { name: "Errand" }));
      expect(useOverlay.getState().mode).toBe("view");
      fireEvent.pointerDown(document.body, { button: 0 });
      expect(useOverlay.getState().mode).toBe("edit");
      act(() => useOverlay.getState().close());
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("below 1280, the next click after a click-to-edit is never lost when no trailing click comes (Mint)", () => {
    // WebKitGTK (Linux) sends no click for the press that turned View into
    // Edit: the View it was pressed on is gone by the release. The click
    // swallowed for that press must not stay armed and eat the user's next
    // one (every first click in the Edit form was lost on Mint).
    __setPlatform(fakePlatform({}));
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    const target = document.createElement("button");
    const clicked = vi.fn();
    target.addEventListener("click", clicked);
    document.body.appendChild(target);
    try {
      useOverlay.getState().close();
      show([note()], "list");
      fireEvent.click(screen.getByRole("listitem", { name: "Errand" }));
      fireEvent.pointerDown(document.body, { button: 0 });
      expect(useOverlay.getState().mode).toBe("edit");
      // No click follows that press. The user's next press and click:
      fireEvent.pointerDown(target, { button: 0 });
      fireEvent.click(target);
      expect(clicked).toHaveBeenCalledTimes(1);
      act(() => useOverlay.getState().close());
    } finally {
      target.remove();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("a click anywhere on a Compact card opens it, not just on its title", () => {
    __setPlatform(fakePlatform({}));
    useOverlay.getState().close();
    show([note()], "compact");
    fireEvent.click(screen.getByText("Post office."));
    expect(useOverlay.getState().mode).toBe("view");
    act(() => useOverlay.getState().close());
  });
});

/**
 * Round 4: keys and clicks. The maintainer chose "a click selects":
 * a click highlights a note and gives it the keys, double-click or Enter
 * edits, Space views; the keyboard keeps its place after View, a form, a
 * menu or the panel closes.
 */
describe("keys and clicks on Your Notes (round 4)", () => {
  const row = (title: string) => screen.getByRole("listitem", { name: title });
  const two = () => [note(), note({ id: "n2", title: "Dentist", updated_at: 5 })];
  const firstShown = () => document.querySelector("[data-note-focus]")?.getAttribute("aria-label");
  beforeEach(() => {
    useUndo.getState().dismiss();
    useOverlay.getState().close();
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
    __setPlatform(fakePlatform({}));
    // Wide enough for the details pane, where a click selects.
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
  });

  it("a click selects the note and opens nothing; a double-click edits; Space views", () => {
    show(two(), "list");
    fireEvent.click(row("Errand"));
    expect(useOverlay.getState().mode).toBe("none");
    expect(row("Errand").className).toContain("bg-[var(--color-surface-overlay)]");
    fireEvent.doubleClick(row("Errand"));
    expect(useOverlay.getState().mode).toBe("edit");
    act(() => useOverlay.getState().close());
    fireEvent.keyDown(row("Errand"), { key: " " });
    expect(useOverlay.getState().mode).toBe("view");
  });

  it("E edits a focused note, as the menu says", () => {
    show(two(), "list");
    fireEvent.keyDown(row("Errand"), { key: "e" });
    expect(useOverlay.getState().mode).toBe("edit");
  });

  it("the note gets the keys back when View closes", async () => {
    show(two(), "list");
    row("Errand").focus();
    fireEvent.keyDown(row("Errand"), { key: " " });
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => useOverlay.getState().close());
    await waitFor(() => expect(document.activeElement).toBe(row("Errand")));
  });

  it("names a note's keys under the notes while one has focus, and the bar's in Select mode", () => {
    show(two(), "list");
    const hints = () => [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent);
    expect(hints()).toEqual([]);
    act(() => row("Errand").focus());
    expect(hints()).toEqual(["J K move · X select · E edit"]);
    fireEvent.keyDown(row("Errand"), { key: "x" });
    expect(hints()).toEqual(["Ctrl+A all · Esc clear"]);
    expect(screen.getByLabelText("Search notes").closest("label")?.getAttribute("title")).toBe("Search notes (/)");
  });

  it("with nothing focused, J gives the first note the keys", () => {
    show(two(), "list");
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "j" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(firstShown());
  });

  it("Ctrl+A ticks every note shown even with none ticked", () => {
    show(two(), "list");
    fireEvent.keyDown(document.body, { key: "a", ctrlKey: true });
    expect([...useNotes.getState().selected].sort()).toEqual(["n1", "n2"]);
  });

  it("Ctrl+Z presses the toast's Undo", () => {
    show(two(), "list");
    let undone = 0;
    act(() => useUndo.getState().show("Archived “Errand”", () => (undone += 1)));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(undone).toBe(1);
    expect(useUndo.getState().action).toBeNull();
  });

  it("Ctrl-click ticks a note instead of selecting it", () => {
    show(two(), "list");
    fireEvent.click(row("Errand"), { ctrlKey: true });
    expect(useNotes.getState().selected).toEqual(["n1"]);
  });

  it("↓ in the search goes to the first note; Esc in an empty search goes back to the notes", () => {
    show(two(), "list");
    const search = screen.getByRole("searchbox", { name: "Search notes" });
    search.focus();
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(firstShown());
    search.focus();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(document.activeElement?.closest("[data-note-focus]")).toBeTruthy();
  });

  it("the pane follows the keys", () => {
    show(two(), "list");
    const [first, second] = [...document.querySelectorAll("[data-note-focus]")].map((el) => el.getAttribute("aria-label")!);
    const pane = () => screen.getByRole("complementary", { name: "Note details" });
    fireEvent.click(row(first!));
    expect(within(pane()).getByText(first!)).toBeTruthy();
    row(first!).focus();
    fireEvent.keyDown(row(first!), { key: "ArrowDown" });
    expect(within(pane()).getByText(second!)).toBeTruthy();
  });
});

/** The maintainer's choice (mockup A): the notes scroll in a window with rounded top corners, 12 below the toolbar. */
describe("the notes' scroll window", () => {
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("wide: 12 under the toolbar and in from the sides, its top corners rounded, the notes where they were across", () => {
    __setPlatform(fakePlatform({}));
    show([note()], "list");
    const scroll = document.querySelector<HTMLElement>("[data-notes-scroll]")!;
    expect(scroll.style.margin).toBe("12px 12px 0px");
    expect(scroll.style.borderRadius).toBe("16px 16px 0 0");
    // 12 of margin plus 18 of padding: the notes still start 30 in.
    expect(scroll.style.padding.split(" ")[1]).toBe("18px");
  });
});

describe("searching in Trash", () => {
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("finds a trashed note, though the store's search never looks in Trash", async () => {
    const search = async () => [];
    __setPlatform(fakePlatform({ search }));
    show([note({ title: "Scratch", body_md: "delete me", trashed_at: 5 }), note({ id: "n2", title: "Old list", trashed_at: 5 })], "list");
    // After show(): its NO_FILTER puts the page back on All notes.
    act(() => useNotes.setState({ library: "trash" }));
    expect(screen.getByRole("listitem", { name: "Old list" })).toBeTruthy();
    await act(async () => {
      await useNotes.getState().setQuery("scratch");
    });
    expect(screen.getByRole("listitem", { name: "Scratch" })).toBeTruthy();
    expect(screen.queryByRole("listitem", { name: "Old list" })).toBeNull();
    useNotes.setState({ library: "all", query: "" });
  });
});

/** The page's own right-click menu, off any note. */
describe("the page's right-click menu", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useTags.setState({ tags: [] });
    __setPlatform(fakePlatform({}));
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("opens on empty space, with the page's commands, and switches the view", () => {
    show([note()]);
    const right = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
    act(() => void document.querySelector("[data-notes-scroll]")!.dispatchEvent(right));
    expect(right.defaultPrevented).toBe(true);
    const page = screen.getByRole("menu", { name: "Your Notes" });
    expect([...page.querySelectorAll("[role^=menuitem]")].map((item) => item.textContent?.replace(/Ctrl\+A|N$/, ""))).toEqual([
      "New note",
      "Cards",
      "Compact",
      "List",
      "Sort by…",
      "Group by…",
      "Select all",
    ]);
    expect(within(page).getByRole("menuitemradio", { name: "Cards" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(page).getByRole("menuitemradio", { name: "List" }));
    expect(useNotes.getState().layout).toBe("list");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("steps into Sort by, with the current sort ticked, and back out", () => {
    show([note()]);
    fireEvent.contextMenu(document.querySelector("[data-notes-scroll]")!, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Sort by…" }));
    const sortPage = screen.getByRole("menu", { name: "Sort by" });
    expect(within(sortPage).getByRole("menuitemradio", { name: "Last edited" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("menu", { name: "Your Notes" })).toBeTruthy();
  });

  it("Select all ticks every note shown", () => {
    show([note(), note({ id: "n2", title: "Second" })]);
    fireEvent.contextMenu(document.querySelector("[data-notes-scroll]")!, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: /Select all/ }));
    expect(useNotes.getState().selected).toEqual(["n1", "n2"]);
  });

  it("on a note, the note's own menu opens instead", () => {
    show([note()]);
    fireEvent.contextMenu(screen.getByRole("article", { name: "Errand" }), { clientX: 10, clientY: 10 });
    expect(screen.getByRole("menu", { name: "Errand actions" })).toBeTruthy();
    expect(screen.queryByRole("menu", { name: "Your Notes" })).toBeNull();
  });
});
