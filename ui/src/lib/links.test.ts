import { describe, expect, it } from "vitest";

import { shownTitle, splitLinks } from "./links";

describe("links in notes", () => {
  it("finds web addresses in text, leaving trailing punctuation out", () => {
    expect(splitLinks("See https://example.com/a?b=1, or www.pinlo.app.")).toEqual([
      { text: "See " },
      { text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
      { text: ", or " },
      { text: "www.pinlo.app", href: "https://www.pinlo.app" },
      { text: "." },
    ]);
    expect(splitLinks("no links here")).toEqual([{ text: "no links here" }]);
  });

  it("shortens a title that is only an address", () => {
    expect(shownTitle("https://github.com/pinlo-notes/pinlo/issues/42")).toBe("github.com › …/issues/42");
    expect(shownTitle("https://www.example.com/")).toBe("example.com");
    expect(shownTitle("https://example.com/docs")).toBe("example.com › docs");
    expect(shownTitle("Read https://example.com later")).toBe("Read https://example.com later");
    expect(shownTitle("  ")).toBe("Untitled");
  });
});
