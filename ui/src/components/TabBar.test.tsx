import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SWITCHER_INSET, SWITCHER_RADIUS } from "../lib/stage";
import { useNotes } from "../store/notes";
import type { View } from "../store/notes";
import TabBar from "./TabBar";

/**
 * On a 150% screen the pill sat 5 device px
 * under the bar's line and 4 over it. The rules that keep the four gaps equal
 * at every display scale live in the bar's own markup, so they are pinned here;
 * what each scale actually draws is measured live.
 */
function draw(view: View) {
  useNotes.setState({ view });
  render(<TabBar />);
  const nav = screen.getByRole("navigation", { name: "Views" });
  const bar = nav.firstElementChild as HTMLElement;
  const line = bar.querySelector<HTMLElement>("[data-switcher-line]");
  const pill = within(nav).getAllByRole("button").find((b) => b.getAttribute("aria-current") === "page");
  return { nav, bar, line, pill };
}

describe("TabBar", () => {
  it("lays the cells out from the bar's own edge: no border in layout, the line a layer of its own", () => {
    const { bar, line } = draw("settings");
    expect(bar.style.borderWidth).toBe("");
    expect(bar.className).not.toMatch(/(^|\s)border(\s|$)/);
    expect(bar.style.padding).toBe(`${SWITCHER_INSET}px`);
    expect(bar.className).toContain("relative");
    // Its own stacking context, so the line can sit under the tabs as a border would.
    expect(bar.className).toContain("isolate");

    expect(line).not.toBeNull();
    expect(line!.getAttribute("aria-hidden")).toBe("true");
    // It covers the whole bar, so it must never take a click meant for a tab.
    expect(line!.className).toContain("pointer-events-none");
    expect(line!.className).toContain("absolute");
    expect(line!.className).toContain("inset-0");
    expect(line!.className).toContain("-z-10");
    expect(line!.className).toMatch(/(^|\s)border(\s|$)/);
    expect(line!.style.borderRadius).toBe(`${SWITCHER_RADIUS}px`);
    expect(bar.style.borderRadius).toBe(`${SWITCHER_RADIUS}px`);
  });

  it.each<View>(["notes", "home", "settings"])("draws the %s pill the same way in its cell", (view) => {
    const { pill } = draw(view);
    expect(pill).toBeDefined();
    // Concentric with the bar: the gap keeps its width round the corner.
    expect(pill!.style.borderRadius).toBe(`${SWITCHER_RADIUS - SWITCHER_INSET}px`);
    // Top to bottom, not left to right: no end of the bar gets the heavy side.
    expect(pill!.style.background).toContain("180deg");
    expect(pill!.style.background).not.toContain("90deg");
  });

  it("sits in the middle of its band", () => {
    const { nav } = draw("home");
    expect(nav.style.paddingTop).toBe("10px");
    expect(nav.style.paddingBottom).toBe("10px");
  });

  it("still marks exactly one tab as the page", () => {
    const { nav } = draw("notes");
    const current = within(nav)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-current") === "page");
    expect(current.map((b) => b.textContent)).toEqual(["Your Notes"]);
  });
});

describe("the tabs' keys", () => {
  it("names each tab's Ctrl+digit in its tooltip", () => {
    const tabs = within(draw("home").nav);
    expect(tabs.getByRole("button", { name: "Your Notes" }).getAttribute("title")).toBe("Your Notes (Ctrl+1)");
    expect(tabs.getByRole("button", { name: "Home" }).getAttribute("aria-keyshortcuts")).toBe("Control+2");
    expect(tabs.getByRole("button", { name: "Settings" }).getAttribute("title")).toBe("Settings (Ctrl+3)");
  });
});
