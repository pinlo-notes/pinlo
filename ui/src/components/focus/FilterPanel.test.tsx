import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FocusPlace, Tag } from "../../types";
import FilterPanel from "./FilterPanel";

/** Filter's tags through the tag selector's list. */

const tag = (id: string, name: string, extra: Partial<Tag> = {}): Tag => ({ id, name, color: "#9AA88A", kind: "manual", ...extra });
const tags = [
  tag("w", "work"),
  tag("h", "Home"),
  tag("c", "coding", { kind: "app", attached_platform: "windows", attached_target: "code.exe", attached_label: "Code" }),
  ...Array.from({ length: 50 }, (_, i) => tag(`z${i}`, `zz-test-${String(i).padStart(2, "0")}`)),
];

afterEach(cleanup);

function renderPanel(tagIds: Set<string>, onTag = vi.fn()) {
  render(
    <FilterPanel
      alsoInApp={false}
      hasReminder={false}
      alsoInAppCount={0}
      hasReminderCount={0}
      onAlsoInApp={() => {}}
      onHasReminder={() => {}}
      places={[]}
      picks={[]}
      onPick={() => {}}
      tags={tags}
      tagIds={tagIds}
      onTag={onTag}
      onClear={() => {}}
      onAttach={() => {}}
    />,
  );
  return onTag;
}

const tagRows = () =>
  screen
    .getAllByRole("checkbox")
    .slice(2)
    .map((box) => box.closest("label")!.textContent);

describe("Filter's tag list", () => {
  it("lists the ticked tags first, then A–Z, in a list that scrolls", () => {
    renderPanel(new Set(["w"]));
    const rows = tagRows();
    expect(rows).toHaveLength(53);
    expect(rows.slice(0, 4)).toEqual(["#work", "#coding", "#Home", "#zz-test-00"]);
    const scroller = screen.getAllByRole("checkbox")[2]!.closest("[data-index]")!.parentElement!;
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.style.maxHeight).toBe("304px");
  });

  it("searches by name or app; ↑ ↓ and Enter tick from the search; Esc there clears the search first", () => {
    const onTag = renderPanel(new Set());
    const page = vi.fn();
    window.addEventListener("keydown", page);
    const search = screen.getByRole("textbox", { name: "Find a tag" });
    fireEvent.change(search, { target: { value: "code" } });
    expect(tagRows()).toEqual(["#coding"]);
    fireEvent.change(search, { target: { value: "o" } });
    expect(tagRows()).toEqual(["#coding", "#Home", "#work"]);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onTag).toHaveBeenCalledWith("h", true);
    fireEvent.keyDown(search, { key: "Escape" });
    expect((search as HTMLInputElement).value).toBe("");
    expect(page).not.toHaveBeenCalled();
    // With nothing typed, Esc is the board's (it closes the sheet).
    fireEvent.keyDown(search, { key: "Escape" });
    window.removeEventListener("keydown", page);
    expect(page).toHaveBeenCalledTimes(1);
  });
});

describe("Filter's apps", () => {
  const icon = "data:image/png;base64,AA==";
  const places: FocusPlace[] = [
    { place: "desktop", label: "Desktop", icon: null, count: 5 },
    { place: "app:code.exe", label: "Code", icon, count: 3 },
    { place: "app:winword.exe", label: "Word", icon: null, count: 1 },
  ];

  function renderApps(overrides: Partial<Parameters<typeof FilterPanel>[0]> = {}) {
    const onPick = vi.fn();
    const onClear = vi.fn();
    render(
      <FilterPanel
        alsoInApp={false}
        hasReminder={false}
        alsoInAppCount={0}
        hasReminderCount={0}
        onAlsoInApp={() => {}}
        onHasReminder={() => {}}
        places={places}
        picks={[]}
        onPick={onPick}
        tags={[]}
        tagIds={new Set()}
        onTag={() => {}}
        onClear={onClear}
        onAttach={() => {}}
        {...overrides}
      />,
    );
    return { onPick, onClear };
  }

  it("lists Desktop above the apps, each with its icon and how many notes it holds, ticked as picked", () => {
    renderApps({ picks: ["app:code.exe", "app:winword.exe"] });
    const apps = within(screen.getByRole("group", { name: "Apps" }));
    const boxes = apps.getAllByRole<HTMLInputElement>("checkbox");
    expect(boxes.map((box) => box.closest(".focus-sheet-row")!.textContent)).toEqual(["Desktop5", "Code3", "Word1"]);
    expect(boxes.map((box) => box.checked)).toEqual([false, true, true]);
    expect(apps.getByRole("checkbox", { name: "Code" }).closest("label")!.querySelector("img")!.getAttribute("src")).toBe(icon);
  });

  it("ticking and unticking say which place, and Clear works with only an app ticked", () => {
    const { onPick, onClear } = renderApps({ picks: ["app:code.exe"] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Word" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Code" }));
    expect(onPick.mock.calls).toEqual([
      ["app:winword.exe", true],
      ["app:code.exe", false],
    ]);
    const clear = screen.getByRole<HTMLButtonElement>("button", { name: "Clear the filter" });
    expect(clear.disabled).toBe(false);
    fireEvent.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("has no Apps list with no place to offer, and Clear has nothing to clear", () => {
    renderApps({ places: [] });
    expect(screen.queryByRole("group", { name: "Apps" })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Clear the filter" }).disabled).toBe(true);
  });
});
