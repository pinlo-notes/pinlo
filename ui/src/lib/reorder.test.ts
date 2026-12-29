import { describe, expect, it } from "vitest";

import { sortIndexForDrop } from "./reorder";
import type { Note } from "../types";

function note(sort_index: number): Note {
  return {
    id: `n${sort_index}`,
    kind: "simple",
    title: "",
    body_md: "",
    checklist: [],
    color: "#fff",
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
    sort_index,
    opened_at: null,
    attached_platform: null,
    attached_target: null,
    attached_label: null,
  };
}

describe("sortIndexForDrop", () => {
  it("sits strictly between its new neighbours", () => {
    const siblings = [note(0), note(10)];
    expect(sortIndexForDrop(siblings, 1)).toBe(5);
  });

  it("goes below everything when dropped at the front", () => {
    const siblings = [note(3), note(7)];
    expect(sortIndexForDrop(siblings, 0)).toBe(2);
  });

  it("goes above everything when dropped at the end", () => {
    const siblings = [note(3), note(7)];
    expect(sortIndexForDrop(siblings, 2)).toBe(8);
  });

  it("is zero for the first note dropped into an empty board", () => {
    expect(sortIndexForDrop([], 0)).toBe(0);
  });

  it("never collides even after repeated drops into the same gap", () => {
    const siblings = [note(0), note(1)];
    const first = sortIndexForDrop(siblings, 1);
    const withFirst = [note(0), note(first), note(1)];
    const second = sortIndexForDrop(withFirst, 1);
    expect(second).not.toBe(first);
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThan(first);
  });
});
