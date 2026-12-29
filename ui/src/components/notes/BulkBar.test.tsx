import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useUndo } from "../../store/undo";
import type { BulkAction, Note, NotePatch, Tag } from "../../types";
import BulkBar, { BAR_BOTTOM, BAR_HEIGHT, scrollBottomPadding, type BulkResult } from "./BulkBar";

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

const TAGS: Tag[] = [
  { id: "work", name: "work", color: "#fff", kind: "manual" },
  { id: "home", name: "home", color: "#fff", kind: "manual" },
];

interface Calls {
  bulk: [string[], BulkAction][];
  patches: NotePatch[];
  tags: [string, string[]][];
  exports: [string[], string, string][];
}

function fakeHost(calls: Calls, notes: Note[]): PinloPlatform {
  const impl = {
    name: "tauri",
    hasDesktopSurfaces: true,
    bulkApply: async (ids: string[], action: BulkAction) => {
      calls.bulk.push([ids, action]);
      return ids.length;
    },
    updateNote: async (patch: NotePatch) => {
      calls.patches.push(patch);
      return { ...(notes.find((n) => n.id === patch.id) ?? note(patch.id)), ...patch } as Note;
    },
    setNoteTags: async (id: string, tagIds: string[]) => {
      calls.tags.push([id, tagIds]);
    },
    listNoteTags: async () => [],
    listNotes: async () => notes,
    pickFolder: async () => "C:/out",
    exportNotes: async (ids: string[], format: string, folder: string) => {
      calls.exports.push([ids, format, folder]);
      return ids.length;
    },
  };
  return new Proxy(impl as unknown as PinloPlatform, {
    get(target, key) {
      if (key in target) return target[key as keyof PinloPlatform];
      if (key === "then") return undefined;
      return () => {
        throw new Error(`unexpected platform call: ${String(key)}`);
      };
    },
  });
}

describe("Select mode's bulk bar", () => {
  let calls: Calls;
  let results: { message: string; undo?: (() => void) | undefined }[];
  const onResult: BulkResult = (message, undo) => results.push({ message, undo });

  const a = note("a", { title: "Buy stamps", color: "#E8C86A" });
  const b = note("b", { pinned: true, color: "#9DB4C8", on_desktop: true, attached_platform: "windows", attached_target: "code.exe", attached_label: "Code" });

  function renderBar(notes: Note[], library: "all" | "trash" = "all", extra: { onDeleteForever?: (ids: string[]) => void; onDone?: () => void; tagsOf?: (id: string) => string[] } = {}) {
    __setPlatform(fakeHost(calls, notes));
    useNotes.setState({ notes, selected: notes.map((n) => n.id) });
    render(
      <div className="relative">
        <BulkBar
          notes={notes}
          visibleIds={notes.map((n) => n.id)}
          library={library}
          tags={TAGS}
          tagsOf={extra.tagsOf ?? ((id) => (id === "a" ? ["work"] : []))}
          onResult={onResult}
          onDeleteForever={extra.onDeleteForever ?? (() => {})}
          onDone={extra.onDone ?? (() => {})}
        />
      </div>,
    );
    return screen.getByRole("toolbar", { name: "Bulk actions" });
  }

  beforeEach(() => {
    calls = { bulk: [], patches: [], tags: [], exports: [] };
    results = [];
    useForeground.setState({ available: true, seen: [{ target: "slack.exe", label: "Slack" }] });
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("names Select mode's keys under the bar while a selection is on", () => {
    const bar = renderBar([a, b]);
    const hint = bar.querySelector("[data-shortcut-hint]");
    expect(hint?.textContent).toBe("Ctrl+A all · Esc clear");
    expect(hint?.hasAttribute("data-shown")).toBe(true);
  });

  it("says how many are selected and lists every action", async () => {
    const bar = renderBar([a, b]);
    expect(within(bar).getByText("2 selected")).toBeTruthy();
    for (const name of ["Pin", "Recolour", "Tag", "Show on desktop", "Archive", "Trash", "Clear the selection"]) {
      expect(within(bar).getByRole("button", { name })).toBeTruthy();
    }
    // Desktop-only: they appear once the platform is known.
    expect(await within(bar).findByRole("button", { name: "Attach to…" })).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "Export" })).toBeTruthy();
  });

  it("Pin pins the unpinned ones; Undo unpins exactly those", async () => {
    const bar = renderBar([a, b]);
    fireEvent.click(within(bar).getByRole("button", { name: "Pin" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.bulk).toEqual([[["a"], "pin"]]);
    expect(results[0]?.message).toBe("Pinned 1 note");
    // The ticked notes stay ticked after a pin.
    expect(useNotes.getState().selected).toEqual(["a", "b"]);
    results[0]?.undo?.();
    await waitFor(() => expect(calls.bulk.at(-1)).toEqual([["a"], "unpin"]));
  });

  it("Recolour writes each note; Undo puts each old paper back", async () => {
    const bar = renderBar([a, b]);
    fireEvent.click(within(bar).getByRole("button", { name: "Recolour" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Sage" }));
    await waitFor(() => expect(results).toHaveLength(1));
    const sage = calls.patches[0]?.color;
    expect(calls.patches).toEqual([
      { id: "a", color: sage },
      { id: "b", color: sage },
    ]);
    expect(results[0]?.message).toBe("Recoloured 2 notes");
    results[0]?.undo?.();
    await waitFor(() => expect(calls.patches).toHaveLength(4));
    expect(calls.patches.slice(2)).toEqual([
      { id: "a", color: "#E8C86A" },
      { id: "b", color: "#9DB4C8" },
    ]);
  });

  it("Tag adds a tag to every note, removes it when all have it; Undo restores each list", async () => {
    const bar = renderBar([a, b]);
    fireEvent.click(within(bar).getByRole("button", { name: "Tag" }));
    const work = screen.getByRole("menuitemcheckbox", { name: "#work" });
    expect(work.getAttribute("aria-checked")).toBe("mixed");
    fireEvent.click(work);
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.tags).toEqual([
      ["a", ["work"]],
      ["b", ["work"]],
    ]);
    expect(results[0]?.message).toBe("Added #work to 2 notes");
    results[0]?.undo?.();
    await waitFor(() => expect(calls.tags).toHaveLength(4));
    expect(calls.tags.slice(2)).toEqual([
      ["a", ["work"]],
      ["b", []],
    ]);
  });

  it("Tag removes a tag every ticked note has", async () => {
    const bar = renderBar([a, b], "all", { tagsOf: () => ["work", "home"] });
    fireEvent.click(within(bar).getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "#home" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.tags).toEqual([
      ["a", ["work"]],
      ["b", ["work"]],
    ]);
    expect(results[0]?.message).toBe("Removed #home from 2 notes");
  });

  it("Attach to… attaches every note; Undo re-attaches or detaches each as it was", async () => {
    const bar = renderBar([a, b]);
    fireEvent.click(await within(bar).findByRole("button", { name: "Attach to…" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Slack/ }));
    await waitFor(() => expect(results).toHaveLength(1));
    const slack = { platform: "windows", target: "slack.exe", label: "Slack" };
    expect(calls.patches).toEqual([
      { id: "a", attach: slack },
      { id: "b", attach: slack },
    ]);
    expect(results[0]?.message).toBe("Attached 2 notes to Slack");
    results[0]?.undo?.();
    await waitFor(() => expect(calls.patches).toHaveLength(4));
    expect(calls.patches.slice(2)).toEqual([
      { id: "a", attach: null },
      { id: "b", attach: { platform: "windows", target: "code.exe", label: "Code" } },
    ]);
  });

  it("Show on desktop puts the others on; Undo takes them off", async () => {
    const bar = renderBar([a, b]);
    fireEvent.click(within(bar).getByRole("button", { name: "Show on desktop" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.patches).toEqual([{ id: "a", on_desktop: true }]);
    expect(results[0]?.message).toBe("Put 1 note on the desktop");
    results[0]?.undo?.();
    await waitFor(() => expect(calls.patches.at(-1)).toEqual({ id: "a", on_desktop: false }));
  });

  it("Export leaves locked notes out and says so", async () => {
    const secret = note("secret", { locked: true });
    const bar = renderBar([a, secret]);
    fireEvent.click(await within(bar).findByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Obsidian/ }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.exports).toEqual([[["a"], "obsidian", "C:/out"]]);
    expect(results[0]!.message).toBe("Exported 1 note to Obsidian, left out 1 locked");
  });

  it("Export of locked notes alone exports nothing", async () => {
    const bar = renderBar([note("secret", { locked: true })]);
    fireEvent.click(await within(bar).findByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Obsidian/ }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.exports).toEqual([]);
    expect(results[0]!.message).toBe("Locked notes aren't exported");
  });

  it("Export offers the destinations and Pinlo's own formats, then a folder, and exports the ticked notes (no undo)", async () => {
    const bar = renderBar([a, b]);
    fireEvent.click(await within(bar).findByRole("button", { name: "Export" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.getAttribute("data-export-destination"))).toEqual(["obsidian", "notion", "word", "google_docs"]);
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.exports).toEqual([[["a", "b"], "pdf", "C:/out"]]);
    expect(results[0]).toEqual({ message: "Exported 2 notes", undo: undefined });
  });

  it("Archive and Trash go through bulk_apply, each undone by its inverse", async () => {
    const bar = renderBar([a]);
    fireEvent.click(within(bar).getByRole("button", { name: "Trash" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.bulk).toEqual([[["a"], "trash"]]);
    expect(results[0]?.message).toBe("Moved “Buy stamps” to Trash");
    results[0]?.undo?.();
    await waitFor(() => expect(calls.bulk.at(-1)).toEqual([["a"], "restore"]));
    cleanup();

    const bar2 = renderBar([a, b]);
    fireEvent.click(within(bar2).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(results).toHaveLength(2));
    expect(calls.bulk.at(-1)).toEqual([["a", "b"], "archive"]);
    expect(results[1]?.message).toBe("Archived 2 notes");
    results[1]?.undo?.();
    await waitFor(() => expect(calls.bulk.at(-1)).toEqual([["a", "b"], "unarchive"]));
  });

  it("in Trash: Restore (undone by trashing again) and Delete forever (asks the page)", async () => {
    const onDeleteForever = vi.fn();
    const bar = renderBar([a, b], "trash", { onDeleteForever });
    expect(within(bar).queryByRole("button", { name: "Pin" })).toBeNull();
    fireEvent.click(within(bar).getByRole("button", { name: "Delete forever" }));
    expect(onDeleteForever).toHaveBeenCalledWith(["a", "b"]);
    expect(calls.bulk).toEqual([]);

    fireEvent.click(within(bar).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(calls.bulk).toEqual([[["a", "b"], "restore"]]);
    results[0]?.undo?.();
    await waitFor(() => expect(calls.bulk.at(-1)).toEqual([["a", "b"], "trash"]));
  });

  it("Clear drops the ticks (no Select mode, Done became Clear); with nothing ticked the actions wait", () => {
    const onDone = vi.fn();
    const bar = renderBar([], "all", { onDone });
    expect(within(bar).getByText("0 selected")).toBeTruthy();
    expect((within(bar).getByRole("button", { name: "Pin" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(bar).getByRole("button", { name: "Clear the selection" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("Esc closes an open panel first; Ctrl+A ticks every note shown", () => {
    const bar = renderBar([a, b]);
    useNotes.setState({ selected: [] });
    fireEvent.click(within(bar).getByRole("button", { name: "Recolour" }));
    expect(screen.getByRole("menu", { name: "Recolour" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Recolour" })).toBeNull();
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(useNotes.getState().selected).toEqual(["a", "b"]);
  });

  /** The platform after `renderBar`, with one call failing. */
  function failing(key: keyof PinloPlatform, fail: (...args: never[]) => Promise<unknown>) {
    const host = fakeHost(calls, [a, b]);
    __setPlatform(new Proxy(host, { get: (target, k) => (k === key ? fail : target[k as keyof PinloPlatform]) }));
  }
  const toast = () => useUndo.getState().action;

  it("a Recolour that writes only some notes says how many", async () => {
    const bar = renderBar([a, b]);
    failing("updateNote", async (patch: NotePatch) => {
      if (patch.id === "b") throw new Error("locked");
      return { ...a, ...patch } as Note;
    });
    fireEvent.click(within(bar).getByRole("button", { name: "Recolour" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Sage" }));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]?.message).toBe("Recoloured 1 of 2 notes");
  });

  it("an Archive that fails says so and offers no Undo", async () => {
    useUndo.getState().dismiss();
    const bar = renderBar([a, b]);
    failing("bulkApply", async () => Promise.reject(new Error("locked database")));
    fireEvent.click(within(bar).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(toast()?.error).toBe(true));
    expect(toast()?.message).toContain("locked database");
    expect(results).toHaveLength(0);
  });

  it("a Tag that fails says so instead of 'Added'", async () => {
    useUndo.getState().dismiss();
    const bar = renderBar([a, b]);
    failing("setNoteTags", async () => Promise.reject(new Error("no tags")));
    fireEvent.click(within(bar).getByRole("button", { name: "Tag" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "#home" }));
    await waitFor(() => expect(toast()?.error).toBe(true));
    expect(results).toHaveLength(0);
  });

  it("an Export that fails says so", async () => {
    useUndo.getState().dismiss();
    const bar = renderBar([a, b]);
    failing("exportNotes", async () => Promise.reject(new Error("read-only folder")));
    fireEvent.click(await within(bar).findByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Obsidian/ }));
    await waitFor(() => expect(toast()?.error).toBe(true));
    expect(toast()?.message).toContain("read-only folder");
  });
});

describe("scrollBottomPadding", () => {
  it("leaves room for the bar in Select mode, so the last row scrolls clear of it", () => {
    expect(scrollBottomPadding(true)).toBe(BAR_BOTTOM + BAR_HEIGHT + 16);
    expect(scrollBottomPadding(true)).toBeGreaterThan(BAR_BOTTOM + BAR_HEIGHT);
  });

  it("keeps the page's own 30 outside Select mode", () => {
    expect(scrollBottomPadding(false)).toBe(30);
  });
});
