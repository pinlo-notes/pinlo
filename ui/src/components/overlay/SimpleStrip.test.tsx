import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import NoteOverlay from "./NoteOverlay";
import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { useTags } from "../../store/tags";
import type { Note, NoteDraft, Tag } from "../../types";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "note-1",
    kind: "simple",
    title: "Groceries",
    body_md: "milk",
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
    device_id: "d",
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

const home: Tag = { id: "t-home", name: "home", color: "#88aa66", kind: "manual" };
const work: Tag = { id: "t-work", name: "work", color: "#6688aa", kind: "manual" };

/** Only what the forms call; anything else answers nothing (never `then`). */
function host(overrides: Partial<PinloPlatform>): PinloPlatform {
  const base: Partial<PinloPlatform> = {
    name: "tauri",
    listTags: async () => [home, work],
    listNoteTags: async () => [],
    tagsForNote: async () => [],
    listNotes: async () => [],
    countNotes: async () => 0,
    listUpcomingReminders: async () => [],
    listRemindersForNote: async () => [],
    hasPin: async () => false,
    getSetting: async () => null,
    markNoteOpened: async () => undefined,
    ...overrides,
  };
  return new Proxy(base, {
    get: (target, key) =>
      key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined,
  }) as PinloPlatform;
}

afterEach(() => {
  cleanup();
  __setPlatform(null);
  useOverlay.getState().close();
  useOverlay.setState({ addDraft: null });
  useNotes.setState({ notes: [] });
});

describe("the Simple form's strip: Show on desktop and tags", () => {
  it("Edit: the switch saves Show on desktop, and a tag is written to the note straight away", async () => {
    const updateNote = vi.fn(async (patch: { id: string }) => note({ ...patch }));
    const setNoteTags = vi.fn(async () => undefined);
    __setPlatform(host({ updateNote, setNoteTags, tagsForNote: async () => [work] }));
    await useTags.getState().load();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));

    const toggle = await screen.findByRole("switch", { name: "Show on desktop" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith(expect.objectContaining({ id: "note-1", on_desktop: true })));
    // Tags never travel as a note patch.
    expect(updateNote.mock.calls.every(([patch]) => !("tag_ids" in patch))).toBe(true);

    // + Tag opens the selector; its rows tick and untick.
    const strip = document.querySelector("[data-simple-strip]") as HTMLElement;
    await waitFor(() => expect(within(strip).getByRole("button", { name: "Remove #work" })).toBeTruthy());
    fireEvent.click(within(strip).getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("option", { name: /^home/ }));
    await waitFor(() => expect(setNoteTags).toHaveBeenCalledWith("note-1", ["t-work", "t-home"]));
  });

  it("New note (Simple): the switch and the picked tags go with the note when it is saved", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    const setNoteTags = vi.fn(async () => undefined);
    __setPlatform(host({ createNote, setNoteTags }));
    await useTags.getState().load();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().add("#E8C86A"));

    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Buy stamps" } });
    fireEvent.click(screen.getByRole("switch", { name: "Show on desktop" }));
    const strip = document.querySelector("[data-simple-strip]") as HTMLElement;
    fireEvent.click(within(strip).getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("option", { name: /^home/ }));
    expect(within(strip).getByRole("button", { name: "Remove #home" })).toBeTruthy();
    // Nothing is written before Save.
    expect(setNoteTags).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));

    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(createNote.mock.calls[0]?.[0]).toMatchObject({ title: "Buy stamps", on_desktop: true });
    await waitFor(() => expect(setNoteTags).toHaveBeenCalledWith("new-note", ["t-home"]));
  });

  it("the New note form ignores a Ctrl+Enter something else already handled (found live)", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", title: draft.title ?? "" }));
    __setPlatform(host({ createNote }));
    render(<NoteOverlay />);
    act(() => useOverlay.getState().add("#E8C86A", { title: "From the paper" }));
    await screen.findByRole("dialog", { name: "New note" });

    // The keystroke that opened the form, still on its way to the window.
    const handled = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true });
    handled.preventDefault();
    act(() => {
      window.dispatchEvent(handled);
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(createNote).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "New note" })).toBeTruthy();

    // A Ctrl+Enter of its own still saves.
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(createNote).toHaveBeenCalled());
  });

  it("New note (Complex): the side column's tags are offered too and applied on Save", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "new-note", kind: "complex", title: draft.title ?? "" }));
    const setNoteTags = vi.fn(async () => undefined);
    __setPlatform(host({ createNote, setNoteTags }));
    await useTags.getState().load();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().add("#E8C86A", { kind: "complex", title: "Plan" }));

    await screen.findByRole("dialog", { name: "New note" });
    expect(document.querySelector("[data-simple-strip]")).toBeNull();
    const side = screen.getByRole("complementary", { name: "Note settings" });
    fireEvent.click(within(side).getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("option", { name: /^work/ }));
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));

    await waitFor(() => expect(setNoteTags).toHaveBeenCalledWith("new-note", ["t-work"]));
  });
});
