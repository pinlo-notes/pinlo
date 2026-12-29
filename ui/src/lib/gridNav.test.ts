import { describe, expect, it } from "vitest";

import { nextInDirection, type SpatialItem } from "./gridNav";

/** A 3x2 grid: three columns, two rows, laid out left-to-right, top-to-bottom. */
function grid(): SpatialItem[] {
  const cols = 3;
  const size = 100;
  const gap = 10;
  return Array.from({ length: 6 }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      id: `note-${i}`,
      rect: { left: col * (size + gap), top: row * (size + gap), width: size, height: size },
    };
  });
}

describe("nextInDirection", () => {
  it("moves right/left along a row", () => {
    const items = grid();
    expect(nextInDirection(items, "note-0", "right")).toBe("note-1");
    expect(nextInDirection(items, "note-1", "right")).toBe("note-2");
    expect(nextInDirection(items, "note-1", "left")).toBe("note-0");
  });

  it("moves down/up between rows, staying in the same column", () => {
    const items = grid();
    expect(nextInDirection(items, "note-1", "down")).toBe("note-4");
    expect(nextInDirection(items, "note-4", "up")).toBe("note-1");
  });

  it("returns null at an edge with nothing further in that direction", () => {
    const items = grid();
    expect(nextInDirection(items, "note-2", "right")).toBeNull();
    expect(nextInDirection(items, "note-0", "up")).toBeNull();
  });

  it("returns null for an id not in the list", () => {
    expect(nextInDirection(grid(), "missing", "down")).toBeNull();
  });

  it("prefers the axis-aligned card over a closer but off-axis one", () => {
    // note-3 sits directly below note-0; a card that is merely nearby but
    // off to the side must not win even if its straight-line distance is
    // shorter, or Down would feel random on a ragged last row.
    const items: SpatialItem[] = [
      { id: "note-0", rect: { left: 0, top: 0, width: 100, height: 100 } },
      { id: "note-3", rect: { left: 0, top: 120, width: 100, height: 100 } },
      { id: "note-nearby", rect: { left: 40, top: 90, width: 100, height: 100 } },
    ];
    expect(nextInDirection(items, "note-0", "down")).toBe("note-3");
  });
});
