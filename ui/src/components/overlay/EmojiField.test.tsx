import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import type { Note, NoteDraft, NotePatch } from "../../types";
import { openNoteById } from "../../lib/openNote";
import NotesGrid from "../notes/NotesGrid";
import NoteContextMenu from "./NoteContextMenu";
import NoteOverlay from "./NoteOverlay";

/** A note's emoji, set next to the title and from the menu, shown on cards. */

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "",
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

function host(overrides: Partial<PinloPlatform> = {}) {
  const updateNote = vi.fn(async (patch: NotePatch) => ({ ...note(), ...patch }) as Note);
  const openEmojiPanel = vi.fn(async () => undefined);
  const base: Partial<PinloPlatform> = {
    name: "tauri",
    updateNote,
    openEmojiPanel,
    listTags: async () => [],
    listNoteTags: async () => [],
    tagsForNote: async () => [],
    listNotes: async () => [],
    listUpcomingReminders: async () => [],
    hasPin: async () => false,
    getSetting: async () => null,
    ...overrides,
  };
  __setPlatform(
    new Proxy(base, { get: (t, k) => (k in t || k === "then" ? t[k as keyof PinloPlatform] : async () => undefined) }) as PinloPlatform,
  );
  return { updateNote, openEmojiPanel };
}

afterEach(() => {
  cleanup();
  useOverlay.getState().close();
  useOverlay.setState({ addDraft: null });
  useNotes.setState({ notes: [] });
  __setPlatform(null);
});

describe("a note's emoji", () => {
  it("Edit: the field next to the title saves it, a new one replaces it, clearing it brings the letters back", async () => {
    const { updateNote } = host();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));
    const field = (await screen.findByLabelText("Note emoji")) as HTMLInputElement;
    expect(field.value).toBe("");

    fireEvent.change(field, { target: { value: "🛒" } });
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith(expect.objectContaining({ id: "n1", emoji: "🛒" })), { timeout: 2000 });
    // A click selects what is there, so a pick from the panel replaces it.
    fireEvent.click(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    fireEvent.change(field, { target: { value: "🍎" } });
    expect(field.value).toBe("🍎");
    // A kaomoji, kept whole; the field widens for it.
    fireEvent.change(field, { target: { value: "(｀・ω・´)" } });
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith(expect.objectContaining({ id: "n1", emoji: "(｀・ω・´)" })), { timeout: 2000 });
    // Sized in its own em, so it widens with the face (jsdom folds the calc).
    expect(field.style.width).toContain("em");
    expect(field.style.fontSize).toContain("13px");
    // Typing keeps an inner space while it is written.
    fireEvent.change(field, { target: { value: "(╯°□°)╯︵ " } });
    expect(field.value).toBe("(╯°□°)╯︵ ");
    fireEvent.change(field, { target: { value: "" } });
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith(expect.objectContaining({ id: "n1", emoji: null })), { timeout: 2000 });
  });

  it("New note: the emoji goes with the note when it is saved", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "made", title: draft.title ?? "" }));
    host({ createNote });
    render(<NoteOverlay />);
    act(() => useOverlay.getState().add("#E8C86A"));
    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Groceries" } });
    fireEvent.change(screen.getByLabelText("Note emoji"), { target: { value: "🛒" } });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(createNote.mock.calls[0]![0]).toMatchObject({ title: "Groceries", emoji: "🛒" });
  });

  it("the Complex form has the field too", async () => {
    host();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note({ kind: "complex", emoji: "📌" })));
    expect(((await screen.findByLabelText("Note emoji")) as HTMLInputElement).value).toBe("📌");
  });

  it("a card's menu sets and removes it", async () => {
    const { updateNote } = host();
    const onClose = vi.fn();
    render(
      <NoteContextMenu note={note()} x={10} y={10} siblings={[note()]} onClose={onClose} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Set emoji…" }));
    const page = screen.getByRole("group", { name: "Set emoji" });
    fireEvent.change(within(page).getByLabelText("Note emoji"), { target: { value: "💡" } });
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith({ id: "n1", emoji: "💡" }));
    // A classic emoticon, tapped.
    fireEvent.click(within(page).getByRole("menuitemradio", { name: ":-)" }));
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith({ id: "n1", emoji: ":-)" }));
    expect((within(page).getByLabelText("Note emoji") as HTMLInputElement).value).toBe(":-)");
    fireEvent.click(within(page).getByRole("menuitem", { name: "Remove emoji" }));
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith({ id: "n1", emoji: null }));
    fireEvent.click(within(page).getByRole("menuitem", { name: "Done" }));
    expect(onClose).toHaveBeenCalled();

    // With one set, the item names it.
    cleanup();
    render(
      <NoteContextMenu note={note({ emoji: "💡" })} x={10} y={10} siblings={[note()]} onClose={onClose} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} />,
    );
    expect(await screen.findByRole("menuitem", { name: "Emoji 💡…" })).toBeTruthy();
  });

  it("a desktop square's Set emoji… opens the note's Edit form at its emoji field", async () => {
    host();
    useNotes.setState({ notes: [note()] });
    render(<NoteOverlay />);
    await act(async () => {
      await openNoteById("n1", { emoji: true });
    });
    await screen.findByRole("dialog", { name: "Editing Groceries" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note emoji");
    // An ordinary open (a click on a square) is still View.
    act(() => useOverlay.getState().close());
    await act(async () => {
      await openNoteById("n1");
    });
    expect(useOverlay.getState().mode).toBe("view");
  });

  it("opens the system emoji picker when clicked, and when opened for the emoji; not on an ordinary Edit", async () => {
    const { openEmojiPanel } = host();
    useNotes.setState({ notes: [note()] });
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));
    const field = await screen.findByLabelText("Note emoji");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(openEmojiPanel).not.toHaveBeenCalled();
    fireEvent.click(field);
    await waitFor(() => expect(openEmojiPanel).toHaveBeenCalledTimes(1));

    act(() => useOverlay.getState().close());
    await act(async () => {
      await openNoteById("n1", { emoji: true });
    });
    await waitFor(() => expect(openEmojiPanel).toHaveBeenCalledTimes(2));
    act(() => useOverlay.getState().close());
    cleanup();

    render(
      <NoteContextMenu note={note()} x={10} y={10} siblings={[note()]} onClose={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Set emoji…" }));
    await waitFor(() => expect(openEmojiPanel).toHaveBeenCalledTimes(3));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Note emoji");
  });

  it("a card shows it before the title", () => {
    host();
    const withEmoji = note({ emoji: "🛒" });
    useNotes.setState({ notes: [withEmoji] });
    const noOp = () => {};
    render(
      <NotesGrid
        sections={[{ key: "rest", label: "Everything else", notes: [withEmoji] }]}
        tagsOf={() => []}
        snippets={null}
        folded={[]}
        onToggleFold={() => {}}
        reorderable={false}
        selected={[]}
        onActivate={noOp}
        onEdit={() => {}}
        onView={() => {}}
        onTick={() => {}}
        onPin={noOp}
        onArchive={noOp}
        onTrash={noOp}
        onRestore={noOp}
        onDelete={noOp}
        onReorder={noOp}
      />,
    );
    const card = screen.getByRole("article", { name: "Groceries" });
    expect(card.textContent).toContain("🛒Groceries");
  });
});
