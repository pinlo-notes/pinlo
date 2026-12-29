import { describe, expect, it } from "vitest";

import { INK_STEPS, markdownInkVars, paperInkAt, paperShade, paperStrip, readableInk } from "./colors";

/**
 * The maintainer's ink-step table, transcribed exactly as given:
 * paper -> [body 78%, label 58%, placeholder 45%, rule 20%]. If the mixing
 * arithmetic or a paper's ink ever drifts, this is where it shows — against
 * those numbers, not against a second copy of our own.
 */
const CHOSEN: Record<string, [string, string, string, string, string]> = {
  //          paper       body       label      placeholder rule
  Saffron: ["#E8C86A", "#55461E", "#7A6732", "#937D3E", "#C2A757"],
  Amber: ["#E0A878", "#553C25", "#79573B", "#906948", "#BC8C63"],
  Terracotta: ["#DFA08C", "#56372D", "#7A5245", "#906455", "#BC8574"],
  Mauve: ["#C9A0B8", "#4E3745", "#6D5262", "#826475", "#A9859A"],
  "Dusty Blue": ["#9FB5C4", "#34424C", "#505F6B", "#61727F", "#8497A5"],
  Sage: ["#B5BE8C", "#42472A", "#5F6644", "#727A54", "#97A073"],
  Olive: ["#BDB884", "#464327", "#64613F", "#78744E", "#9E9A6C"],
  Stone: ["#C3B7AC", "#49413B", "#685F58", "#7C736B", "#A4998F"],
};

describe("ink steps", () => {
  it("keeps the step table the maintainer specified", () => {
    expect(INK_STEPS).toEqual({
      title: 1,
      body: 0.78,
      preview: 0.71,
      label: 0.58,
      underline: 0.5,
      placeholder: 0.45,
      rule: 0.2,
    });
  });

  for (const [name, [paper, body, label, placeholder, rule]] of Object.entries(CHOSEN)) {
    it(`matches the maintainer's table on ${name} to within one channel step`, () => {
      // The table was computed with its own rounding; ours rounds each channel
      // to the nearest integer. Allow one unit per channel, and no more.
      const near = (actual: string, expected: string) => {
        const a = [1, 3, 5].map((i) => parseInt(actual.slice(i, i + 2), 16));
        const b = [1, 3, 5].map((i) => parseInt(expected.slice(i, i + 2), 16));
        a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(1));
      };
      near(paperInkAt(paper, "body"), body);
      near(paperInkAt(paper, "label"), label);
      near(paperInkAt(paper, "placeholder"), placeholder);
      near(paperInkAt(paper, "rule"), rule);
    });
  }

  it("keeps body copy at full ink on Ink paper, where 78% measures 3.76:1", () => {
    expect(paperInkAt("#6D5B57", "body")).toBe("#F1E1CC");
    // The other steps still apply there: only body copy has the exception.
    expect(paperInkAt("#6D5B57", "placeholder")).not.toBe("#F1E1CC");
  });

  it("darkens a card's glue strip by the source's 26 per channel", () => {
    expect(paperStrip("#E8C86A")).toBe("#CEAE50");
    expect(paperStrip("#B5BE8C")).toBe("#9BA472");
  });
});

describe("readableInk", () => {
  it("picks whichever of dark and white contrasts more", () => {
    expect(readableInk("#9AA88A")).toBe("#1c1b1a");
    expect(readableInk("#8FA9C2")).toBe("#1c1b1a");
    expect(readableInk("#ffffff")).toBe("#1c1b1a");
    expect(readableInk("#3b3530")).toBe("#ffffff");
    expect(readableInk("#000000")).toBe("#ffffff");
  });
});

describe("markdownInkVars", () => {
  it("shades tints with the paper's ink on a light paper", () => {
    expect(markdownInkVars("#E0A878")["--lp-shade"]).toBe("#2E1D0E");
  });

  it("shades tints dark on Ink paper, where a film of its light ink washed text out", () => {
    // Highlight 3.64:1 and tag 4.17:1 under a light film; 5.5-6.0:1 under clay 1000.
    expect(markdownInkVars("#6D5B57")["--lp-shade"]).toBe("#191416");
  });

  it("is the same shade the Complex form's toolbar and view switch are tinted with", () => {
    for (const paper of ["#E8C86A", "#C9A0B8", "#6D5B57"]) expect(paperShade(paper)).toBe(markdownInkVars(paper)["--lp-shade"]);
  });
});
