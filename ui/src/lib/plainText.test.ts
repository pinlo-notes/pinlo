import { describe, expect, it } from "vitest";

import { plainLine, plainSnippet, plainText } from "./plainText";

describe("Markdown as plain words", () => {
  it("drops emphasis, highlights, code ticks and link syntax inside a line", () => {
    expect(plainText("A **trading** port, *older* than ==the empire==, `here`")).toBe(
      "A trading port, older than the empire, here",
    );
    expect(plainText("see [the map](https://x.test) and [[river|the river]] or [[docks]]")).toBe(
      "see the map and the river or docks",
    );
  });

  it("drops a line's own marks: headings, quotes, callouts, tasks, bullets, numbers", () => {
    expect(plainLine("## Factions")).toBe("Factions");
    expect(plainLine("> The river remembers")).toBe("The river remembers");
    expect(plainLine("> [!note] Callout")).toBe("Callout");
    expect(plainLine("- [x] name the bridges")).toBe("name the bridges");
    expect(plainLine("  - its harbourmasters")).toBe("its harbourmasters");
    expect(plainLine("2. second")).toBe("second");
  });

  it("keeps a search snippet's highlights while dropping the Markdown around them", () => {
    // As the store returns them (escaped, <mark> the only markup, lines kept).
    expect(
      plainSnippet("# The river city\n\nA **<mark>trading</mark>** port on the delta, *older* than the empire.\n\n&gt; The river remembers…"),
    ).toBe("The river city A <mark>trading</mark> port on the delta, older than the empire. The river remembers…");
    expect(
      plainSnippet("…the docks\n- [x] name the bridges\n\n==highlighted <mark>lore</mark>== and a [[wiki link]] #worldbuilding\n\n&gt; [!note] Callout\n&gt; Keep…"),
    ).toBe("…the docks name the bridges highlighted <mark>lore</mark> and a wiki link #worldbuilding Callout Keep…");
  });

  it("leaves what it escapes escaped", () => {
    expect(plainSnippet("a &lt;b&gt; &amp; <mark>c</mark>")).toBe("a &lt;b&gt; &amp; <mark>c</mark>");
  });
});

/** A Complex note's table read as raw pipes in Compact. */
describe("a Markdown table as plain words", () => {
  it("a row's cells, set apart with a dot; the rule under the heading drops out", () => {
    expect(plainLine("| Month | In | Out |")).toBe("Month · In · Out");
    expect(plainLine("|---|---:|:---:|")).toBe("");
    expect(plainLine("| Aug | **1,200** | 950 |")).toBe("Aug · 1,200 · 950");
    expect(plainLine("--- | ---")).toBe("");
  });

  it("a line that only mentions a pipe is left alone", () => {
    expect(plainLine("Use a | to split")).toBe("Use a | to split");
  });
});

describe("a divider line as plain words", () => {
  it("has none (found with the examples: Compact showed “--- Next review”)", () => {
    expect(plainLine("---")).toBe("");
    expect(plainLine(" * * * ")).toBe("");
    expect(plainLine("___")).toBe("");
    expect(plainLine("- item")).toBe("item");
    expect(plainLine("-- two dashes stay")).toBe("-- two dashes stay");
  });
});
