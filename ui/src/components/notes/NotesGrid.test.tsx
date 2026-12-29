import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useReminders } from "../../store/reminders";
import type { Note, NotePatch } from "../../types";
import NotesGrid from "./NotesGrid";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "oat milk",
    checklist: [
      { id: "c1", text: "milk", done: true },
      { id: "c2", text: "eggs", done: false },
    ],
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
    ...overrides,
  };
}

/** Only what the card and its menu reach for; anything else is a test bug. */
function desktopHost(updateNote: (patch: NotePatch) => Promise<Note>): PinloPlatform {
  return new Proxy({ name: "tauri", hasDesktopSurfaces: true, updateNote } as unknown as PinloPlatform, {
    get(target, key) {
      if (key in target) return target[key as keyof PinloPlatform];
      if (key === "then") return undefined;
      return () => {
        throw new Error(`unexpected platform call: ${String(key)}`);
      };
    },
  });
}

const noOp = () => {};

function renderGrid(notes: Note[]) {
  useNotes.setState({ notes });
  return render(
    <NotesGrid
      sections={[{ key: "rest", label: "Everything else", notes }]}
      tagsOf={() => [{ id: "t1", name: "work", color: "#fff", kind: "manual" }]}
      snippets={null}
      folded={[]}
      onToggleFold={noOp}
      reorderable={false}
      selected={[]}
      onActivate={noOp}
      onEdit={noOp}
      onView={noOp}
      onTick={noOp}
      onPin={noOp}
      onArchive={noOp}
      onTrash={noOp}
      onRestore={noOp}
      onDelete={noOp}
      onReorder={noOp}
    />,
  );
}

describe("a Your Notes card", () => {
  let patches: NotePatch[];

  beforeEach(() => {
    patches = [];
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useForeground.setState({
      available: true,
      seen: [
        { target: "code.exe", label: "Code" },
        // Pinlo itself is seen in front, but never offered.
        { target: "pinlo-desktop.exe", label: "Pinlo" },
        { target: "slack.exe", label: "Slack" },
      ],
    });
    __setPlatform(
      desktopHost(async (patch) => {
        patches.push(patch);
        return note({ id: patch.id });
      }),
    );
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
  });

  it("a note's pictures are a strip along the card's bottom, three at most and +N, the title alone in its row", () => {
    const picture = (id: string) => ({ id, file: `${id}.png`, width: 1600, height: 900 });
    renderGrid([note({ body_md: "milk", images: ["a", "b", "c", "d", "e"].map(picture) })]);
    const card = screen.getByRole("article", { name: /Groceries/ });
    const strip = card.querySelector("[data-image-strip]") as HTMLElement;
    expect(strip).toBeTruthy();
    expect(strip.querySelectorAll("[data-note-image]")).toHaveLength(3);
    expect(strip.textContent).toContain("+2");
    // After the text, not in the title's row.
    expect(screen.getByText("milk").compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.querySelector("h3")?.querySelector("[data-note-image]")).toBeNull();
    expect(strip.contains(card.querySelector("h3"))).toBe(false);
    // The text keeps to two whole lines above the strip; without pictures, three.
    expect(screen.getByText("milk").className).toContain("line-clamp-2");
  });

  it("draws the card at full strength whatever its desktop opacity", () => {
    renderGrid([note({ title: "Faded", opacity: 0.4 })]);
    const card = screen.getByRole("article", { name: "Faded" });
    // The opacity is the desktop square's setting, not how the note looks here.
    expect(card.style.opacity).toBe("");
  });

  it("an archived card offers Unarchive on its band, not a pin", () => {
    const onArchive = vi.fn();
    useNotes.setState({ notes: [] });
    const archived = note({ title: "Old", archived_at: 5 });
    render(
      <NotesGrid
        sections={[{ key: "archived", label: "Archived", notes: [archived] }]}
        tagsOf={() => []}
        snippets={null}
        folded={[]}
        onToggleFold={noOp}
        reorderable={false}
        selected={[]}
        onActivate={noOp}
        onEdit={noOp}
        onView={noOp}
        onTick={noOp}
        onPin={noOp}
        onArchive={onArchive}
        onTrash={noOp}
        onRestore={noOp}
        onDelete={noOp}
          onReorder={noOp}
      />,
    );
    expect(screen.queryByRole("button", { name: "Pin Old" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unarchive Old" }));
    expect(onArchive).toHaveBeenCalledWith(archived);
  });

  it("shows the section heading, the band's icons and the footer chips", () => {
    renderGrid([note({ attached_platform: "windows", attached_target: "code.exe", attached_label: "VS Code" })]);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Everything else·1");
    const card = screen.getByRole("article", { name: "Groceries" });
    expect(within(card).getByText("VS Code")).toBeTruthy();
    expect(within(card).getByRole("img", { name: "Kept on the desktop" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Pin Groceries" })).toBeTruthy();
    expect(within(card).getByText("1 of 2 left")).toBeTruthy();
    expect(within(card).getByText("#work")).toBeTruthy();
  });

  it("⋯ opens the note menu; Attach to… lists the apps seen and attaches", async () => {
    renderGrid([note()]);
    fireEvent.click(screen.getByRole("button", { name: "More actions for Groceries" }));
    const menu = await screen.findByRole("menu", { name: "Groceries actions" });
    fireEvent.click(await within(menu).findByRole("menuitem", { name: /^Attach to/ }));

    const list = await screen.findByRole("group", { name: "Attach to" });
    expect(within(list).getAllByRole("menuitemradio").map((el) => el.getAttribute("title"))).toEqual([
      "code.exe",
      "slack.exe",
    ]);
    fireEvent.click(within(list).getByRole("menuitemradio", { name: /^Slack/ }));

    await waitFor(() =>
      expect(patches).toEqual([
        { id: "n1", attach: { platform: "windows", target: "slack.exe", label: "Slack" } },
      ]),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("attaches to a typed .exe name, and detaches", async () => {
    renderGrid([note({ attached_platform: "windows", attached_target: "code.exe", attached_label: "Code" })]);
    const card = screen.getByRole("article", { name: "Groceries" });

    // Right-click opens the same menu.
    fireEvent.contextMenu(card, { clientX: 40, clientY: 40 });
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Attach to/ }));
    fireEvent.change(screen.getByLabelText("Find an app or type its .exe name"), { target: { value: "WhatsApp" } });
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach “WhatsApp.exe”" }));
    await waitFor(() =>
      expect(patches.at(-1)).toEqual({
        id: "n1",
        attach: { platform: "windows", target: "WhatsApp.exe", label: "WhatsApp" },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions for Groceries" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Attach to/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Detach from Code" }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ id: "n1", attach: null }));
  });

  it("typing in the attach field does not run the menu's letter keys", async () => {
    const onArchive = vi.fn();
    useNotes.setState({ notes: [note()] });
    render(
      <NotesGrid
        sections={[{ key: "rest", label: "Everything else", notes: [note()] }]}
        tagsOf={() => []}
        snippets={null}
        folded={[]}
        onToggleFold={noOp}
        reorderable={false}
        selected={[]}
        onActivate={noOp}
        onEdit={noOp}
        onView={noOp}
        onTick={noOp}
        onPin={noOp}
        onArchive={onArchive}
        onTrash={noOp}
        onRestore={noOp}
        onDelete={noOp}
          onReorder={noOp}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "More actions for Groceries" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Attach to/ }));
    const field = screen.getByLabelText("Find an app or type its .exe name");
    fireEvent.keyDown(field, { key: "a" });
    expect(onArchive).not.toHaveBeenCalled();
    // Esc steps back to the menu rather than closing it.
    fireEvent.keyDown(field, { key: "Escape" });
    expect(await screen.findByRole("menuitem", { name: /^Archive/ })).toBeTruthy();
  });
  it("ticks from the band's drawn box, not by a mode; a click on the card activates it, a double-click edits", () => {
    const onActivate = vi.fn();
    const onEdit = vi.fn();
    const onTick = vi.fn();
    useNotes.setState({ notes: [note()] });
    const props = {
      sections: [{ key: "rest", label: "Everything else", notes: [note()] }],
      folded: [] as string[],
      onToggleFold: noOp,
      tagsOf: () => [],
      snippets: null,
      reorderable: false,
      onActivate,
      onEdit,
      onView: noOp,
      onPin: noOp,
      onArchive: noOp,
      onTrash: noOp,
      onRestore: noOp,
      onDelete: noOp,
      onTick,
      onReorder: noOp,
    };
    const { rerender } = render(<NotesGrid {...props} selected={[]} />);
    const card = within(screen.getByRole("article", { name: "Groceries" }));
    const box = card.getByRole("checkbox", { name: "Select Groceries" });
    expect(box.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(box);
    expect(onTick).toHaveBeenCalledWith("n1", false, ["n1"]);
    expect(onActivate).not.toHaveBeenCalled();

    fireEvent.click(card.getByRole("button", { name: "Groceries" }));
    expect(onActivate).toHaveBeenCalledTimes(1);
    fireEvent.doubleClick(card.getByRole("button", { name: "Groceries" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    fireEvent.click(card.getByRole("button", { name: "Groceries" }), { shiftKey: true });
    expect(onTick).toHaveBeenLastCalledWith("n1", true, ["n1"]);

    rerender(<NotesGrid {...props} selected={["n1"]} />);
    const ticked = screen.getByRole("checkbox", { name: "Select Groceries" });
    expect(ticked.getAttribute("aria-checked")).toBe("true");
    // Fill and tick both follow the theme, never the paper's ink.
    expect(ticked.style.background).toBe("var(--color-tick-box)");
    expect(ticked.style.color).toBe("var(--color-tick)");
    expect(ticked.querySelector("svg")).not.toBeNull();
  });

  it("a section folds from its heading, and the card is one Tab stop", () => {
    const onToggleFold = vi.fn();
    useNotes.setState({ notes: [note()] });
    const base = {
      sections: [{ key: "rest", label: "Everything else", notes: [note(), note({ id: "n2", title: "Second" })] }],
      onToggleFold,
      tagsOf: () => [],
      snippets: null,
      reorderable: false,
      selected: [] as string[],
      onActivate: noOp,
      onEdit: noOp,
      onView: noOp,
      onPin: noOp,
      onArchive: noOp,
      onTrash: noOp,
      onRestore: noOp,
      onDelete: noOp,
      onTick: noOp,
      onReorder: noOp,
    };
    const { rerender } = render(<NotesGrid {...base} folded={[]} />);
    expect(screen.getByRole("button", { name: "Groceries" }).tabIndex).toBe(0);
    expect(screen.getByRole("button", { name: "Second" }).tabIndex).toBe(-1);
    expect(screen.getByRole("button", { name: "Pin Groceries" }).tabIndex).toBe(-1);
    fireEvent.click(screen.getByRole("button", { name: /Everything else/ }));
    expect(onToggleFold).toHaveBeenCalledWith("rest");
    rerender(<NotesGrid {...base} folded={["rest"]} />);
    expect(screen.queryByRole("article", { name: "Groceries" })).toBeNull();
  });
  it("the wheel over a card is the page's: it scrolls on and brings up no peek", () => {
    renderGrid([note()]);
    const card = screen.getByRole("article", { name: "Groceries" });
    const turn = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
    act(() => {
      card.dispatchEvent(turn);
    });
    expect(turn.defaultPrevented).toBe(false);
    expect(screen.queryByRole("tooltip", { name: "Peek: Groceries" })).toBeNull();
  });
});
