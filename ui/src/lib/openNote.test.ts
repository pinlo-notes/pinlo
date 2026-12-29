import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import type { Note } from "../types";
import { openNoteById, takeLaunchNote } from "./openNote";

function note(id: string): Note {
  return {
    id,
    kind: "simple",
    title: id,
    body_md: "",
    checklist: [],
    color: "#E8C86A",
    opacity: 1,
    pinned: false,
    on_desktop: true,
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
  } as Note;
}

describe("opening a note from a square on the desktop", () => {
  const realLoad = useNotes.getState().load;

  beforeEach(() => {
    useOverlay.setState({ mode: "none", note: null, siblings: [] });
  });
  afterEach(() => {
    useNotes.setState({ load: realLoad });
    delete window.__PINLO_OPEN_NOTE__;
  });

  it("opens a note this window already has in the View overlay", async () => {
    useNotes.setState({ notes: [note("a"), note("b")] });
    expect(await openNoteById("b")).toBe(true);
    expect(useOverlay.getState().mode).toBe("view");
    expect(useOverlay.getState().note?.id).toBe("b");
  });

  it("reloads once for a note newer than its list", async () => {
    const load = vi.fn(async () => {
      useNotes.setState({ notes: [note("a"), note("fresh")] });
    });
    useNotes.setState({ notes: [note("a")], load });
    expect(await openNoteById("fresh")).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(useOverlay.getState().note?.id).toBe("fresh");
  });

  it("does nothing for a note that no longer exists", async () => {
    useNotes.setState({ notes: [note("a")], load: vi.fn(async () => {}) });
    expect(await openNoteById("gone")).toBe(false);
    expect(useOverlay.getState().mode).toBe("none");
  });

  it("takes the note the shell set at launch exactly once", () => {
    window.__PINLO_OPEN_NOTE__ = "n-42";
    expect(takeLaunchNote()).toBe("n-42");
    expect(takeLaunchNote()).toBeNull();
  });
});
