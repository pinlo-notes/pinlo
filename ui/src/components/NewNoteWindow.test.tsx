import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import NewNoteWindow from "./NewNoteWindow";
import { floatWindowSize } from "../lib/floatingNote";
import { stageScale } from "../lib/stage";
import { __setPlatform } from "../platform";
import type { PinloPlatform } from "../platform";
import { useCompose } from "../store/compose";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import type { Note, NoteDraft } from "../types";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "new-note",
    kind: "simple",
    title: "",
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

/** Only what the window calls; anything else answers nothing. */
function host(overrides: Partial<PinloPlatform>): PinloPlatform {
  const base: Partial<PinloPlatform> = {
    name: "tauri",
    listTags: async () => [],
    listNoteTags: async () => [],
    tagsForNote: async () => [],
    listNotes: async () => [],
    countNotes: async () => 0,
    listUpcomingReminders: async () => [],
    hasPin: async () => false,
    getSetting: async (key: string) => (key === "compose.color" ? "#9FB5C4" : null),
    markNoteOpened: async () => undefined,
    ...overrides,
  };
  return new Proxy(base, {
    // Not `then`: awaiting the host must not treat it as a promise.
    get: (target, key) =>
      key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined,
  }) as PinloPlatform;
}

afterEach(() => {
  cleanup();
  __setPlatform(null);
  useOverlay.getState().close();
  useOverlay.setState({ addDraft: null });
  useCompose.setState({ loaded: false });
  useNotes.setState({ notes: [] });
  localStorage.clear();
  // jsdom's own window size.
  Object.assign(window, { innerWidth: 1024, innerHeight: 768 });
});

/** The window and its page are gone; what follows is a new window's fresh page. */
function nextWindow(previous: { unmount: () => void }) {
  previous.unmount();
  useOverlay.setState({ mode: "none", note: null, addDraft: null, afterAdd: null });
  useCompose.setState({ loaded: false });
}

describe("NewNoteWindow (Ctrl Shift Alt N)", () => {
  it("over the desktop: the main app's New note form, Show on desktop on, on the composer's paper", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ title: draft.title ?? "" }));
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    const closeNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ createNote, updateNote, closeNewNote }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);

    expect(await screen.findByRole("dialog", { name: "New note" })).toBeTruthy();
    expect(useOverlay.getState().addDraft).toMatchObject({ on_desktop: true, color: "#9FB5C4" });
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Call the bank" } });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));

    await waitFor(() => expect(createNote).toHaveBeenCalled());
    expect(createNote.mock.calls[0]?.[0]).toMatchObject({ title: "Call the bank", on_desktop: true });
    expect(updateNote).not.toHaveBeenCalledWith(expect.objectContaining({ attach: expect.anything() }));
    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());
  });

  it("over an app: Show on desktop off, and the saved note is attached to that app", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ title: draft.title ?? "" }));
    const updateNote = vi.fn(async (patch: { id: string }) => note({ id: patch.id }));
    __setPlatform(host({ createNote, updateNote }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=0&attach=code.exe&label=Code")} />);

    await screen.findByRole("dialog", { name: "New note" });
    expect(useOverlay.getState().addDraft?.on_desktop).toBe(false);
    // Which app it is for, in either form.
    expect(screen.getByText("For Code")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /complex/i }));
    await waitFor(() => expect(useOverlay.getState().addDraft?.kind).toBe("complex"));
    expect(screen.getByText("For Code")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Fix the build" } });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));

    await waitFor(() =>
      expect(updateNote).toHaveBeenCalledWith({
        id: "new-note",
        attach: { platform: "windows", target: "code.exe", label: "Code" },
      }),
    );
  });

  it("the Drawer's New note: a blank form, Simple or Complex, nothing saved yet", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ title: draft.title ?? "" }));
    __setPlatform(host({ createNote }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);

    await screen.findByRole("dialog", { name: "New note" });
    expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("");
    expect(document.querySelector("[data-adding-for]")).toBeNull();
    expect(screen.getByRole("radio", { name: /simple/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /complex/i }));
    await waitFor(() => expect(useOverlay.getState().addDraft).toMatchObject({ kind: "complex", on_desktop: true }));
    expect(createNote).not.toHaveBeenCalled();
  });

  it("a new note floats: no blurred screen, the window sized to the form, again for Complex", async () => {
    const fitNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ fitNewNote }));
    // The window still covers a 1920 x 1040 work area: the overlay's scale.
    Object.assign(window, { innerWidth: 1920, innerHeight: 1040 });
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1&float=1")} />);

    const dialog = await screen.findByRole("dialog", { name: "New note" });
    expect(dialog.closest('[role="presentation"]')).toBeNull();
    expect(dialog.closest("[data-floating-note]")).toBeTruthy();
    expect(dialog.querySelector("header")?.getAttribute("data-tauri-drag-region")).toBe("deep");
    const k = stageScale(1920, 1040);
    await waitFor(() => expect(fitNewNote).toHaveBeenCalledWith(floatWindowSize("simple", k)));

    // The page now fills a window of that size; Complex keeps its scale.
    const simple = floatWindowSize("simple", k);
    Object.assign(window, { innerWidth: simple.width, innerHeight: simple.height });
    fireEvent(window, new Event("resize"));
    // To Complex: the switch shows it at once, the window grows
    // (animated), and the form changes only once it has the room.
    let grown = () => {};
    fitNewNote.mockImplementationOnce(() => new Promise<undefined>((done) => (grown = () => done(undefined))));
    fireEvent.click(screen.getByRole("radio", { name: /complex/i }));
    await waitFor(() => expect(fitNewNote).toHaveBeenCalledTimes(2));
    const [complex] = fitNewNote.mock.calls[1] as unknown as [ReturnType<typeof floatWindowSize>];
    expect(complex.width).toBeCloseTo(floatWindowSize("complex", k).width, -1);
    expect(complex.minWidth).toBe(floatWindowSize("complex", k).minWidth);
    expect(complex.animate).toBe(true);
    expect(screen.getByRole("radio", { name: /complex/i }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Paper")).toBeNull();
    const big = floatWindowSize("complex", k);
    Object.assign(window, { innerWidth: big.width, innerHeight: big.height });
    fireEvent(window, new Event("resize"));
    grown();
    expect(await screen.findByText("Paper")).toBeTruthy();

    // Back to Simple: the form changes first, then the window shrinks round it.
    let shrunk = () => {};
    fitNewNote.mockImplementationOnce(() => new Promise<undefined>((done) => (shrunk = () => done(undefined))));
    fireEvent.click(screen.getByRole("radio", { name: /simple/i }));
    await waitFor(() => expect(screen.queryByText("Paper")).toBeNull());
    expect(fitNewNote).toHaveBeenCalledTimes(3);
    const [back] = fitNewNote.mock.calls[2] as unknown as [ReturnType<typeof floatWindowSize>];
    expect(back).toEqual({ ...floatWindowSize("simple", k), animate: true });
    shrunk();
  });

  it("a square's note over the desktop: View, then Edit, and the window closes when it does", async () => {
    const recipe = note({ id: "n7", title: "Pancakes", body_md: "flour, eggs, milk" });
    const closeNewNote = vi.fn(async () => undefined);
    const createNote = vi.fn();
    __setPlatform(host({ listNotes: async () => [recipe], closeNewNote, createNote }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&note=n7")} />);

    expect(await screen.findByRole("dialog", { name: "Pancakes" })).toBeTruthy();
    expect(useOverlay.getState().mode).toBe("view");
    expect(screen.getByText("flour, eggs, milk")).toBeTruthy();
    expect(createNote).not.toHaveBeenCalled();

    // Edit is there, as in the app.
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
    expect(await screen.findByLabelText("Note title")).toBeTruthy();
    expect(useOverlay.getState().mode).toBe("edit");
    expect(closeNewNote).not.toHaveBeenCalled();

    // Closing the overlay closes the window.
    useOverlay.getState().close();
    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());
  });

  it("a square's Set emoji… over the desktop: the Edit form, at the emoji field", async () => {
    const recipe = note({ id: "n7", title: "Pancakes" });
    __setPlatform(host({ listNotes: async () => [recipe] }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&note=n7&emoji=1")} />);

    expect(await screen.findByLabelText("Note emoji")).toBeTruthy();
    expect(useOverlay.getState().mode).toBe("edit");
  });

  it("a click on a square's peek: the note's Edit form over the desktop, at once", async () => {
    const recipe = note({ id: "n7", title: "Pancakes", body_md: "flour" });
    __setPlatform(host({ listNotes: async () => [recipe] }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&note=n7&edit=1")} />);

    expect(await screen.findByLabelText("Note title")).toBeTruthy();
    expect(useOverlay.getState().mode).toBe("edit");
    expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("Pancakes");
  });

  it("a note that is gone closes the window", async () => {
    const closeNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ listNotes: async () => [], closeNewNote }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&note=missing")} />);
    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());
  });

  it("Esc keeps the draft: the next New note window brings it back", async () => {
    const closeNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ closeNewNote }));
    const first = render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);
    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.click(screen.getByRole("radio", { name: /complex/i }));
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Half a thought" } });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());

    nextWindow(first);
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=0&attach=code.exe&label=Code")} />);
    await screen.findByRole("dialog", { name: "New note" });
    await waitFor(() => expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("Half a thought"));
    expect(useOverlay.getState().addDraft?.kind).toBe("complex");
    // Where it goes follows the window it is saved from: this one is over an app.
    expect(useOverlay.getState().addDraft?.on_desktop).toBe(false);
  });

  it("a click outside keeps it too, and Save clears it", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ title: draft.title ?? "" }));
    const closeNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ createNote, closeNewNote }));
    const first = render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);
    const dialog = await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Pick up the parcel" } });
    const backdrop = dialog.closest('[role="presentation"]') as HTMLElement;
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());

    nextWindow(first);
    const second = render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);
    await screen.findByRole("dialog", { name: "New note" });
    await waitFor(() =>
      expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("Pick up the parcel"),
    );
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() => expect(createNote).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(closeNewNote).toHaveBeenCalledTimes(2));

    nextWindow(second);
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);
    await screen.findByRole("dialog", { name: "New note" });
    expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("");
  });

  it("Discard clears the kept draft", async () => {
    const closeNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ closeNewNote }));
    const first = render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);
    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Never mind" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());

    nextWindow(first);
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);
    await screen.findByRole("dialog", { name: "New note" });
    expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("");
  });

  it("Discard closes the window without writing anything", async () => {
    const createNote = vi.fn(async () => note());
    const closeNewNote = vi.fn(async () => undefined);
    __setPlatform(host({ createNote, closeNewNote }));
    render(<NewNoteWindow params={new URLSearchParams("compose=1&desktop=1")} />);

    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(closeNewNote).toHaveBeenCalled());
    expect(createNote).not.toHaveBeenCalled();
  });
});
