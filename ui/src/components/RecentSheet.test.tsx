import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useOverlay } from "../store/overlay";
import type { Note } from "../types";
import { PEEK_DELAY_MS, PEEK_GRACE_MS } from "./overlay/HoverPeek";
import RecentSheet from "./RecentSheet";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Groceries",
    body_md: "Pick these up after work.",
    checklist: [{ id: "c1", text: "Chicken", done: false }],
    color: "#E8C86A",
    opacity: 1,
    pinned: true,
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

function sheet(onPin = vi.fn(), notes = [note()]) {
  render(
    <RecentSheet
      notes={notes}
      onOpen={() => {}}
      onPin={onPin}
      onArchive={() => {}}
      onTrash={() => {}}
      empty={null}
      onExpand={() => {}}
    />,
  );
  return screen.getByRole("article", { name: "Groceries" });
}

beforeEach(() => {
  vi.useFakeTimers();
  useOverlay.getState().close();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("hover peek", () => {
  it("appears only after the pointer rests on a card, and goes when it leaves", () => {
    const card = sheet();
    fireEvent.pointerEnter(card);
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    const peek = screen.getByRole("tooltip", { name: "Peek: Groceries" });
    expect(peek.textContent).toContain("Pinned");
    expect(peek.textContent).toContain("Chicken");
    expect(peek.textContent).toContain("Click to edit");

    // A moment's grace to reach the peek, then it goes.
    fireEvent.pointerLeave(card);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(PEEK_GRACE_MS));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("the pointer moved onto the peek keeps it up, and a click on it opens the note's Edit", () => {
    const card = sheet();
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    fireEvent.pointerLeave(card);
    const peek = screen.getByRole("tooltip", { name: "Peek: Groceries" });
    fireEvent.pointerEnter(peek);
    act(() => void vi.advanceTimersByTime(PEEK_GRACE_MS * 3));
    expect(screen.getByRole("tooltip")).toBeTruthy();

    fireEvent.click(peek);
    expect(useOverlay.getState().mode).toBe("edit");
    expect(useOverlay.getState().note?.id).toBe("n1");
  });

  it("a double-click on the peek opens Edit too", () => {
    const card = sheet();
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    fireEvent.doubleClick(screen.getByRole("tooltip"));
    expect(useOverlay.getState().mode).toBe("edit");
  });

  it("the peek counts the note's pictures", () => {
    const picture = (id: string) => ({ id, file: `${id}.png`, width: 640, height: 480 });
    const card = sheet(vi.fn(), [note({ images: [picture("a"), picture("b"), picture("c")] })]);
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    expect(screen.getByRole("tooltip").textContent).toContain("3 pictures");
  });

  it("a pass over a card that does not rest shows nothing", () => {
    const card = sheet();
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS / 2));
    fireEvent.pointerLeave(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("P pins and E edits the peeked note", () => {
    const onPin = vi.fn();
    const card = sheet(onPin);
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));

    fireEvent.keyDown(window, { key: "p" });
    expect(onPin).toHaveBeenCalledWith(expect.objectContaining({ id: "n1" }));

    fireEvent.keyDown(window, { key: "e" });
    expect(useOverlay.getState().mode).toBe("edit");
    expect(useOverlay.getState().note?.id).toBe("n1");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("pictures on a recent card", () => {
  it("a strip along the card's bottom, after the text; no +N for one picture", () => {
    const picture = (id: string) => ({ id, file: `${id}.png`, width: 1600, height: 900 });
    const card = sheet(vi.fn(), [note({ body_md: "milk", images: [picture("a")] })]);
    const strip = card.querySelector("[data-image-strip]") as HTMLElement;
    expect(strip).toBeTruthy();
    expect(strip.querySelectorAll("[data-note-image]")).toHaveLength(1);
    expect(strip.textContent).not.toContain("+");
    expect(within(card).getByText("milk").compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a locked note shows no pictures", () => {
    const picture = (id: string) => ({ id, file: `${id}.png`, width: 1600, height: 900 });
    const card = sheet(vi.fn(), [note({ locked: true, images: [picture("a")] })]);
    expect(card.querySelector("[data-image-strip]")).toBeNull();
  });
});

describe("right-click menu", () => {
  function menuSheet() {
    const handlers = { onPin: vi.fn(), onArchive: vi.fn(), onTrash: vi.fn() };
    render(<RecentSheet notes={[note()]} onOpen={() => {}} {...handlers} empty={null} onExpand={() => {}} />);
    fireEvent.contextMenu(screen.getByRole("article", { name: "Groceries" }), { clientX: 40, clientY: 40 });
    return handlers;
  }

  it("opens on right-click with the reference's items", () => {
    menuSheet();
    const menu = screen.getByRole("menu", { name: "Groceries actions" });
    const labels = [...menu.querySelectorAll('[role^="menuitem"]')].map(
      (item) => item.getAttribute("aria-label") ?? item.textContent,
    );
    expect(labels).toEqual(
      expect.arrayContaining([
        "ViewSpace",
        "EditE",
        "UnpinP",
        "Show on desktop",
        "ArchiveA",
        "Move to trashDel",
        "Sage",
      ]),
    );
  });

  it("runs an item by its key and closes", () => {
    const { onArchive } = menuSheet();
    fireEvent.keyDown(window, { key: "a" });
    expect(onArchive).toHaveBeenCalledWith(expect.objectContaining({ id: "n1" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Space opens View on the note; Esc just closes", () => {
    menuSheet();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(useOverlay.getState().mode).toBe("none");

    fireEvent.contextMenu(screen.getByRole("article", { name: "Groceries" }), { clientX: 40, clientY: 40 });
    fireEvent.keyDown(window, { key: " " });
    expect(useOverlay.getState().mode).toBe("view");
    expect(useOverlay.getState().note?.id).toBe("n1");
  });

  it("closes on a press outside it", () => {
    menuSheet();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Complex cards and scrolling the peek", () => {
  const complex = note({
    id: "c1",
    kind: "complex",
    title: "Team call",
    body_md: "## Agenda\nWalk through **Home**\n- [ ] Book room",
    checklist: [],
  });

  function complexSheet() {
    render(
      <RecentSheet notes={[complex]} onOpen={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} empty={null} onExpand={() => {}} />,
    );
    return screen.getByRole("article", { name: "Team call" });
  }

  it("a Complex card shows the note rendered and zoomed out, not its raw Markdown", () => {
    const card = complexSheet();
    expect(card.querySelector(".pinlo-thumb h2")?.textContent).toBe("Agenda");
    expect(card.querySelector(".pinlo-thumb strong")?.textContent).toBe("Home");
    expect(card.textContent).not.toContain("##");
    expect(card.textContent).not.toContain("**");
  });

  it("the wheel over the peek scrolls the note in it, and is not taken for the page scrolling away", () => {
    const card = complexSheet();
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    const peek = screen.getByRole("tooltip");
    const scroller = peek.querySelector<HTMLElement>(".overflow-hidden .overflow-hidden")!;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 900 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 300 });

    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    peek.dispatchEvent(wheel);
    expect(scroller.scrollTop).toBe(120);
    expect(wheel.defaultPrevented).toBe(true);
    fireEvent.scroll(scroller);
    expect(screen.getByRole("tooltip")).toBeTruthy();
  });

  it("the wheel over a card is the page's", () => {
    const card = complexSheet();
    fireEvent.pointerEnter(card);
    act(() => void vi.advanceTimersByTime(PEEK_DELAY_MS));
    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    card.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
  });
});

/** The row is one Tab stop; arrows move along it. */
describe("the row from the keyboard", () => {
  const three = [
    note({ id: "a", title: "Alpha" }),
    note({ id: "b", title: "Bravo" }),
    note({ id: "c", title: "Charlie" }),
  ];
  function row(onArchive = vi.fn(), onTrash = vi.fn()) {
    render(
      <RecentSheet
        notes={three}
        onOpen={() => {}}
        onPin={() => {}}
        onArchive={onArchive}
        onTrash={onTrash}
        empty={null}
        onExpand={() => {}}
      />,
    );
  }
  const opener = (name: string) =>
    within(screen.getByRole("article", { name })).getAllByRole("button").find((b) => b.hasAttribute("data-card-open"))!;

  it("only one card's opener is in the Tab order, and the strip's icons are not", () => {
    row();
    const tabbable = [...document.querySelectorAll<HTMLElement>("article button")].filter((b) => b.tabIndex >= 0);
    expect(tabbable).toEqual([opener("Alpha")]);
    // The icons still work by pointer.
    expect(screen.getByRole("button", { name: "Archive Alpha" })).toBeTruthy();
  });

  it("→ and ← move focus along the row, and the Tab stop follows", () => {
    row();
    opener("Alpha").focus();
    fireEvent.keyDown(opener("Alpha"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(opener("Bravo"));
    expect(opener("Bravo").tabIndex).toBe(0);
    expect(opener("Alpha").tabIndex).toBe(-1);
    fireEvent.keyDown(opener("Bravo"), { key: "End" });
    expect(document.activeElement).toBe(opener("Charlie"));
    fireEvent.keyDown(opener("Charlie"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(opener("Charlie"));
    fireEvent.keyDown(opener("Charlie"), { key: "Home" });
    expect(document.activeElement).toBe(opener("Alpha"));
  });

  it("A archives and Del trashes the focused card", () => {
    const onArchive = vi.fn();
    const onTrash = vi.fn();
    row(onArchive, onTrash);
    opener("Bravo").focus();
    fireEvent.keyDown(opener("Bravo"), { key: "a" });
    expect(onArchive).toHaveBeenCalledWith(three[1]);
    fireEvent.keyDown(opener("Bravo"), { key: "Delete" });
    expect(onTrash).toHaveBeenCalledWith(three[1]);
  });
});

/** A card with no title still says what it is. */
describe("a card with no title", () => {
  function one(overrides: Partial<Note>) {
    render(
      <RecentSheet
        notes={[note({ title: "", checklist: [], ...overrides })]}
        onOpen={() => {}}
        onPin={() => {}}
        onArchive={() => {}}
        onTrash={() => {}}
        empty={null}
        onExpand={() => {}}
      />,
    );
  }

  it("takes its first line as the title, and the rest as its text", () => {
    one({ body_md: "Call the bank\nabout the card that expired" });
    const card = screen.getByRole("article", { name: "Call the bank" });
    expect(within(card).getByRole("heading").textContent).toBe("Call the bank");
    expect(card.textContent).toContain("about the card that expired");
    expect(card.textContent?.match(/Call the bank/g)).toHaveLength(1);
  });

  it("a note of pictures alone says how many", () => {
    one({ body_md: "", images: [{ id: "i1", file: "a.png", width: 10, height: 10 }, { id: "i2", file: "b.png", width: 10, height: 10 }] });
    expect(screen.getByRole("article", { name: "2 pictures" })).toBeTruthy();
  });

  it("a locked note gives nothing away", () => {
    one({ body_md: "PIN is 4821", locked: true });
    expect(screen.getByRole("article", { name: "Untitled" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("4821");
  });
});

/** The right-end fade starts where the cards start, not above them. */
describe("the sheet's right-end fade", () => {
  it("starts at the cards' top, as does the margin beside it", () => {
    sheet();
    const fades = [...document.querySelectorAll<HTMLElement>("[data-sheet-edge]")];
    expect(fades).toHaveLength(2);
    for (const fade of fades) expect(fade.style.top).toBe("calc(103.8px * var(--k, 1))");
  });
});

/** A click anywhere on the sheet opens Expanded, not only on its chevron. */
describe("opening Expanded from the sheet", () => {
  function sheetWith(onExpand: () => void, onOpen = vi.fn(), onArchive = vi.fn()) {
    render(
      <RecentSheet
        notes={[note()]}
        onOpen={onOpen}
        onPin={() => {}}
        onArchive={onArchive}
        onTrash={() => {}}
        empty={null}
        onExpand={onExpand}
      />,
    );
  }

  it("a click on the sheet's heading or its bare paper opens Expanded", () => {
    const onExpand = vi.fn();
    sheetWith(onExpand);
    fireEvent.click(screen.getByRole("heading", { name: /Recent/ }));
    expect(onExpand).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("region", { name: "Recent notes" }));
    expect(onExpand).toHaveBeenCalledTimes(2);
  });

  it("a click on a card, or on one of its icons, does what it always did instead", () => {
    const onExpand = vi.fn();
    const onOpen = vi.fn();
    const onArchive = vi.fn();
    sheetWith(onExpand, onOpen, onArchive);
    const card = screen.getByRole("article", { name: "Groceries" });
    fireEvent.click(within(card).getAllByRole("button").find((b) => b.hasAttribute("data-card-open"))!);
    fireEvent.click(screen.getByRole("button", { name: "Archive Groceries" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onArchive).toHaveBeenCalledTimes(1);
    expect(onExpand).not.toHaveBeenCalled();
  });

  it("the chevron still opens it once, not twice", () => {
    const onExpand = vi.fn();
    sheetWith(onExpand);
    fireEvent.click(screen.getByRole("button", { name: "Expand Home" }));
    expect(onExpand).toHaveBeenCalledTimes(1);
  });
});

describe("an untitled note's name", () => {
  it("names the card and its buttons as Your Notes does, cut, not the whole first line", () => {
    const line = "brown plan pasta plan list invoice pasta recipe ideas review draft Lahore garden recipe garden chapter";
    render(<RecentSheet notes={[note({ title: "", body_md: line })]} onOpen={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} empty={null} onExpand={() => {}} />);
    const card = screen.getByRole("article");
    const name = card.getAttribute("aria-label")!;
    expect(name.length).toBeLessThanOrEqual(41);
    expect(name.endsWith("…")).toBe(true);
    expect(within(card).getByRole("button", { name: `Archive ${name}` })).toBeTruthy();
  });

  it("keeps a given title whole", () => {
    const title = "A title the user wrote that is longer than forty characters in all";
    render(<RecentSheet notes={[note({ title })]} onOpen={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} empty={null} onExpand={() => {}} />);
    expect(screen.getByRole("article", { name: title })).toBeTruthy();
  });

  it("puts only the start of a huge paste in the card", () => {
    const body = "first line\n" + "y".repeat(5_000_000);
    const { container } = render(<RecentSheet notes={[note({ title: "", body_md: body })]} onOpen={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} empty={null} onExpand={() => {}} />);
    expect(container.textContent!.length).toBeLessThan(10_000);
  });
});

/** The corner shortcut hints that are showing (components/ShortcutHint). */
function shownHints(): string[] {
  return [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent ?? "");
}

describe("the Recent row's shortcut hint", () => {
  it("names the row's keys while a card has focus", () => {
    render(<RecentSheet notes={[note()]} onOpen={() => {}} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} empty={null} onExpand={() => {}} />);
    expect(shownHints()).toEqual([]);
    act(() => document.querySelector<HTMLElement>("[data-card-open]")!.focus());
    expect(shownHints()).toEqual(["← → move · A archive · Del trash"]);
    act(() => screen.getByRole("button", { name: "Expand Home" }).focus());
    expect(shownHints()).toEqual([]);
  });
});
