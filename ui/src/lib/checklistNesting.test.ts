import { describe, expect, it } from "vitest";

import type { ChecklistItem } from "../types";
import {
  addItemAt,
  checklistToMarkdown,
  complexBody,
  indentItem,
  insertAfter,
  moveBlock,
  outdentItem,
  removeNested,
  tasksFromMarkdown,
} from "./checklist";

/** "a", " b", "  c" → items whose depth is the number of leading spaces. */
function tree(...lines: string[]): ChecklistItem[] {
  return lines.map((line, index) => ({
    id: `i${index}`,
    text: line.trim(),
    done: false,
    depth: line.length - line.trimStart().length,
  }));
}

const shape = (items: ChecklistItem[]) => items.map((item) => " ".repeat(item.depth ?? 0) + item.text);

describe("nested checklist", () => {
  it("Tab nests an item under the one above, children and all", () => {
    const items = tree("a", "b", " c");
    expect(shape(indentItem(items, "i1"))).toEqual(["a", " b", "  c"]);
  });

  it("Tab cannot nest the first item, or nest deeper than one level below the item above", () => {
    const items = tree("a", " b");
    expect(indentItem(items, "i0")).toBe(items);
    expect(indentItem(items, "i1")).toBe(items);
  });

  it("Shift+Tab lifts an item and its children a level", () => {
    expect(shape(outdentItem(tree("a", " b", "  c"), "i1"))).toEqual(["a", "b", " c"]);
    const top = tree("a");
    expect(outdentItem(top, "i0")).toBe(top);
  });

  it("Enter adds a sibling, or a first child when the item already has children", () => {
    const sibling = insertAfter(tree("a", "b"), "i0")!;
    expect(shape(sibling.items)).toEqual(["a", "", "b"]);
    const child = insertAfter(tree("a", " b"), "i0")!;
    expect(shape(child.items)).toEqual(["a", " ", " b"]);
    expect(child.items[1]!.id).toBe(child.id);
  });

  it("the add line can only nest one level under the last item", () => {
    expect(shape(addItemAt(tree("a"), "b", 1))).toEqual(["a", " b"]);
    expect(shape(addItemAt(tree("a"), "b", 3))).toEqual(["a", " b"]);
    expect(shape(addItemAt([], "a", 2))).toEqual(["a"]);
  });

  it("removing a parent keeps its children, one level up", () => {
    expect(shape(removeNested(tree("a", " b", "  c", "d"), "i1"))).toEqual(["a", " c", "d"]);
  });

  it("moving an item takes its children past the neighbouring sibling", () => {
    const items = tree("a", " a1", "b", " b1");
    expect(shape(moveBlock(items, "i2", -1))).toEqual(["b", " b1", "a", " a1"]);
    expect(shape(moveBlock(items, "i0", 1))).toEqual(["b", " b1", "a", " a1"]);
    // At the edge of its parent there is nowhere to go.
    expect(moveBlock(items, "i1", -1)).toBe(items);
  });
});

describe("checklist ⇄ Markdown tasks", () => {
  it("writes the checklist as task lines, two spaces a level", () => {
    const items = tree("a", " b");
    items[1]!.done = true;
    expect(checklistToMarkdown(items)).toBe("- [ ] a\n  - [x] b");
  });

  it("lifts task lines out of a body, nesting and ticks intact, and keeps the rest", () => {
    const { items, rest } = tasksFromMarkdown("## Plan\n\n- [ ] a\n  - [x] b\n\nnotes");
    expect(shape(items)).toEqual(["a", " b"]);
    expect(items[1]!.done).toBe(true);
    expect(rest).toBe("## Plan\n\nnotes");
  });

  it("folds an old separate checklist into a Complex body", () => {
    expect(complexBody({ body_md: "Intro\n", checklist: tree("a") })).toBe("Intro\n\n- [ ] a");
    expect(complexBody({ body_md: "", checklist: tree("a") })).toBe("- [ ] a");
    expect(complexBody({ body_md: "Intro", checklist: [] })).toBe("Intro");
  });
});
