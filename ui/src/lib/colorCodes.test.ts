import { describe, expect, it } from "vitest";

import { isColorCode, splitColors } from "./colorCodes";
import { renderMarkdown } from "./markdown";

describe("colour codes (the mood board)", () => {
  it("finds codes standing alone, and leaves words, links and entities", () => {
    expect(splitColors("Fur #E8924A · apron #3E5C76")).toEqual([
      { text: "Fur " },
      { text: "#E8924A", hex: "#E8924A" },
      { text: " · apron " },
      { text: "#3E5C76", hex: "#3E5C76" },
    ]);
    expect(splitColors("#FFF, then #fff.")).toEqual([
      { text: "#FFF", hex: "#FFF" },
      { text: ", then " },
      { text: "#fff", hex: "#fff" },
      { text: "." },
    ]);
    for (const text of ["issue#ABCDEF", "x.com/#ABCDEF", "&#123456", "#ABCDEFG", "#ABCD", "#hashtag"]) {
      expect(splitColors(text).some((part) => part.hex)).toBe(false);
    }
    expect(isColorCode("#2F7F7A")).toBe(true);
    expect(isColorCode("#2F7F7")).toBe(false);
  });

  it("Markdown shows a swatch, and a #tag is still a tag", () => {
    const html = renderMarkdown("Neon #FF6F91 and #work");
    expect(html).toContain('class="pinlo-swatch" style="background:#FF6F91"');
    expect(html).toContain('<span class="pinlo-tag">#work</span>');
    expect(html).not.toContain('<span class="pinlo-tag">#FF6F91</span>');
  });
});
