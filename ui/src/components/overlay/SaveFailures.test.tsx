import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { usePinSession } from "../../store/pin";
import { useReminders } from "../../store/reminders";
import type { Note, NoteDraft, NoteImage, NotePatch } from "../../types";
import NoteOverlay from "./NoteOverlay";
import { flushNoteForms, RETRY_MS } from "./useNoteForm";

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

function picture(id: string): NoteImage {
  return { id, file: `${id}.png`, width: 10, height: 10 };
}

const created: NoteDraft[] = [];
const patches: NotePatch[] = [];
let host: Partial<PinloPlatform>;

function install(overrides: Partial<PinloPlatform>): void {
  host = {
    name: "tauri",
    hasDesktopSurfaces: false,
    listNotes: async () => [],
    countNotes: async () => 0,
    listUpcomingReminders: async () => [],
    tagsForNote: async () => [],
    imagesFolder: async () => "C:/images",
    createNote: vi.fn(async (draft: NoteDraft) => {
      created.push(draft);
      return note({ id: "new", ...draft } as Partial<Note>);
    }),
    updateNote: vi.fn(async (patch: NotePatch) => {
      patches.push(patch);
      return note(patch as Partial<Note>);
    }),
    ...overrides,
  };
  __setPlatform(
    new Proxy(host, {
      get: (target, key) =>
        key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined,
    }) as PinloPlatform,
  );
}

beforeEach(() => {
  created.length = 0;
  patches.length = 0;
  useNotes.setState({ notes: [], error: null });
  useReminders.setState({ upcoming: [] });
  usePinSession.setState({ hasPin: false, unlockedNote: null });
  useOverlay.getState().close();
  useOverlay.getState().setAddDraft(null);
  install({});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Opens the Add form with a title and a reminder an hour ahead. */
async function addWithReminder(): Promise<void> {
  useOverlay.getState().add("#E8C86A", { title: "Call the bank" });
  useOverlay.getState().setAddDraft({
    ...useOverlay.getState().addDraft!,
    reminder_at: Date.now() + 3_600_000,
  });
  render(<NoteOverlay />);
  await screen.findByLabelText("Note title");
}

// Save made the note, then added the reminder, tags and the rest one
// by one. A step that failed left the Add form open on its draft, so a second
// Save made the note twice.
describe("Save, when a step after the note is made fails", () => {
  it("clears the draft, opens the new note's Edit and says what didn't follow", async () => {
    install({ createReminder: vi.fn(async () => Promise.reject("the scheduler is busy")) });
    await addWithReminder();

    fireEvent.click(screen.getByRole("button", { name: /^Save note/ }));

    await waitFor(() => expect(useOverlay.getState().mode).toBe("edit"));
    expect(created).toHaveLength(1);
    expect(useOverlay.getState().note?.id).toBe("new");
    expect(useOverlay.getState().addDraft).toBeNull();
    expect(await screen.findByText("Saved, but its reminder couldn't be added. Add it again here.")).toBeTruthy();
    // Edit has no Save: Ctrl+Enter finishes it, and nothing is made twice.
    expect(screen.queryByRole("button", { name: /^Save note/ })).toBeNull();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(useOverlay.getState().mode).toBe("none");
    expect(created).toHaveLength(1);
  });

  it("names every step that didn't take, and still does the ones that can", async () => {
    install({
      createReminder: vi.fn(async () => Promise.reject(new Error("no"))),
      setNoteTags: vi.fn(async () => Promise.reject(new Error("no"))),
    });
    useOverlay.getState().add("#E8C86A", { title: "Trip" });
    useOverlay.getState().setAddDraft({
      ...useOverlay.getState().addDraft!,
      reminder_at: Date.now() + 3_600_000,
      tag_ids: ["t1"],
      images: [picture("p1")],
    });
    render(<NoteOverlay />);
    fireEvent.click(await screen.findByRole("button", { name: /^Save note/ }));

    expect(await screen.findByText("Saved, but its reminder and tags couldn't be added. Add them again here.")).toBeTruthy();
    expect(patches.some((patch) => patch.images?.[0]?.id === "p1")).toBe(true);
  });

  it("an attachment that doesn't take is named too", async () => {
    install({});
    useOverlay.getState().add("#E8C86A", { title: "For Notepad" });
    useOverlay.getState().setAfterAdd(async () => false);
    render(<NoteOverlay />);
    fireEvent.click(await screen.findByRole("button", { name: /^Save note/ }));
    expect(await screen.findByText("Saved, but its app attachment couldn't be added. Add it again here.")).toBeTruthy();
    expect(created).toHaveLength(1);
  });

  it("a locked note opens its Edit straight away: what was typed is already on screen", async () => {
    usePinSession.setState({ hasPin: true });
    install({ createReminder: vi.fn(async () => Promise.reject(new Error("no"))) });
    useOverlay.getState().add("#E8C86A", { title: "Bank PIN hint" });
    useOverlay.getState().setAddDraft({
      ...useOverlay.getState().addDraft!,
      locked: true,
      reminder_at: Date.now() + 3_600_000,
    });
    render(<NoteOverlay />);
    fireEvent.click(await screen.findByRole("button", { name: /^Save note/ }));
    await waitFor(() => expect(useOverlay.getState().mode).toBe("edit"));
    expect(patches.some((patch) => patch.locked === true)).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Note title").value).toBe("Bank PIN hint");
  });

  it("everything taking closes the form, as before, with no word", async () => {
    install({ createReminder: vi.fn(async () => null as never) });
    await addWithReminder();
    fireEvent.click(screen.getByRole("button", { name: /^Save note/ }));
    await waitFor(() => expect(useOverlay.getState().mode).toBe("none"));
    expect(created).toHaveLength(1);
  });

  it("a note that couldn't be made keeps its draft, and the form says so", async () => {
    install({ createNote: vi.fn(async () => Promise.reject("the database is locked")) });
    await addWithReminder();
    fireEvent.click(screen.getByRole("button", { name: /^Save note/ }));
    expect(await screen.findByText("The note couldn't be saved. Try Save again.")).toBeTruthy();
    expect(useOverlay.getState().mode).toBe("add");
    expect(useOverlay.getState().addDraft?.title).toBe("Call the bank");
  });
});

/** Opens Edit on a note and types a new title, without waiting for the debounce. */
async function typeInEdit(): Promise<void> {
  const existing = note();
  useNotes.setState({ notes: [existing] });
  useOverlay.getState().edit(existing);
  render(<NoteOverlay />);
  fireEvent.change(await screen.findByLabelText("Note title"), { target: { value: "Groceries and stamps" } });
}

// The Edit form took a write as saved before it returned. A failed
// write showed "Saved", wasn't tried again for the same text, and the flush on
// close skipped it.
describe("an Edit write that fails", () => {
  it("is not shown as saved, and the next flush writes it again", async () => {
    let fail = true;
    install({
      updateNote: vi.fn(async (patch: NotePatch) => {
        patches.push(patch);
        if (fail) throw new Error("disk full");
        return note(patch as Partial<Note>);
      }),
    });
    await typeInEdit();

    await act(() => flushNoteForms());
    expect(patches).toHaveLength(1);
    expect(await screen.findByText(/^Not saved · trying again/)).toBeTruthy();
    expect(screen.queryByText(/^Saved/)).toBeNull();

    fail = false;
    await act(() => flushNoteForms());
    expect(patches).toHaveLength(2);
    expect(patches[1]).toMatchObject({ id: "n1", title: "Groceries and stamps" });
    expect(await screen.findByText(/^Saved · /)).toBeTruthy();
  });

  it("is tried again on its own, a few seconds later", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fail = true;
    install({
      updateNote: vi.fn(async (patch: NotePatch) => {
        patches.push(patch);
        if (fail) throw new Error("disk full");
        return note(patch as Partial<Note>);
      }),
    });
    await typeInEdit();
    await act(() => flushNoteForms());
    expect(patches).toHaveLength(1);

    fail = false;
    await act(() => vi.advanceTimersByTimeAsync(RETRY_MS + 50));
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(await screen.findByText(/^Saved · /)).toBeTruthy();
  });

  it("a write still on its way is not sent twice by the flush", async () => {
    let release: (() => void) | null = null;
    install({
      updateNote: vi.fn(async (patch: NotePatch) => {
        patches.push(patch);
        await new Promise<void>((resolve) => (release = resolve));
        return note(patch as Partial<Note>);
      }),
    });
    await typeInEdit();
    const first = flushNoteForms();
    const second = flushNoteForms();
    await waitFor(() => expect(release).not.toBeNull());
    release!();
    await act(async () => {
      await first;
      await second;
    });
    expect(patches).toHaveLength(1);
  });
});

/** Drops `files` on the page, as a file dragged from Explorer arrives. */
function drop(files: File[]): void {
  const event = new Event("drop");
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  window.dispatchEvent(event);
}

function png(name: string): File {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
}

// A picture that couldn't be added (over 40 MB, a file Pinlo can't
// read, or past a note's 24) vanished without a word.
describe("a picture that can't be added", () => {
  it("is named on the form, with why", async () => {
    install({ importImageBytes: vi.fn(async () => Promise.reject("that picture is over 40 MB")) });
    useOverlay.getState().add("#E8C86A", { title: "Holiday" });
    render(<NoteOverlay />);
    await screen.findByLabelText("Note title");

    drop([png("huge.png")]);
    expect(await screen.findByText("1 picture couldn't be added (over 40 MB)")).toBeTruthy();
    expect(useOverlay.getState().addDraft?.images ?? []).toHaveLength(0);
  });

  it("the ones that can be added are, and the rest are counted", async () => {
    let n = 0;
    install({
      importImageBytes: vi.fn(async () => {
        n += 1;
        if (n === 2) throw new Error("that file is not a PNG, JPEG, GIF, WebP or BMP picture");
        if (n === 3) throw "that picture is over 40 MB";
        return picture(`p${n}`);
      }),
    });
    useOverlay.getState().add("#E8C86A", { title: "Holiday" });
    render(<NoteOverlay />);
    await screen.findByLabelText("Note title");

    drop([png("a.png"), png("b.png"), png("c.png")]);
    expect(
      await screen.findByText("2 pictures couldn't be added (not a PNG, JPEG, GIF, WebP or BMP; over 40 MB)"),
    ).toBeTruthy();
    expect(useOverlay.getState().addDraft?.images?.map((image) => image.id)).toEqual(["p1"]);
  });

  it("past the 24 a note holds, the extra ones are counted", async () => {
    let n = 0;
    install({ importImageBytes: vi.fn(async () => picture(`new${(n += 1)}`)) });
    useOverlay.getState().add("#E8C86A", { title: "Mood board" });
    useOverlay.getState().setAddDraft({
      ...useOverlay.getState().addDraft!,
      images: Array.from({ length: 23 }, (_, i) => picture(`old${i}`)),
    });
    render(<NoteOverlay />);
    await screen.findByLabelText("Note title");

    drop([png("a.png"), png("b.png"), png("c.png")]);
    expect(await screen.findByText("2 pictures couldn't be added (a note holds 24 at most)")).toBeTruthy();
    expect(useOverlay.getState().addDraft?.images).toHaveLength(24);
  });

  it("the word goes once the next pictures are all added", async () => {
    let fail = true;
    install({
      importImageBytes: vi.fn(async () => {
        if (fail) throw "that picture is over 40 MB";
        return picture("ok");
      }),
    });
    useOverlay.getState().add("#E8C86A", { title: "Holiday" });
    render(<NoteOverlay />);
    await screen.findByLabelText("Note title");
    drop([png("huge.png")]);
    await screen.findByText("1 picture couldn't be added (over 40 MB)");

    fail = false;
    drop([png("small.png")]);
    await waitFor(() => expect(screen.queryByText(/couldn't be added/)).toBeNull());
  });
});
