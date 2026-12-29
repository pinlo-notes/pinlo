import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { flushOnClose } from "../../lib/flushOnClose";
import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { usePinSession } from "../../store/pin";
import { useReminders } from "../../store/reminders";
import type { Note, NotePatch } from "../../types";
import NoteOverlay from "./NoteOverlay";
import { flushNoteForms } from "./useNoteForm";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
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

const patches: NotePatch[] = [];

beforeEach(() => {
  patches.length = 0;
  useNotes.setState({ notes: [] });
  useReminders.setState({ upcoming: [] });
  usePinSession.setState({ hasPin: false });
  useOverlay.getState().close();
  const base: Partial<PinloPlatform> = {
    name: "web",
    hasDesktopSurfaces: false,
    listNotes: async () => [],
    countNotes: async () => 0,
    listUpcomingReminders: async () => [],
    tagsForNote: async () => [],
    updateNote: vi.fn(async (patch: NotePatch) => {
      patches.push(patch);
      return note(patch as Partial<Note>);
    }),
  };
  __setPlatform(
    new Proxy(base, {
      get: (target, key) =>
        key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined,
    }) as PinloPlatform,
  );
});

afterEach(cleanup);

/** Opens Edit on a note and types a new title, without waiting for the debounce. */
async function typeInEdit(): Promise<void> {
  const existing = note();
  useNotes.setState({ notes: [existing] });
  useOverlay.getState().edit(existing);
  render(<NoteOverlay />);
  fireEvent.change(await screen.findByLabelText("Note title"), { target: { value: "Groceries and stamps" } });
}

// Edit writes 400 ms after the last change and flushes when the
// form unmounts. Closing the window (Alt+F4, the taskbar) destroys the page
// first, so whatever was typed in those 400 ms was lost.
describe("an edit still waiting when the window closes", () => {
  it("is written by flushNoteForms, before the debounce would have", async () => {
    await typeInEdit();
    expect(patches).toHaveLength(0);
    await flushNoteForms();
    expect(patches.at(-1)).toMatchObject({ id: "n1", title: "Groceries and stamps" });
  });

  it("is written when the window asks to close, before it is let go", async () => {
    let handler: (() => Promise<void>) | null = null;
    const window = { onCloseRequested: vi.fn(async (h: () => Promise<void>) => ((handler = h), () => undefined)) };
    await flushOnClose(window);
    expect(window.onCloseRequested).toHaveBeenCalledTimes(1);

    await typeInEdit();
    await handler!();
    expect(patches.at(-1)).toMatchObject({ id: "n1", title: "Groceries and stamps" });
  });

  it("writes nothing twice: the debounce after a flush finds nothing new", async () => {
    await typeInEdit();
    await flushNoteForms();
    const written = patches.length;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await waitFor(() => expect(patches.length).toBe(written));
  });
});
