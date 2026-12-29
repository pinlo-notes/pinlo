import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useUndo } from "../../store/undo";
import type { Note, NoteDraft, Tag } from "../../types";
import { SharedUndoToast } from "../UndoToast";
import NoteContextMenu from "./NoteContextMenu";

/** Duplicate and Copy as text in a card's menu. */

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "Get these after work:",
    checklist: [{ id: "c1", text: "Beef", done: true }],
    color: "#E8C86A",
    opacity: 0.9,
    pinned: true,
    on_desktop: true,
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

const work: Tag = { id: "t-work", name: "work", color: "#9AA88A", kind: "manual" };

function host() {
  const createNote = vi.fn(async (draft: NoteDraft) => note({ ...draft, id: "copy", pinned: false } as Partial<Note>));
  const setNoteTags = vi.fn(async () => undefined);
  const deleteNote = vi.fn(async () => undefined);
  const impl: Partial<PinloPlatform> = {
    name: "tauri",
    createNote,
    setNoteTags,
    deleteNote,
    tagsForNote: async () => [work],
    listNotes: async () => [],
    listNoteTags: async () => [],
  };
  __setPlatform(new Proxy(impl, { get: (t, k) => (k in t || k === "then" ? t[k as keyof PinloPlatform] : async () => undefined) }) as PinloPlatform);
  return { createNote, setNoteTags, deleteNote };
}

function menu(target: Note) {
  render(
    <>
      <NoteContextMenu note={target} x={10} y={10} siblings={[target]} onClose={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} />
      <SharedUndoToast />
    </>,
  );
}

afterEach(() => {
  cleanup();
  useUndo.getState().dismiss();
  useNotes.setState({ notes: [] });
  __setPlatform(null);
});

describe("Duplicate and Copy as text", () => {
  it("Duplicate makes a copy with the note's tags, not its pin or desktop place, and Undo deletes it", async () => {
    const { createNote, setNoteTags, deleteNote } = host();
    useNotes.setState({ notes: [note()] });
    menu(note());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(createNote).toHaveBeenCalled());
    const draft = createNote.mock.calls[0]![0];
    expect(draft).toMatchObject({ kind: "simple", title: "Groceries (copy)", body_md: "Get these after work:", color: "#E8C86A", opacity: 0.9, on_desktop: false });
    expect(draft.checklist?.map((item) => [item.text, item.done])).toEqual([["Beef", true]]);
    expect(draft.checklist?.[0]?.id).not.toBe("c1");
    await waitFor(() => expect(setNoteTags).toHaveBeenCalledWith("copy", ["t-work"]));

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(deleteNote).toHaveBeenCalledWith("copy"));
  });

  it("Copy as text puts the note on the clipboard as Markdown", async () => {
    host();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    menu(note());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy as text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("# Groceries\n\nGet these after work:\n\n- [x] Beef"));
    expect(await screen.findByText("Copied “Groceries” as text")).toBeTruthy();
  });

  it("neither is offered on a PIN-locked note", async () => {
    host();
    menu(note({ locked: true }));
    await screen.findByRole("menuitem", { name: /^Pin|^Unpin/ });
    expect(screen.queryByRole("menuitem", { name: "Duplicate" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Copy as text" })).toBeNull();
  });
});
