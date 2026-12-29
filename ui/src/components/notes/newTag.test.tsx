import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NO_FILTER, sidebarCounts } from "../../lib/notesView";
import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useTags } from "../../store/tags";
import type { Note, Tag } from "../../types";
import NoteTagPicker from "../NoteTagPicker";
import BulkBar, { type BulkResult } from "./BulkBar";
import NotesGrid from "./NotesGrid";
import NotesSidebar from "./NotesSidebar";

/**
 * "New tag" from Your Notes' sidebar, the bulk bar's Tag panel and a
 * note's tag picker all open the one tag editor; an attachment tag's chip
 * carries its app's icon.
 */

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

const work: Tag = { id: "work", name: "work", color: "#9AA88A", kind: "manual" };
const code: Tag = {
  id: "code",
  name: "coding",
  color: "#C9A27A",
  kind: "app",
  attached_platform: "windows",
  attached_target: "code.exe",
  attached_label: "Code",
};

/** Tags and links in memory, as the stores keep them. */
function host(seed: Tag[], links: Record<string, string[]> = {}) {
  let tags = [...seed];
  const setNoteTags = vi.fn(async (id: string, ids: string[]) => {
    links[id] = ids;
  });
  const impl: Partial<PinloPlatform> = {
    name: "tauri",
    hasDesktopSurfaces: true,
    listTags: async () => tags,
    upsertTag: async (tag: Tag) => {
      tags = [...tags.filter((t) => t.id !== tag.id), tag];
      return tag;
    },
    setNoteTags,
    tagsForNote: async (id: string) => tags.filter((t) => (links[id] ?? []).includes(t.id)),
    listNoteTags: async () => Object.entries(links).flatMap(([note_id, ids]) => ids.map((tag_id) => ({ note_id, tag_id }))),
  };
  const proxy = new Proxy(impl, {
    get: (target, key) => (key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined),
  }) as PinloPlatform;
  return { proxy, setNoteTags, links };
}

function makeTag(name: string) {
  const dialog = screen.getByRole("dialog", { name: "New tag" });
  fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: name } });
  fireEvent.click(within(dialog).getByRole("button", { name: /save tag/i }));
}

beforeEach(() => {
  useForeground.setState({ available: true, seen: [{ target: "pinlo-desktop.exe", label: "Pinlo" }] });
  useTags.setState({ tags: [work, code], loading: false, error: null });
});
afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("New tag from Your Notes' sidebar", () => {
  it("opens the editor from the Tags group's +, even with no tags yet", async () => {
    __setPlatform(host([]).proxy);
    useTags.setState({ tags: [] });
    useNotes.setState({ notes: [], ...NO_FILTER });
    const context = { withReminder: new Set<string>(), tagsByNote: new Map() };
    render(<NotesSidebar counts={sidebarCounts([], context)} onDropNotes={() => {}} />);

    const group = screen.getByRole("group", { name: "Tags" });
    fireEvent.click(within(group).getByRole("button", { name: "New tag" }));
    makeTag("errands");
    await waitFor(() => expect(within(group).getByRole("button", { name: /#errands/ })).toBeTruthy());
  });

  it("draws an attachment tag's chip with the app icon", () => {
    __setPlatform(host([work, code]).proxy);
    useNotes.setState({ notes: [], ...NO_FILTER });
    const context = { withReminder: new Set<string>(), tagsByNote: new Map() };
    render(<NotesSidebar counts={sidebarCounts([], context)} onDropNotes={() => {}} />);
    const group = screen.getByRole("group", { name: "Tags" });
    expect(within(group).getByRole("button", { name: /#coding/ }).querySelector("svg")).not.toBeNull();
    expect(within(group).getByRole("button", { name: /#work/ }).querySelector("svg")).toBeNull();
  });
});

describe("New tag from the bulk bar's Tag panel", () => {
  it("puts the new tag onto every ticked note, and Undo takes it off again", async () => {
    const fake = host([work, code], { a: ["work"], b: [] });
    __setPlatform(fake.proxy);
    const notes = [note("a"), note("b")];
    useNotes.setState({ notes, selected: ["a", "b"] });
    const results: { message: string; undo?: (() => void) | undefined }[] = [];
    const onResult: BulkResult = (message, undo) => results.push({ message, undo });
    render(
      <div className="relative">
        <BulkBar
          notes={notes}
          visibleIds={["a", "b"]}
          library="all"
          tags={[work, code]}
          tagsOf={(id) => fake.links[id] ?? []}
          onResult={onResult}
          onDeleteForever={() => {}}
          onDone={() => {}}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Tag" }));
    const panel = screen.getByRole("menu", { name: "Tag" });
    // The attachment tag shows its app icon in the panel too.
    expect(within(panel).getByRole("menuitemcheckbox", { name: /#coding/ }).querySelector("svg[aria-hidden], span[aria-hidden] svg")).not.toBeNull();
    fireEvent.click(within(panel).getByRole("menuitem", { name: /new tag/i }));
    makeTag("release");

    await waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]!.message).toBe("Added #release to 2 notes");
    const made = useTags.getState().tags.find((t) => t.name === "release")!;
    expect(fake.links).toEqual({ a: ["work", made.id], b: [made.id] });

    results[0]!.undo!();
    await waitFor(() => expect(fake.links).toEqual({ a: ["work"], b: [] }));
  });

  it("keeps Select mode's Esc from the page while the editor is open", () => {
    __setPlatform(host([work]).proxy);
    const notes = [note("a")];
    useNotes.setState({ notes, selected: ["a"] });
    const page = vi.fn();
    window.addEventListener("keydown", page);
    render(
      <BulkBar notes={notes} visibleIds={["a"]} library="all" tags={[work]} tagsOf={() => []} onResult={() => {}} onDeleteForever={() => {}} onDone={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /new tag/i }));
    fireEvent.keyDown(window, { key: "Escape" });
    window.removeEventListener("keydown", page);
    expect(page).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("New tag from a note's tag picker (the note overlays)", () => {
  it("makes a tag and puts it straight onto the note", async () => {
    const fake = host([work], { n1: ["work"] });
    __setPlatform(fake.proxy);
    useTags.setState({ tags: [work] });
    render(<NoteTagPicker noteId="n1" />);

    await screen.findByRole("button", { name: "Remove #work" });
    fireEvent.click(screen.getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("option", { name: /new tag/i }));
    makeTag("errands");
    await waitFor(() => expect(fake.setNoteTags).toHaveBeenCalled());
    const made = useTags.getState().tags.find((t) => t.name === "errands")!;
    expect(fake.links.n1).toEqual(["work", made.id]);
    expect(screen.getByRole("button", { name: "Remove #errands" })).toBeTruthy();
    // Your Notes' links follow.
    await waitFor(() => expect(useNotes.getState().noteTags).toContainEqual({ note_id: "n1", tag_id: made.id }));
  });

  it("shows New tag… with no tags yet, and the app icon on attachment tags", async () => {
    __setPlatform(host([]).proxy);
    useTags.setState({ tags: [] });
    const { unmount } = render(<NoteTagPicker noteId="n1" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Tag" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Tag" }));
    expect(screen.getByRole("option", { name: /new tag/i })).toBeTruthy();
    expect(screen.getByText("No tags yet.")).toBeTruthy();
    unmount();

    __setPlatform(host([code], { n1: ["code"] }).proxy);
    useTags.setState({ tags: [code] });
    render(<NoteTagPicker noteId="n1" />);
    const chip = (await screen.findByRole("button", { name: "Remove #coding" })).closest("[data-tag-chip]")!;
    // The chip's app icon, then its ×.
    expect(chip.querySelectorAll("svg")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Tag" }));
    expect(screen.getByRole("option", { name: /coding.*Code/ }).querySelectorAll("svg").length).toBeGreaterThan(0);
  });
});

describe("a card's tag chips", () => {
  it("carry the app icon for an attachment tag only", () => {
    useNotes.setState({ notes: [note("a")] });
    const noOp = () => {};
    render(
      <NotesGrid
        sections={[{ key: "rest", label: "Everything else", notes: [note("a")] }]}
        tagsOf={() => [work, code]}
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
    expect(screen.getByText("#coding").closest("[data-chip]")!.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("#work").closest("[data-chip]")!.querySelector("svg")).toBeNull();
  });
});
