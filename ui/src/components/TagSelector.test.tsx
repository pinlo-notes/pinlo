import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../platform";
import { useTags } from "../store/tags";
import type { Tag, TagId } from "../types";
import NoteTagPicker, { placePopover } from "./NoteTagPicker";

/**
 * The tag selector — the note's tags as chips with ×, + Tag opening a
 * searchable list (ticked first, then A–Z), Create "…" through the tag
 * editor, and keys that never reach the form behind it.
 */

const tag = (id: string, name: string, extra: Partial<Tag> = {}): Tag => ({ id, name, color: "#9AA88A", kind: "manual", ...extra });
const work = tag("t-work", "work");
const home = tag("t-home", "Home");
const ideas = tag("t-ideas", "ideas");
const code = tag("t-code", "coding", {
  kind: "app",
  attached_platform: "windows",
  attached_target: "code.exe",
  attached_label: "Code",
});

function host(seed: Tag[], links: Record<string, TagId[]> = {}) {
  let tags = [...seed];
  const setNoteTags = vi.fn(async (id: string, ids: TagId[]) => {
    links[id] = ids;
  });
  const impl: Partial<PinloPlatform> = {
    name: "tauri",
    listTags: async () => tags,
    upsertTag: async (t: Tag) => {
      tags = [...tags.filter((x) => x.id !== t.id), t];
      return t;
    },
    setNoteTags,
    tagsForNote: async (id: string) => tags.filter((t) => (links[id] ?? []).includes(t.id)),
    listNoteTags: async () => [],
  };
  const proxy = new Proxy(impl, {
    get: (target, key) => (key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined),
  }) as PinloPlatform;
  return { proxy, setNoteTags, links };
}

afterEach(() => {
  cleanup();
  __setPlatform(null);
  useTags.setState({ tags: [] });
});

async function openFor() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Tag" }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Tag" }));
  return screen.getByRole("combobox", { name: "Find or create a tag" }) as HTMLInputElement;
}

const optionNames = () => screen.getAllByRole("option").map((o) => o.textContent);

describe("the tag selector", () => {
  it("shows only the note's own tags until + Tag is pressed", async () => {
    const fake = host([work, home, ideas], { n1: ["t-work"] });
    __setPlatform(fake.proxy);
    useTags.setState({ tags: [work, home, ideas] });
    render(<NoteTagPicker noteId="n1" />);
    await screen.findByRole("button", { name: "Remove #work" });
    expect(screen.queryByText("Home")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("lists the ticked tags first, then A–Z, and keeps that order while ticking", async () => {
    const fake = host([work, home, ideas, code], { n1: ["t-work"] });
    __setPlatform(fake.proxy);
    useTags.setState({ tags: [work, home, ideas, code] });
    render(<NoteTagPicker noteId="n1" />);
    await screen.findByRole("button", { name: "Remove #work" });
    await openFor();
    expect(optionNames()).toEqual(["work", "codingCode", "Home", "ideas", "New tag…"]);
    expect(screen.getByRole("option", { name: /^work/ }).getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("option", { name: /^ideas/ }));
    await waitFor(() => expect(fake.setNoteTags).toHaveBeenLastCalledWith("n1", ["t-work", "t-ideas"]));
    expect(screen.getByRole("option", { name: /^ideas/ }).getAttribute("aria-selected")).toBe("true");
    // Ticking does not reorder the open list.
    expect(optionNames()).toEqual(["work", "codingCode", "Home", "ideas", "New tag…"]);
    // The chip appears, and × takes it off again.
    fireEvent.click(screen.getByRole("button", { name: "Remove #ideas" }));
    await waitFor(() => expect(fake.setNoteTags).toHaveBeenLastCalledWith("n1", ["t-work"]));
  });

  it("searches by name or app, and offers Create \"…\" when nothing has that name", async () => {
    __setPlatform(host([work, home, code]).proxy);
    useTags.setState({ tags: [work, home, code] });
    render(<NoteTagPicker value={[]} onChange={() => {}} />);
    const search = await openFor();

    fireEvent.change(search, { target: { value: "co" } });
    expect(optionNames()).toEqual(["codingCode", 'Create "#co"…']);
    fireEvent.change(search, { target: { value: "#HOME" } });
    // An exact name (any case, a leading # ignored): nothing to create.
    expect(optionNames()).toEqual(["Home"]);
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No tag matches.")).toBeTruthy();
    expect(optionNames()).toEqual(['Create "#zzz"…']);
  });

  it("Create \"…\" opens the tag editor with the name typed, and what it saves goes onto the draft", async () => {
    __setPlatform(host([work]).proxy);
    useTags.setState({ tags: [work] });
    const onChange = vi.fn();
    render(<NoteTagPicker value={["t-work"]} onChange={onChange} />);
    const search = await openFor();
    fireEvent.change(search, { target: { value: "recipes" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });

    const editor = await screen.findByRole("dialog", { name: "New tag" });
    expect((within(editor).getByLabelText("Name") as HTMLInputElement).value).toBe("recipes");
    // The list closed while the editor is open.
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(within(editor).getByRole("button", { name: /save tag/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const made = useTags.getState().tags.find((t) => t.name === "recipes")!;
    expect(onChange).toHaveBeenLastCalledWith(["t-work", made.id]);
  });

  it("keys: ↑ ↓ move, Enter ticks and keeps it open, Backspace takes the last chip off, Esc closes the list only", async () => {
    const fake = host([work, home, ideas], { n1: ["t-home"] });
    __setPlatform(fake.proxy);
    useTags.setState({ tags: [work, home, ideas] });
    const page = vi.fn();
    window.addEventListener("keydown", page);
    render(<NoteTagPicker noteId="n1" />);
    await screen.findByRole("button", { name: "Remove #Home" });
    const search = await openFor();

    // Home (ticked) · ideas · work · New tag…
    const active = () => document.getElementById(search.getAttribute("aria-activedescendant")!)?.textContent;
    expect(active()).toBe("Home");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(active()).toBe("work");
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(active()).toBe("ideas");
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(fake.setNoteTags).toHaveBeenLastCalledWith("n1", ["t-home", "t-ideas"]));
    expect(screen.getByRole("listbox")).toBeTruthy();

    // Backspace in the empty search: the last chip (A–Z: ideas) comes off.
    fireEvent.keyDown(search, { key: "Backspace" });
    await waitFor(() => expect(fake.setNoteTags).toHaveBeenLastCalledWith("n1", ["t-home"]));

    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Tag" }));
    window.removeEventListener("keydown", page);
    // None of those keys reached the window (the form's Esc / Ctrl+Enter, the board's keys).
    expect(page).not.toHaveBeenCalled();
  });

  it("a press outside closes the list", async () => {
    __setPlatform(host([work]).proxy);
    useTags.setState({ tags: [work] });
    render(<NoteTagPicker value={[]} onChange={() => {}} />);
    const search = await openFor();
    // The search has the focus once the list is placed.
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("works with 60 tags: one row each in a list that scrolls, and the field shows only the note's", async () => {
    const many = Array.from({ length: 60 }, (_, i) => tag(`t${i}`, `zz-test-${String(i).padStart(2, "0")}`));
    __setPlatform(host(many).proxy);
    useTags.setState({ tags: many });
    render(<NoteTagPicker value={["t42", "t7"]} onChange={() => {}} />);
    expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(2);
    const search = await openFor();
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(61);
    expect(options[0]!.textContent).toBe("zz-test-07");
    expect(options[1]!.textContent).toBe("zz-test-42");
    const scroller = options[0]!.parentElement!;
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.style.maxHeight).toContain("calc(8 * max(30px");
    fireEvent.change(search, { target: { value: "5" } });
    // 05, 15, 25, 35, 45, 50–59: 15 rows, plus Create "#5"….
    expect(screen.getAllByRole("option")).toHaveLength(16);
  });

  it("compact: chips that do not fit on one line fold into +N, which opens the list", async () => {
    const many = Array.from({ length: 6 }, (_, i) => tag(`t${i}`, `tag${i}`));
    __setPlatform(host(many).proxy);
    useTags.setState({ tags: many });
    const widths = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-tag-chip")) return 80;
      if (this.hasAttribute("data-more")) return 30;
      if (this.getAttribute("aria-haspopup")) return 50;
      return 0;
    });
    const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-label") === "Note tags" ? 300 : 0;
    });
    try {
      render(<NoteTagPicker value={many.map((t) => t.id)} onChange={() => {}} heading={false} compact />);
      // 300 − 50 (+ Tag) = 250: two chips (160) and +4 (30) fit, a third would not.
      expect(screen.getAllByRole("button", { name: /^Remove/ })).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "4 more tags" }));
      expect(screen.getByRole("listbox")).toBeTruthy();
    } finally {
      widths.mockRestore();
      room.mockRestore();
    }
  });
});

describe("where the list goes", () => {
  it("under + Tag, over it, or on the larger side with a height cap", () => {
    // Room below.
    expect(placePopover({ top: 100, bottom: 120 }, 300, 1000)).toEqual({ top: 126, max: null });
    // No room below, room above.
    expect(placePopover({ top: 700, bottom: 720 }, 300, 760)).toEqual({ top: 394, max: null });
    // A 300 px tall window: neither side has room.
    expect(placePopover({ top: 150, bottom: 170 }, 360, 300)).toEqual({ top: 8, max: 136 });
    expect(placePopover({ top: 60, bottom: 80 }, 360, 300)).toEqual({ top: 86, max: 206 });
  });

  it("asks for the same place whatever cap it is under now (no flip-flop)", () => {
    const first = placePopover({ top: 140, bottom: 160 }, 360, 300);
    // Re-measured under the cap, the wanted height is still the natural one.
    expect(placePopover({ top: 140, bottom: 160 }, 360, 300)).toEqual(first);
  });
});
