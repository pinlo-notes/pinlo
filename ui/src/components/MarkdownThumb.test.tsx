import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Note } from "../types";
import MarkdownThumb from "./MarkdownThumb";

const note = {
  id: "n1",
  kind: "complex",
  title: "Lore",
  body_md: "# The river\n\n- [ ] map the docks\n\nsee https://example.com/river and [[wiki link]]",
  checklist: [],
  color: "#9FB5C4",
} as unknown as Note;

describe("MarkdownThumb", () => {
  it("is a picture: nothing in it takes keyboard focus", () => {
    const { container } = render(<MarkdownThumb note={note} fontSize="19px" />);
    // The body renders its links and task boxes, as View does...
    expect(container.querySelectorAll("a").length).toBeGreaterThan(0);
    // ...but inside an inert picture, so Tab never stops on what a screen
    // reader is told is not there.
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute("aria-hidden")).toBe("true");
    expect(root.hasAttribute("inert")).toBe(true);
  });
});
