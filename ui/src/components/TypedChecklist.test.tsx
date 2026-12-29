import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../platform";
import { useNotes } from "../store/notes";
import { useUndo } from "../store/undo";
import type { Note, NoteDraft, NotePatch } from "../types";
import HomeComposer from "./HomeComposer";
import { SharedUndoToast } from "./UndoToast";

/** A list typed as a list becomes a checklist, with Undo. */

function made(draft: NoteDraft): Note {
  return {
    id: "made",
    kind: "simple",
    title: draft.title ?? "",
    body_md: draft.body_md ?? "",
    checklist: draft.checklist ?? [],
    color: draft.color ?? "#E8C86A",
  } as Note;
}

afterEach(() => {
  cleanup();
  useUndo.getState().dismiss();
  useNotes.setState({ notes: [] });
  __setPlatform(null);
});

describe("a list typed in Home's composer", () => {
  it("is saved as a checklist, and Undo puts the lines back", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => made(draft));
    const updateNote = vi.fn(async (patch: NotePatch) => ({ ...made({ kind: "simple", title: "" } as NoteDraft), ...patch }) as Note);
    const impl: Partial<PinloPlatform> = { name: "tauri", createNote, updateNote, listNotes: async () => [] };
    __setPlatform(new Proxy(impl, { get: (t, k) => (k in t || k === "then" ? t[k as keyof PinloPlatform] : async () => undefined) }) as PinloPlatform);
    render(
      <>
        <HomeComposer />
        <SharedUndoToast />
      </>,
    );

    fireEvent.change(screen.getByLabelText("New note title"), { target: { value: "Shopping" } });
    fireEvent.change(screen.getByLabelText("New note body"), { target: { value: "- milk\n- eggs\n- bread" } });
    fireEvent.keyDown(screen.getByLabelText("New note title"), { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(createNote).toHaveBeenCalled());
    const draft = createNote.mock.calls[0]![0];
    expect(draft.body_md).toBe("");
    expect(draft.checklist?.map((item) => item.text)).toEqual(["milk", "eggs", "bread"]);
    expect(await screen.findByText("Made a checklist of 3 items")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith({ id: "made", body_md: "- milk\n- eggs\n- bread", checklist: [] }));
  });

  it("leaves plain text as it is", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => made(draft));
    const impl: Partial<PinloPlatform> = { name: "tauri", createNote, listNotes: async () => [] };
    __setPlatform(new Proxy(impl, { get: (t, k) => (k in t || k === "then" ? t[k as keyof PinloPlatform] : async () => undefined) }) as PinloPlatform);
    render(<HomeComposer />);
    fireEvent.change(screen.getByLabelText("New note title"), { target: { value: "Call dentist" } });
    fireEvent.change(screen.getByLabelText("New note body"), { target: { value: "- about Friday" } });
    fireEvent.keyDown(screen.getByLabelText("New note title"), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(createNote.mock.calls[0]![0].body_md).toBe("- about Friday");
    expect(createNote.mock.calls[0]![0].checklist).toBeUndefined();
  });
});
