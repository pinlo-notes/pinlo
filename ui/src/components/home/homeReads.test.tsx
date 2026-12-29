import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import type { Note } from "../../types";
import { useActiveNotes } from "./useActiveNotes";
import { __resetRecent, useRecent } from "./useRecent";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    kind: "simple",
    title: id,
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
    device_id: "t",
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

const listNotes = vi.fn(async () => [note("a")]);

beforeEach(() => {
  listNotes.mockClear();
  __resetRecent();
  __setPlatform({ name: "tauri", listNotes } as unknown as PinloPlatform);
  useNotes.setState({ notes: [] });
});
afterEach(() => {
  cleanup();
  __setPlatform(null);
});

const settle = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
});

/** One change on Home cost three Recent reads and a second read of every note. */
describe("Home's reads at scale", () => {
  it("reads Recent once for the Minimized sheet and Expanded Home together", async () => {
    function Row() {
      useRecent();
      return null;
    }
    render(
      <>
        <Row />
        <Row />
      </>,
    );
    await settle();
    expect(listNotes).toHaveBeenCalledTimes(1);

    // A change in the notes store: one more read, not one per row.
    await act(async () => useNotes.setState({ notes: [note("a"), note("b")] }));
    await settle();
    expect(listNotes).toHaveBeenCalledTimes(2);
  });

  it("works out Expanded Home's active notes from the store, newest first, with no read of its own", async () => {
    let seen: Note[] | null = null;
    function Sections() {
      seen = useActiveNotes().all;
      return null;
    }
    useNotes.setState({
      notes: [
        note("old", { updated_at: 1 }),
        note("archived", { updated_at: 9, archived_at: 9 }),
        note("trashed", { updated_at: 9, trashed_at: 9 }),
        note("new", { updated_at: 5 }),
        note("tie-b", { updated_at: 3 }),
        note("tie-a", { updated_at: 3 }),
      ],
    });
    render(<Sections />);
    await settle();
    expect(seen!.map((n) => n.id)).toEqual(["new", "tie-a", "tie-b", "old"]);
    expect(listNotes).not.toHaveBeenCalled();
  });
});
