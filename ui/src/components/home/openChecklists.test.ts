import { describe, expect, it } from "vitest";

import { taskLines } from "../../lib/markdown";
import type { Note } from "../../types";
import { buildOpenChecklists, checklistMeta, MAX_CARDS, noteItems, tickPatch } from "./openChecklists";

function note(over: Partial<Note>): Note {
  return {
    id: "n",
    kind: "simple",
    title: "Groceries",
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
    ...over,
  };
}

const groceries = note({
  id: "g",
  updated_at: 3,
  checklist: [
    { id: "a", text: "Chicken", done: false },
    { id: "b", text: "Mithai for Sunday", done: true },
    { id: "c", text: "Cooking oil", done: false },
  ],
});

const outline = note({
  id: "w",
  kind: "complex",
  title: "Workshop outline",
  updated_at: 2,
  body_md: [
    "Plan:",
    "",
    "- [ ] Print the **handouts**",
    "- [x] Book the seminar room",
    "  - [ ] Ask about the projector",
    "",
    "```",
    "- [ ] not a task, it is code",
    "```",
  ].join("\n"),
});

describe("taskLines", () => {
  it("finds task lines with their source line and nesting, skipping code", () => {
    expect(taskLines(outline.body_md)).toEqual([
      { line: 2, depth: 0, done: false, text: "Print the **handouts**" },
      { line: 3, depth: 0, done: true, text: "Book the seminar room" },
      { line: 4, depth: 1, done: false, text: "Ask about the projector" },
    ]);
  });
});

describe("buildOpenChecklists", () => {
  it("groups open items by note, newest edit first, with the count left", () => {
    const { cards, left, notes } = buildOpenChecklists([outline, groceries]);
    expect(cards.map((card) => card.note.id)).toEqual(["g", "w"]);
    expect(cards[0]!.items.map((item) => item.text)).toEqual(["Chicken", "Cooking oil"]);
    expect(cards[0]!.left).toBe(2);
    expect(left).toBe(4);
    expect(notes).toBe(2);
  });

  it("keeps a done parent above an open child so the nesting reads", () => {
    const card = buildOpenChecklists([outline]).cards[0]!;
    expect(card.items.map((item) => [item.text, item.depth, item.done])).toEqual([
      ["Print the handouts", 0, false],
      ["Book the seminar room", 0, true],
      ["Ask about the projector", 1, false],
    ]);
  });

  it("leaves out notes with nothing left, and keeps what was just ticked", () => {
    const done = note({ id: "d", checklist: [{ id: "x", text: "All done", done: true }] });
    expect(buildOpenChecklists([done]).cards).toEqual([]);
    const kept = buildOpenChecklists([done], new Set(["d:x"]));
    expect(kept.cards[0]!.items[0]!.done).toBe(true);
    expect(kept.left).toBe(0);
  });

  it("shows at most four cards and three items, counting the rest as more", () => {
    const many = Array.from({ length: MAX_CARDS + 2 }, (_, i) =>
      note({
        id: `n${i}`,
        updated_at: i,
        checklist: Array.from({ length: 5 }, (_, j) => ({ id: `i${j}`, text: `Item ${j}`, done: false })),
      }),
    );
    const { cards, notes, left } = buildOpenChecklists(many);
    expect(cards).toHaveLength(MAX_CARDS);
    expect(notes).toBe(MAX_CARDS + 2);
    expect(left).toBe(30);
    expect(cards[0]!.items).toHaveLength(3);
    expect(cards[0]!.more).toBe(2);
  });
});

describe("tickPatch", () => {
  it("flips a Simple item in the checklist", () => {
    const [first] = noteItems(groceries);
    expect(tickPatch(groceries, first!.ref)).toEqual({
      id: "g",
      checklist: [
        { id: "a", text: "Chicken", done: true },
        { id: "b", text: "Mithai for Sunday", done: true },
        { id: "c", text: "Cooking oil", done: false },
      ],
    });
  });

  it("flips a Complex note's task line in its body", () => {
    const patch = tickPatch(outline, { kind: "line", line: 4 });
    expect(patch.body_md!.split("\n")[4]).toBe("  - [x] Ask about the projector");
    expect(patch.checklist).toEqual([]);
  });

  it("folds a Complex note's legacy checklist into the body it ticks", () => {
    const legacy = note({ kind: "complex", body_md: "Intro", checklist: [{ id: "l", text: "Old", done: false }] });
    const [item] = noteItems(legacy);
    const patch = tickPatch(legacy, item!.ref);
    expect(patch.body_md).toBe("Intro\n\n- [x] Old");
    expect(patch.checklist).toEqual([]);
  });
});

describe("checklistMeta", () => {
  it("reads like the reference", () => {
    expect(checklistMeta(8, 4)).toBe("8 left across 4 notes");
    expect(checklistMeta(1, 1)).toBe("1 left across 1 note");
    expect(checklistMeta(0, 0)).toBe("Nothing left");
  });
});
