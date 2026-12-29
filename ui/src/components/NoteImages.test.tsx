import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __resetImagesFolder, isImagePath, withImages } from "../lib/images";
import { __setPlatform, type PinloPlatform } from "../platform";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import type { Note, NoteDraft, NoteImage, NotePatch } from "../types";
import NoteOverlay from "./overlay/NoteOverlay";
import { gridColumns } from "./NoteImages";

/** Images in notes: added, pasted, dropped, shown. */

const picture = (id: string, width = 640, height = 480): NoteImage => ({ id, file: `${id}.png`, width, height });

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Moodboard",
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
  const pickImages = vi.fn(async () => [picture("p1")]);
  const importImageBytes = vi.fn(async () => picture("pasted"));
  const importImage = vi.fn(async (path: string) => picture(path.includes("b") ? "dropped-b" : "dropped-a"));
  const base: Partial<PinloPlatform> = {
    name: "tauri",
    updateNote,
    pickImages,
    importImageBytes,
    importImage,
    // A desktop host has a folder (jsdom has no asset protocol, so pictures
    // still draw as placeholders).
    imagesFolder: async () => "C:/pinlo/images",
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
  return { updateNote, pickImages, importImageBytes, importImage };
}

afterEach(() => {
  cleanup();
  useOverlay.getState().close();
  useOverlay.setState({ addDraft: null });
  useNotes.setState({ notes: [] });
  __setPlatform(null);
  __resetImagesFolder();
});

describe("images in notes", () => {
  it("draws Add image and its hint in the paper's ink, not dimmed (3.3 and 2.2:1)", async () => {
    host();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));
    const button = await screen.findByRole("button", { name: "Add image" });
    expect(button.className).not.toMatch(/(^|\s)opacity-\d/);
    for (const part of button.querySelectorAll("span")) expect(part.className).not.toMatch(/(^|\s)opacity-\d/);
  });

  it("where there is no images folder (the web build), the form offers no Add image", async () => {
    const { pickImages } = host({ name: "web", imagesFolder: async () => null });
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));
    await screen.findByRole("textbox", { name: "Note title" });
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Add image" })).toBeNull();
    expect(screen.queryByText("· or paste / drop")).toBeNull();
    expect(pickImages).not.toHaveBeenCalled();
  });

  it("Edit: Add image picks pictures, × takes one out, both saved", async () => {
    const { updateNote, pickImages } = host();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note({ images: [picture("old")] })));
    fireEvent.click(await screen.findByRole("button", { name: "Add image" }));
    await waitFor(() => expect(pickImages).toHaveBeenCalled());
    await waitFor(
      () => expect(updateNote).toHaveBeenLastCalledWith(expect.objectContaining({ images: [picture("old"), picture("p1")] })),
      { timeout: 2000 },
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove picture 1" }));
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith(expect.objectContaining({ images: [picture("p1")] })), {
      timeout: 2000,
    });
  });

  it("a picture pasted on the form is imported and added; text pastes as text", async () => {
    const { updateNote, importImageBytes } = host();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));
    const body = await screen.findByLabelText("Note body");
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    fireEvent.paste(body, { clipboardData: { files: [file], getData: () => "" } });
    await waitFor(() => expect(importImageBytes).toHaveBeenCalledWith("iVBORw=="));
    await waitFor(() => expect(updateNote).toHaveBeenLastCalledWith(expect.objectContaining({ images: [picture("pasted")] })), {
      timeout: 2000,
    });
    importImageBytes.mockClear();
    fireEvent.paste(body, { clipboardData: { files: [], getData: () => "words" } });
    expect(importImageBytes).not.toHaveBeenCalled();
  });

  it("pictures dropped on the window are imported; other files are left alone", async () => {
    const { updateNote, importImageBytes } = host();
    importImageBytes.mockImplementationOnce(async () => picture("dropped-a")).mockImplementationOnce(async () => picture("dropped-b"));
    render(<NoteOverlay />);
    act(() => useOverlay.getState().edit(note()));
    await screen.findByLabelText("Note body");
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const files = [
      new File([bytes], "a.PNG", { type: "image/png" }),
      new File(["words"], "notes.txt", { type: "text/plain" }),
      new File([bytes], "b.jpg", { type: "" }),
    ];
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files, types: ["Files"] } });
    act(() => void window.dispatchEvent(drop));
    await waitFor(() => expect(importImageBytes).toHaveBeenCalledTimes(2));
    await waitFor(
      () =>
        expect(updateNote).toHaveBeenLastCalledWith(
          expect.objectContaining({ images: [picture("dropped-a"), picture("dropped-b")] }),
        ),
      { timeout: 2000 },
    );
  });

  it("New note: pictures are saved with it, and a draft of only pictures is kept", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "made", title: draft.title ?? "" }));
    const { updateNote } = host({ createNote });
    render(<NoteOverlay />);
    act(() => useOverlay.getState().add("#E8C86A"));
    fireEvent.click(await screen.findByRole("button", { name: "Add image" }));
    await waitFor(() => expect(useOverlay.getState().addDraft?.images).toEqual([picture("p1")]));
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() => expect(createNote).toHaveBeenCalled());
    await waitFor(() => expect(updateNote).toHaveBeenCalledWith({ id: "made", images: [picture("p1")] }));
  });

  it("View shows every picture, and none behind a PIN", async () => {
    host();
    const { container } = render(<NoteOverlay />);
    act(() => useOverlay.getState().view(note({ images: [picture("a"), picture("b", 300, 900)] })));
    await screen.findByRole("group", { name: "Pictures" });
    expect(container.querySelectorAll("[data-note-image]")).toHaveLength(2);
    act(() => useOverlay.getState().close());
    act(() => useOverlay.getState().view(note({ locked: true, images: [picture("a")] })));
    await waitFor(() => expect(container.querySelector("[data-note-image]")).toBeNull());
  });
});

describe("pictures in View", () => {
  it("small at their own shape, the text under them; a click enlarges one, another shrinks it back", async () => {
    host();
    render(<NoteOverlay />);
    act(() => useOverlay.getState().view(note({ body_md: "the words", images: [picture("wide", 1600, 900), picture("tall", 600, 1200)] })));
    const group = await screen.findByRole("group", { name: "Pictures" });
    const [wide, tall] = within(group).getAllByRole("button") as [HTMLElement, HTMLElement];
    // Small: one height, each its own width.
    expect(wide.getAttribute("aria-pressed")).toBe("false");
    expect(wide.style.height).toBe(tall.style.height);
    expect(parseFloat(wide.style.width)).toBeGreaterThan(parseFloat(tall.style.width));
    // The text comes after the pictures, not pushed off by them.
    expect(group.compareDocumentPosition(screen.getByText("the words")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(wide);
    expect(wide.getAttribute("aria-pressed")).toBe("true");
    expect(wide.style.width).toBe("100%");
    expect(wide.style.maxHeight).not.toBe("");
    expect(tall.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(wide);
    expect(wide.getAttribute("aria-pressed")).toBe("false");
    expect(wide.style.height).toBe(tall.style.height);
  });
});

describe("images helpers", () => {
  it("columns, picture paths, and adding without repeats", () => {
    expect([1, 2, 4, 5, 9].map((n) => gridColumns(n))).toEqual([1, 2, 2, 3, 3]);
    expect(isImagePath("C:/a/B.JPEG")).toBe(true);
    expect(isImagePath("C:/a/b.psd")).toBe(false);
    expect(withImages([picture("a")], [picture("a"), picture("b")]).map((i) => i.id)).toEqual(["a", "b"]);
  });
});
