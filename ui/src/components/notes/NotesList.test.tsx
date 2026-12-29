import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useReminders } from "../../store/reminders";
import type { Note } from "../../types";
import NotesList, { LIST_SCROLL_PAD, LIST_TITLE_MIN, listColumns, type NotesListProps } from "./NotesList";

const NOW = new Date(2026, 9, 5, 12, 0).getTime();
const DAY = 86_400_000;

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Water the plants",
    body_md: "Three balconies need watering.",
    checklist: [
      { id: "c1", text: "west", done: false },
      { id: "c2", text: "back", done: false },
      { id: "c3", text: "front", done: false },
    ],
    color: "#B5C48F",
    opacity: 1,
    pinned: true,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: NOW - 30 * 60_000,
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

function host(): PinloPlatform {
  return new Proxy({ name: "tauri", hasDesktopSurfaces: false } as unknown as PinloPlatform, {
    get(target, key) {
      if (key in target) return target[key as keyof PinloPlatform];
      if (key === "then") return undefined;
      return () => {
        throw new Error(`unexpected platform call: ${String(key)}`);
      };
    },
  });
}
function renderList(notes: Note[], overrides: Partial<NotesListProps> = {}) {
  const props: NotesListProps = {
    sections: [{ key: "pinned", label: "Pinned", notes }],
    folded: [],
    onToggleFold: vi.fn(),
    selected: [],
    tagsOf: () => [],
    sort: "updated_desc",
    onSort: vi.fn(),
    onActivate: vi.fn(),
    onEdit: vi.fn(),
    onView: vi.fn(),
    onPin: vi.fn(),
    onArchive: vi.fn(),
    onTrash: vi.fn(),
    onRestore: vi.fn(),
    onDelete: vi.fn(),
    onTick: vi.fn(),
    onTickAll: vi.fn(),
    ...overrides,
  };
  useNotes.setState({ notes });
  render(<NotesList {...props} />);
  return props;
}

describe("a Your Notes table row (F1.5 session 2; round 3)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    useReminders.setState({
      upcoming: [
        {
          id: "r1",
          note_id: "n1",
          fire_at: new Date(2026, 9, 3, 18, 51).getTime(),
          snooze_until: null,
          state: "pending",
        } as never,
      ],
      loading: false,
      error: null,
    });
    __setPlatform(host());
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    __setPlatform(null);
  });

  it("shows swatch, title, preview, kind with its progress, the reminder's day, edited and a filled pin", () => {
    renderList([note()]);
    const row = screen.getByRole("listitem", { name: "Water the plants" });
    expect(within(row).getByText("Three balconies need watering.")).toBeTruthy();
    expect(within(row).getByText("3/3 left")).toBeTruthy();
    expect(within(row).getByText("Oct 3")).toBeTruthy();
    expect(within(row).getByText("30m ago")).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Unpin Water the plants" }).getAttribute("aria-pressed")).toBe("true");
    // No "Not attached" on every row.
    expect(within(row).queryByText("Not attached")).toBeNull();
  });

  it("draws the paper swatch square, with its strip", () => {
    renderList([note()]);
    const swatch = screen.getByRole("listitem", { name: "Water the plants" }).querySelector<HTMLElement>("[data-swatch]")!;
    expect(swatch.style.width).toBe("29px");
    expect(swatch.style.height).toBe("29px");
    expect(swatch.children).toHaveLength(1);
  });

  it("an attached app is a pill among the tags; a Simple note says Simple", () => {
    renderList(
      [note({ id: "n2", checklist: [], attached_platform: "windows", attached_target: "pinlo-desktop.exe", attached_label: "Pinlo" })],
      { tagsOf: () => [{ id: "t", name: "work", color: "#fff", kind: "manual" }] },
    );
    const row = screen.getByRole("listitem", { name: "Water the plants" });
    expect(within(row).getByText("Pinlo")).toBeTruthy();
    expect(within(row).getByText("#work")).toBeTruthy();
    expect(within(row).getByText("Simple")).toBeTruthy();
  });

  it("a click activates the row (the page opens View or selects it); a double-click edits; the pin toggles; ⋯ opens the menu", () => {
    const props = renderList([note()]);
    const row = screen.getByRole("listitem", { name: "Water the plants" });
    fireEvent.click(within(row).getByText("30m ago"));
    expect(props.onActivate).toHaveBeenCalledTimes(1);
    fireEvent.doubleClick(within(row).getByText("30m ago"));
    expect(props.onEdit).toHaveBeenCalledTimes(1);
    fireEvent.click(within(row).getByRole("button", { name: "Unpin Water the plants" }));
    expect(props.onPin).toHaveBeenCalledTimes(1);
    fireEvent.click(within(row).getByRole("button", { name: "More actions for Water the plants" }));
    expect(screen.getByRole("menu", { name: "Water the plants actions" })).toBeTruthy();
  });

  it("right-click opens the same menu", () => {
    renderList([note()]);
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "Water the plants" }), { clientX: 40, clientY: 40 });
    expect(screen.getByRole("menu", { name: "Water the plants actions" })).toBeTruthy();
  });

  it("ticks from the row's own box, Shift-click a range; no Select mode", () => {
    const props = renderList([note(), note({ id: "n2", title: "Second" })], { selected: ["n1"] });
    const box = screen.getByRole("checkbox", { name: "Select Water the plants" });
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Second" }));
    expect(props.onTick).toHaveBeenLastCalledWith("n2", false, ["n1", "n2"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Second" }), { shiftKey: true });
    expect(props.onTick).toHaveBeenLastCalledWith("n2", true, ["n1", "n2"]);
    // A Shift-click on the row itself ticks a range too, and does not activate it.
    fireEvent.click(screen.getByRole("listitem", { name: "Second" }), { shiftKey: true });
    expect(props.onActivate).not.toHaveBeenCalled();
  });

  it("the heading's box ticks every note shown, or none", () => {
    const props = renderList([note(), note({ id: "n2", title: "Second" })]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select every note shown" }));
    expect(props.onTickAll).toHaveBeenCalledWith(["n1", "n2"]);
  });

  it("the headings sort: a new field starts its way, the active one flips", () => {
    const props = renderList([note()], { sort: "updated_desc" });
    fireEvent.click(screen.getByRole("columnheader", { name: "Title" }));
    expect(props.onSort).toHaveBeenLastCalledWith("title_asc");
    fireEvent.click(screen.getByRole("columnheader", { name: /Edited/ }));
    expect(props.onSort).toHaveBeenLastCalledWith("updated_asc");
    expect(screen.getByRole("columnheader", { name: /Edited/ }).getAttribute("aria-sort")).toBe("descending");
  });

  it("is one Tab stop; J / K move, X ticks, Enter edits, Space views, P pins", () => {
    const props = renderList([note(), note({ id: "n2", title: "Second", pinned: false })]);
    const first = screen.getByRole("listitem", { name: "Water the plants" });
    const second = screen.getByRole("listitem", { name: "Second" });
    expect(first.tabIndex).toBe(0);
    expect(second.tabIndex).toBe(-1);
    first.focus();
    fireEvent.keyDown(first, { key: "j" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "x" });
    expect(props.onTick).toHaveBeenLastCalledWith("n2", false, ["n1", "n2"]);
    fireEvent.keyDown(second, { key: "Enter" });
    expect(props.onEdit).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(second, { key: " " });
    expect(props.onView).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(second, { key: "p" });
    expect(props.onPin).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(second, { key: "k" });
    expect(document.activeElement).toBe(first);
  });

  it("a section folds from its heading", () => {
    const props = renderList([note()], { folded: ["pinned"] });
    expect(screen.queryByRole("listitem", { name: "Water the plants" })).toBeNull();
    const heading = screen.getByRole("button", { name: /Pinned/ });
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(heading);
    expect(props.onToggleFold).toHaveBeenCalledWith("pinned");
  });

  it("a row drags the ticked notes when it is ticked, else itself", () => {
    renderList([note(), note({ id: "n2", title: "Second" })], { selected: ["n1", "n2"] });
    const data = new Map<string, string>();
    const dataTransfer = { setData: (type: string, value: string) => data.set(type, value), effectAllowed: "" };
    fireEvent.dragStart(screen.getByRole("listitem", { name: "Water the plants" }), { dataTransfer });
    expect(JSON.parse(data.get("application/x-pinlo-notes") ?? "[]")).toEqual(["n1", "n2"]);
  });

  it("a trashed row counts down and offers Restore and Delete forever, no menu", () => {
    const props = renderList([note({ trashed_at: NOW - 4 * DAY })]);
    const row = screen.getByRole("listitem", { name: "Water the plants" });
    expect(within(row).getByText("Deletes in 26 days")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Restore Water the plants" }));
    fireEvent.click(within(row).getByRole("button", { name: "Delete Water the plants forever" }));
    expect(props.onRestore).toHaveBeenCalledTimes(1);
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    fireEvent.contextMenu(row, { clientX: 40, clientY: 40 });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("narrow: keeps the tick, swatch, title and preview, edited and the pin; no Reminder or Tags column", () => {
    renderList([note()], { narrow: true });
    const row = screen.getByRole("listitem", { name: "Water the plants" });
    expect(within(row).getByText("Three balconies need watering.")).toBeTruthy();
    expect(within(row).getByText("30m ago")).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Unpin Water the plants" })).toBeTruthy();
    expect(within(row).queryByText("Oct 3")).toBeNull();
    expect(screen.queryByRole("columnheader")).toBeNull();
  });

  it("narrow, trashed: the countdown under the title, Restore and Delete forever beside it", () => {
    renderList([note({ trashed_at: NOW - 4 * DAY })], { narrow: true });
    const row = screen.getByRole("listitem", { name: "Water the plants" });
    expect(within(row).getAllByText("Deletes in 26 days")).toHaveLength(1);
    expect(within(row).getByRole("button", { name: "Restore Water the plants" })).toBeTruthy();
  });
});

/**
 * The wide table's optional columns make way as room
 * runs out — Reminder first, then Tags, then Kind — so the title keeps at
 * least LIST_TITLE_MIN. An attached app shows among the tags, so the web
 * build needs no column of its own.
 */
describe("listColumns", () => {
  // 36 + 43 + 96 + 44 = 219 fixed; Kind 112, Tags 170, Reminder 104.
  const FIXED = 219;

  it("shows every column with room for them all", () => {
    expect(listColumns(1590)).toEqual({ kind: true, tags: true, reminder: true });
  });

  it("drops Reminder first, then Tags, then Kind, keeping the title's room", () => {
    expect(listColumns(FIXED + LIST_TITLE_MIN + 112 + 170 + 104)).toEqual({ kind: true, tags: true, reminder: true });
    expect(listColumns(FIXED + LIST_TITLE_MIN + 112 + 170 + 103)).toEqual({ kind: true, tags: true, reminder: false });
    expect(listColumns(FIXED + LIST_TITLE_MIN + 112 + 169)).toEqual({ kind: true, tags: false, reminder: false });
    expect(listColumns(FIXED + LIST_TITLE_MIN + 111)).toEqual({ kind: false, tags: false, reminder: false });
  });
});

describe("an archived table row", () => {
  afterEach(() => cleanup());
  it("offers Unarchive where an active row has its pin", () => {
    const archived = note({ title: "Old", archived_at: 5 });
    const props = renderList([archived]);
    expect(screen.queryByRole("button", { name: "Pin Old" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unarchive Old" }));
    expect(props.onArchive).toHaveBeenCalledWith(archived);
  });
});

describe("the keys keep their place (found live)", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    __setPlatform(host());
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  function sectioned(pinned: Note[], rest: Note[]) {
    return [
      ...(pinned.length ? [{ key: "pinned", label: "Pinned", notes: pinned }] : []),
      { key: "rest", label: "Everything else", notes: rest },
    ];
  }

  it("P keeps the focus on the note as it moves to Pinned", () => {
    const a = note({ id: "a", title: "Alpha", pinned: false });
    const b = note({ id: "b", title: "Beta", pinned: false });
    const props: NotesListProps = {
      sections: sectioned([], [a, b]), folded: [], onToggleFold: vi.fn(), selected: [], tagsOf: () => [],
      sort: "updated_desc", onSort: vi.fn(), onActivate: vi.fn(), onEdit: vi.fn(), onView: vi.fn(), onPin: vi.fn(),
      onArchive: vi.fn(), onTrash: vi.fn(), onRestore: vi.fn(), onDelete: vi.fn(), onTick: vi.fn(), onTickAll: vi.fn(),
    };
    const { rerender } = render(<NotesList {...props} />);
    const row = screen.getByRole("listitem", { name: "Beta" });
    row.focus();
    fireEvent.keyDown(row, { key: "p" });
    expect(props.onPin).toHaveBeenCalledWith(b);
    // The store pins it: the page re-sections, and the row is drawn anew under Pinned.
    rerender(<NotesList {...props} sections={sectioned([{ ...b, pinned: true }], [a])} />);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Beta");
  });

  it("A and Del move the focus on to the next note shown", () => {
    const a = note({ id: "a", title: "Alpha", pinned: false });
    const b = note({ id: "b", title: "Beta", pinned: false });
    const c = note({ id: "c", title: "Gamma", pinned: false });
    const props: NotesListProps = {
      sections: sectioned([], [a, b, c]), folded: [], onToggleFold: vi.fn(), selected: [], tagsOf: () => [],
      sort: "updated_desc", onSort: vi.fn(), onActivate: vi.fn(), onEdit: vi.fn(), onView: vi.fn(), onPin: vi.fn(),
      onArchive: vi.fn(), onTrash: vi.fn(), onRestore: vi.fn(), onDelete: vi.fn(), onTick: vi.fn(), onTickAll: vi.fn(),
    };
    const { rerender } = render(<NotesList {...props} />);
    const row = screen.getByRole("listitem", { name: "Beta" });
    row.focus();
    fireEvent.keyDown(row, { key: "a" });
    rerender(<NotesList {...props} sections={sectioned([], [a, c])} />);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Gamma");
  });
});

describe("an untitled note's row", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    __setPlatform(host());
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("is named by its first line, drawn lighter, and the preview goes on from the next", () => {
    renderList([note({ title: "", body_md: "This is a message\nmididuck is awesome!!!", checklist: [] })]);
    const row = screen.getByRole("listitem", { name: "This is a message" });
    const name = row.querySelector("[data-derived-name]");
    expect(name?.textContent).toBe("This is a message");
    expect(name?.className).toContain("--color-ink-muted");
    expect(within(row).getByText("mididuck is awesome!!!")).toBeTruthy();
  });

  it("a titled note's name is not drawn lighter", () => {
    renderList([note()]);
    expect(screen.getByRole("listitem", { name: "Water the plants" }).querySelector("[data-derived-name]")).toBeNull();
  });
});

describe("the table when scrolled and with long tags (067)", () => {
  beforeEach(() => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    __setPlatform(host());
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("the heading sticks at the very top of the scroll area, over its padding", () => {
    renderList([note()]);
    const head = document.querySelector<HTMLElement>("[data-list-head]")!;
    expect(head.style.top).toBe(`-${LIST_SCROLL_PAD}px`);
  });

  it("tag chips can shrink, so a long one ends in … instead of being cut", () => {
    const tags = [
      { id: "t1", name: "terminal-and-shell-snippets", color: "#9FB5C4", kind: "manual" },
      { id: "t2", name: "visual-studio-code", color: "#9FB5C4", kind: "manual" },
    ] as never[];
    renderList([note({ attached_target: "Code.exe", attached_label: "Visual Studio Code" })], { tagsOf: () => tags });
    const chips = [...screen.getByRole("listitem", { name: "Water the plants" }).querySelectorAll<HTMLElement>(".rounded-full")];
    expect(chips.length).toBeGreaterThan(1);
    for (const chip of chips) {
      expect(chip.className).toContain("min-w-0");
      expect(chip.className).not.toContain("shrink-0");
      expect(chip.querySelector(".truncate")).toBeTruthy();
    }
  });
});
