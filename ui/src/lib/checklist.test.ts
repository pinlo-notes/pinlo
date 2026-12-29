import { describe, expect, it } from "vitest";

import {
  addItem,
  moveItem,
  newItem,
  remaining,
  removeItem,
  renameItem,
  toggleItem,
} from "./checklist";
import type { ChecklistItem } from "../types";

function list(...texts: string[]): ChecklistItem[] {
  return texts.map((text, index) => ({ id: `i${index}`, text, done: false }));
}

const texts = (items: ChecklistItem[]) => items.map((item) => item.text);

describe("checklist", () => {
  it("gives every new item a distinct id", () => {
    // Two items with the same text are ordinary; two with the same id would
    // make React reuse a row and tick the wrong box.
    expect(newItem("milk").id).not.toBe(newItem("milk").id);
  });

  it("appends an item", () => {
    expect(texts(addItem(list("a"), "b"))).toEqual(["a", "b"]);
  });

  it("refuses a blank item and leaves the array identical", () => {
    const items = list("a");
    expect(addItem(items, "   ")).toBe(items);
  });

  it("ticks and unticks one item without touching the others", () => {
    const items = list("a", "b");
    const ticked = toggleItem(items, "i0");

    expect(ticked[0]?.done).toBe(true);
    expect(ticked[1]?.done).toBe(false);
    expect(toggleItem(ticked, "i0")[0]?.done).toBe(false);
  });

  it("renames in place", () => {
    expect(texts(renameItem(list("a", "b"), "i1", "bee"))).toEqual(["a", "bee"]);
  });

  it("deletes by id", () => {
    expect(texts(removeItem(list("a", "b", "c"), "i1"))).toEqual(["a", "c"]);
  });

  it("moves an item up and down", () => {
    const items = list("a", "b", "c");

    expect(texts(moveItem(items, 2, 0))).toEqual(["c", "a", "b"]);
    expect(texts(moveItem(items, 0, 2))).toEqual(["b", "c", "a"]);
    expect(texts(moveItem(items, 1, 2))).toEqual(["a", "c", "b"]);
  });

  it("returns the same array for a move that goes nowhere", () => {
    // Identity, not equality: a no-op drag must not mark the note dirty or
    // re-render the list.
    const items = list("a", "b");

    expect(moveItem(items, 0, 0)).toBe(items);
    expect(moveItem(items, 0, -1)).toBe(items);
    expect(moveItem(items, 1, 5)).toBe(items);
    expect(moveItem(items, 9, 0)).toBe(items);
  });

  it("counts what is left to do", () => {
    expect(remaining(list("a", "b"))).toBe(2);
    expect(remaining(toggleItem(list("a", "b"), "i0"))).toBe(1);
    expect(remaining([])).toBe(0);
  });
});

describe("a list typed as a list", () => {
  it("becomes the checklist; other lines stay the body", async () => {
    const { typedChecklist } = await import("./checklist");
    const made = typedChecklist("Get these:\n- milk\n* eggs\n• bread\n[x] butter\n[ ] jam\nThanks");
    expect(made?.body).toBe("Get these:\nThanks");
    expect(made?.checklist.map((item) => [item.text, item.done])).toEqual([
      ["milk", false],
      ["eggs", false],
      ["bread", false],
      ["butter", true],
      ["jam", false],
    ]);
  });

  it("leaves one dash line, and text with no list, alone", async () => {
    const { typedChecklist } = await import("./checklist");
    expect(typedChecklist("- just one thought")).toBeNull();
    expect(typedChecklist("Call the dentist\nabout Friday")).toBeNull();
    expect(typedChecklist("-milk\n-eggs")).toBeNull();
  });
});
