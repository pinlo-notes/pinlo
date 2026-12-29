import { describe, expect, it } from "vitest";

import { copyTitle, noteAsText } from "./noteText";

describe("a note as text, and a duplicate's title", () => {
  it("writes the title, the body and the checklist", () => {
    expect(
      noteAsText({
        kind: "simple",
        title: "Groceries",
        body_md: "Get these after work:",
        checklist: [
          { id: "a", text: "Beef", done: true },
          { id: "b", text: "Mithai", done: false, depth: 1 },
        ],
      }),
    ).toBe("# Groceries\n\nGet these after work:\n\n- [x] Beef\n  - [ ] Mithai");
    expect(noteAsText({ kind: "complex", title: "", body_md: "Just text", checklist: [] })).toBe("Just text");
  });

  it("numbers a copy whose name is taken", () => {
    expect(copyTitle("Groceries", ["Groceries"])).toBe("Groceries (copy)");
    expect(copyTitle("Groceries", ["Groceries", "groceries (copy)"])).toBe("Groceries (copy 2)");
    expect(copyTitle("  ", [])).toBe("Untitled (copy)");
  });
});
