import { describe, expect, it } from "vitest";

import { SHOWN_CHARS, textHead } from "./textHead";

describe("textHead", () => {
  it("leaves a short text as it is", () => {
    expect(textHead("Groceries\nmilk")).toBe("Groceries\nmilk");
  });

  it("keeps only the start of a huge one", () => {
    expect(textHead("x".repeat(5_000_000))).toHaveLength(SHOWN_CHARS);
  });

  it("never splits an emoji", () => {
    const text = "a".repeat(SHOWN_CHARS - 1) + "🍋" + "b";
    const head = textHead(text);
    expect(head).toBe("a".repeat(SHOWN_CHARS - 1));
    expect(/[\uD800-\uDBFF]$/.test(head)).toBe(false);
  });
});
