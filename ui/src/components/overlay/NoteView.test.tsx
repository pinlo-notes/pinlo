import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { usePinSession } from "../../store/pin";
import { useReminders } from "../../store/reminders";
import type { Note, NotePatch } from "../../types";
import NoteOverlay from "./NoteOverlay";
import { SharedUndoToast } from "../UndoToast";
import { useUndo } from "../../store/undo";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "Pick these up after work.",
    checklist: [
      { id: "c1", text: "Beef, 1 kg", done: true },
      { id: "c2", text: "Chicken", done: false },
    ],
    color: "#E8C86A",
    opacity: 1,
    pinned: true,
    on_desktop: false,
    locked: false,
    created_at: Date.now() - 3 * 86_400_000,
    updated_at: Date.now() - 2 * 3_600_000,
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

/**
 * Only what View touches is written out; every other platform call is a
 * harmless no-op, so the test states what it relies on and nothing else.
 */
function stubPlatform(overrides: Partial<PinloPlatform>): PinloPlatform {
  const base: Partial<PinloPlatform> = {
    name: "web",
    hasDesktopSurfaces: false,
    listNotes: async () => [],
    countNotes: async () => 0,
    listUpcomingReminders: async () => [],
    // The Edit form's tag picker reads these; the catch-all `undefined` made
    // it throw after the PIN test opened Edit.
    tagsForNote: async () => [],
    listTags: async () => [],
    ...overrides,
  };
  return new Proxy(base, {
    // `then` must stay undefined: the store awaits the platform object, and a
    // catch-all `then` would make it a thenable that never resolves.
    get: (target, key) =>
      key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined,
  }) as PinloPlatform;
}

const updates: NotePatch[] = [];

beforeEach(() => {
  updates.length = 0;
  useReminders.setState({ upcoming: [] });
  useNotes.setState({ notes: [] });
  __setPlatform(
    stubPlatform({
      updateNote: async (patch) => {
        updates.push(patch);
        return { ...note(), ...patch } as Note;
      },
      archiveNote: vi.fn(async () => note()),
      trashNote: vi.fn(async () => note()),
    }),
  );
});

afterEach(() => {
  cleanup();
  useOverlay.getState().close();
  useUndo.getState().dismiss();
  __setPlatform(null);
});

describe("View note overlay", () => {
  it("shows the note, its meta strip, and checklist progress", () => {
    useOverlay.getState().view(note());
    render(<NoteOverlay />);

    expect(screen.getByRole("dialog", { name: "Groceries" })).toBeTruthy();
    expect(screen.getByText("Pinned")).toBeTruthy();
    expect(screen.getByText("Pick these up after work.")).toBeTruthy();
    expect(screen.getByText("1 of 2 done")).toBeTruthy();
    expect(screen.getByText(/Edited 2 hours ago · Created/)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");
  });

  it("draws the meta strip in the paper's title ink (the 71 % step was 2.9-3.6:1 there)", () => {
    useOverlay.getState().view(note({ color: "#E0A878" }));
    render(<NoteOverlay />);
    const strip = screen.getByText("Pinned").closest("header")!;
    expect(strip.style.color).toBe("rgb(46, 29, 14)"); // Amber's ink, #2E1D0E
  });

  it("renders a Complex note's Markdown and never its raw HTML", () => {
    useOverlay.getState().view(note({ kind: "complex", body_md: "## Agenda\n\n**bold** <img src=x onerror=alert(1)>" }));
    render(<NoteOverlay />);

    expect(screen.getByRole("heading", { name: "Agenda" })).toBeTruthy();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(document.querySelector("img")).toBeNull();
  });

  it("draws a ticked checklist item in the body ink, as an open one (the label step was 2.81-3.38:1)", () => {
    useOverlay.getState().view(note());
    render(<NoteOverlay />);
    const done = screen.getByText("Beef, 1 kg");
    const open = screen.getByText("Chicken");
    expect(done.className).toContain("line-through");
    expect(done.style.color).not.toBe("");
    expect(done.style.color).toBe(open.style.color);
  });

  it("ticks a checklist item in place", async () => {
    useOverlay.getState().view(note());
    render(<NoteOverlay />);

    fireEvent.click(screen.getByLabelText("Chicken"));
    await waitFor(() => expect(updates.length).toBe(1));
    expect(updates[0]?.checklist?.find((item) => item.id === "c2")?.done).toBe(true);
  });

  it("answers its keys: E edits, P pins, arrows step, Esc closes", async () => {
    const first = note();
    const second = note({ id: "n2", title: "Water the plants" });
    useOverlay.getState().view(first, [first, second]);
    render(<NoteOverlay />);

    expect(screen.getByRole("button", { name: "Next note: Water the plants" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Previous note/ })).toBeNull();

    fireEvent.keyDown(window, { key: "p" });
    await waitFor(() => expect(updates[0]?.pinned).toBe(false));

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(useOverlay.getState().note?.id).toBe("n2"));

    fireEvent.keyDown(window, { key: "e" });
    expect(useOverlay.getState().mode).toBe("edit");

    useOverlay.getState().view(first);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useOverlay.getState().mode).toBe("none");
  });

  it("archives and trashes from the dock, closing the overlay", async () => {
    useOverlay.getState().view(note());
    render(<NoteOverlay />);

    fireEvent.click(screen.getByRole("button", { name: "Move to trash" }));
    await waitFor(() => expect(useOverlay.getState().mode).toBe("none"));
  });

  it("offers Undo after Move to trash, and Undo restores the note", async () => {
    const restoreNote = vi.fn(async () => note());
    __setPlatform(stubPlatform({ trashNote: vi.fn(async () => note()), restoreNote }));
    useOverlay.getState().view(note());
    render(
      <>
        <NoteOverlay />
        <SharedUndoToast />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Move to trash" }));
    const toast = await screen.findByText(/Moved “Groceries” to Trash/);
    expect(toast).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(restoreNote).toHaveBeenCalledWith("n1"));
    expect(screen.queryByText(/Moved “Groceries” to Trash/)).toBeNull();
  });

  it("offers Undo after Archive", async () => {
    const unarchiveNote = vi.fn(async () => note());
    __setPlatform(stubPlatform({ archiveNote: vi.fn(async () => note()), unarchiveNote }));
    useOverlay.getState().view(note());
    render(
      <>
        <NoteOverlay />
        <SharedUndoToast />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await screen.findByText(/Archived “Groceries”/);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(unarchiveNote).toHaveBeenCalledWith("n1"));
  });

  it("opens a note's web links in the browser: the title, a Simple body, a Complex note's Markdown", async () => {
    const openUrl = vi.fn(async () => undefined);
    __setPlatform(stubPlatform({ openUrl }));
    useOverlay.getState().view(note({ title: "https://github.com/x/y/issues/42", body_md: "See https://example.com for it.", checklist: [] }));
    const { unmount } = render(<NoteOverlay />);
    fireEvent.click(screen.getByRole("link", { name: "https://example.com" }));
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.com"));
    fireEvent.click(screen.getByRole("link", { name: "https://github.com/x/y/issues/42" }));
    await waitFor(() => expect(openUrl).toHaveBeenLastCalledWith("https://github.com/x/y/issues/42"));
    // Still the same note in View: a link click does not reach the overlay.
    expect(useOverlay.getState().mode).toBe("view");
    unmount();

    useOverlay.getState().view(note({ kind: "complex", title: "Docs", body_md: "Read [the guide](https://example.com/guide)", checklist: [] }));
    render(<NoteOverlay />);
    fireEvent.click(await screen.findByRole("link", { name: "the guide" }));
    await waitFor(() => expect(openUrl).toHaveBeenLastCalledWith("https://example.com/guide"));
  });

  it("hides desktop-only actions on the web build", () => {
    useOverlay.getState().view(note());
    render(<NoteOverlay />);

    expect(screen.queryByRole("button", { name: "Export…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Archive" })).toBeTruthy();
  });

  describe("a locked note", () => {
    const locked = note({ locked: true });

    function host(checkPin: (pin: string) => Promise<boolean>) {
      __setPlatform(
        stubPlatform({
          hasDesktopSurfaces: true,
          checkPin,
          updateNote: async (patch) => ({ ...locked, ...patch }) as Note,
        }),
      );
    }

    async function enterPin() {
      fireEvent.change(screen.getByLabelText("Enter PIN to unlock"), { target: { value: "2468" } });
      fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
      await screen.findByText("Pick these up after work.");
    }

    afterEach(() => usePinSession.setState({ unlockedNote: null }));

    it("waits on its PIN: the field has the keys, and there is no Edit or Export yet", async () => {
      host(async () => false);
      useOverlay.getState().view(locked);
      render(<NoteOverlay />);

      const field = screen.getByLabelText("Enter PIN to unlock");
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(screen.queryByText("Pick these up after work.")).toBeNull();
      expect((screen.getByRole("button", { name: /^Edit/ }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByRole("button", { name: "Export…" })).toBeNull();
    });

    it("once the PIN is in, Edit opens the form; Esc there locks it, and it asks again", async () => {
      host(async () => true);
      useOverlay.getState().view(locked);
      render(<NoteOverlay />);

      await enterPin();
      await screen.findByRole("button", { name: "Export…" });
      fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
      await waitFor(() => expect(useOverlay.getState().mode).toBe("edit"));

      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(useOverlay.getState().mode).toBe("none"));
      expect(usePinSession.getState().unlockedNote).toBeNull();

      useOverlay.getState().edit(locked);
      await screen.findByLabelText("Enter PIN to unlock");
      expect(useOverlay.getState().mode).toBe("view");
    });

    it("Esc from View locks it too", async () => {
      host(async () => true);
      useOverlay.getState().view(locked);
      render(<NoteOverlay />);

      await enterPin();
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(useOverlay.getState().mode).toBe("none"));
      expect(usePinSession.getState().unlockedNote).toBeNull();
    });
  });
});

/** The corner shortcut hints that are showing (components/ShortcutHint). */
function shownHints(): string[] {
  return [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent ?? "");
}

describe("the View's shortcut hint", () => {
  it("names E, P and the arrows while the View has focus, beside its own Esc to close", () => {
    const first = note();
    const second = note({ id: "n2", title: "Water the plants" });
    useOverlay.getState().view(first, [first, second]);
    render(<NoteOverlay />);
    expect(shownHints()).toEqual(["E edit · P unpin · ← → next"]);
    expect(screen.getByText("Esc to close")).toBeTruthy();
  });

  it("takes A archive for the arrows when the note has no neighbour", () => {
    useOverlay.getState().view(note({ pinned: false }));
    render(<NoteOverlay />);
    expect(shownHints()).toEqual(["E edit · P pin · A archive"]);
  });
});
