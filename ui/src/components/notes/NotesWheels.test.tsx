import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useReminders } from "../../store/reminders";
import type { Note, NotePatch } from "../../types";
import NotesWheels from "./NotesWheels";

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

const notes = [
  note({ id: "a", title: "Water the plants" }),
  note({ id: "b", title: "Groceries" }),
  note({ id: "c", title: "Weekly team call" }),
];

function renderWheels(onActivate = vi.fn(), sectionNotes = notes, onTick = vi.fn()) {
  useNotes.setState({ notes: sectionNotes });
  render(
    <div data-notes-scroll>
      <NotesWheels
        sections={[{ key: "pinned", label: "Pinned", notes: sectionNotes }]}
        folded={[]}
        onToggleFold={vi.fn()}
        tagsOf={() => []}
        snippets={null}
        selected={[]}
        onActivate={onActivate}
        onEdit={vi.fn()}
        onPin={vi.fn()}
        onArchive={vi.fn()}
        onTrash={vi.fn()}
        onRestore={vi.fn()}
        onDelete={vi.fn()}
        onTick={onTick}
      />
    </div>,
  );
  return onActivate;
}

const counter = () => document.querySelector("[data-wheel-counter]")?.textContent;
const front = () => document.querySelector('[data-wheel-card="0"]')?.getAttribute("data-note-id");
/** Where the track's thumb sits (the dots became a track): 1 for the first card. */
const track = () => (document.querySelector("[data-wheel-track]") as HTMLInputElement | null)?.value;

describe("the narrow window's wheel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useReminders.setState({ upcoming: [], loading: false, error: null });
    useForeground.setState({ available: false, seen: [] });
    __setPlatform(desktopHost(async (patch: NotePatch) => note({ id: patch.id })));
  });
  afterEach(() => {
    cleanup();
    __setPlatform(null);
    vi.useRealTimers();
  });

  it("rests on the first card: nothing above, the next one dim below; counter and track in the header", () => {
    renderWheels();
    expect(front()).toBe("a");
    expect(document.querySelector('[data-wheel-card="-1"]')).toBeNull();
    const below = document.querySelector<HTMLElement>('[data-wheel-card="1"]');
    expect(below?.getAttribute("data-note-id")).toBe("b");
    expect(below?.style.opacity).toBe("0.4");
    expect(below?.style.transform).toContain("scale(0.94)");
    expect(counter()).toBe("1 of 3");
    expect(track()).toBe("1");
  });

  it("an arrow key on the front card moves one card; the counter reads from → to while it moves", () => {
    renderWheels();
    fireEvent.keyDown(screen.getByRole("button", { name: "Water the plants" }), { key: "ArrowDown" });
    expect(front()).toBe("b");
    expect(counter()).toBe("1 → 2 of 3");
    expect(track()).toBe("2");
    act(() => vi.advanceTimersByTime(400));
    expect(counter()).toBe("2 of 3");
    // The card before is kept for the step, but no longer shows above the front one.
    const before = document.querySelector<HTMLElement>('[data-wheel-card="-1"]');
    expect(before?.getAttribute("data-note-id")).toBe("a");
    expect(before?.style.opacity).toBe("0");
    expect(document.querySelector('[data-wheel-card="1"]')?.getAttribute("data-note-id")).toBe("c");

    fireEvent.keyDown(screen.getByRole("button", { name: "Groceries" }), { key: "ArrowLeft" });
    expect(front()).toBe("a");
  });

  it("Home and End go to the first and last card", () => {
    renderWheels();
    fireEvent.keyDown(screen.getByRole("button", { name: "Water the plants" }), { key: "End" });
    expect(front()).toBe("c");
    act(() => vi.advanceTimersByTime(400));
    expect(counter()).toBe("3 of 3");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Home" });
    expect(front()).toBe("a");
  });

  it("stops at the ends", () => {
    renderWheels();
    fireEvent.keyDown(screen.getByRole("button", { name: "Water the plants" }), { key: "ArrowUp" });
    expect(front()).toBe("a");
  });

  it("a click on a dim card brings it to the front; a click on the front card activates it", () => {
    const onActivate = renderWheels();
    fireEvent.click(screen.getByRole("button", { name: "Bring Groceries to the front" }));
    expect(front()).toBe("b");
    expect(onActivate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Groceries" }));
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), notes);
  });

  it("the front card ticks from its box, with no Select mode", () => {
    const onTick = vi.fn();
    const onActivate = renderWheels(vi.fn(), notes, onTick);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select " + notes[0]!.title }));
    expect(onTick).toHaveBeenCalledWith(notes[0]!.id, false, notes.map((n) => n.id));
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("the counter opens the section's titles; one picked comes to the front", () => {
    renderWheels();
    fireEvent.click(document.querySelector("[data-wheel-counter]") as HTMLElement);
    const list = screen.getByRole("listbox", { name: "Jump to a note" });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["Water the plants1", "Groceries2", "Weekly team call3"]);
    fireEvent.click(within(list).getByRole("option", { name: /Weekly team call/ }));
    expect(front()).toBe("c");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("the track moves the wheel to where it is dragged", () => {
    renderWheels();
    fireEvent.change(screen.getByRole("slider", { name: "Move through Pinned" }), { target: { value: "3" } });
    expect(front()).toBe("c");
  });

  it("keeps the dim cards out of the way of a screen reader and Tab", () => {
    renderWheels();
    const below = document.querySelector('[data-wheel-card="1"]') as HTMLElement;
    expect(below.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(within(below).getByRole("button", { name: "Bring Groceries to the front" }).tabIndex).toBe(-1);
  });

  it("a mouse notch over a wheel in view steps once and claims the event", () => {
    renderWheels();
    const wheel = document.querySelector("[data-wheel]") as HTMLElement;
    const event = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
    act(() => {
      wheel.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(front()).toBe("b");
  });

  it("a section of one note shows that card alone: no peeks, no counter, no track", () => {
    renderWheels(vi.fn(), [notes[0]!]);
    expect(front()).toBe("a");
    expect(counter()).toBeUndefined();
    expect(track()).toBeUndefined();
    expect(screen.queryByRole("group")).toBeNull();
  });
});
