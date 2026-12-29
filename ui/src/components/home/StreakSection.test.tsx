import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { localDay } from "./reminderView";
import { stageScale } from "../../lib/stage";
import { shiftDay, weeksThatFit } from "./streak";
import StreakSection from "./StreakSection";
import type { Note } from "../../types";

// A Wednesday at noon: on a Monday, Arrow Up from today has no day above it
// in its week, and the arrows test failed one day in seven.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 9, 21, 12));

const today = localDay(Date.now());
const host = {
  listWritingDays: vi.fn(async () => [
    ...[-40, -39, -38, -37].map((offset) => ({ day: shiftDay(today, offset), edits: 2 })),
    ...[-1, 0].map((offset) => ({ day: shiftDay(today, offset), edits: 1 })),
  ]),
};

beforeEach(() => __setPlatform(host as unknown as PinloPlatform));
afterEach(cleanup);

describe("StreakSection", () => {
  it("shows the current and longest streaks and the heatmap", async () => {
    render(<StreakSection notes={[]} />);
    await waitFor(() => expect(screen.getByText("4 days")).toBeTruthy());
    expect(host.listWritingDays).toHaveBeenCalledWith("1970-01-01");
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("Last 18 weeks")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Writing on 6 of the last 126 days" })).toBeTruthy();
  });
});

describe("StreakSection, stacked", () => {
  it("fills the box's width with weeks and names the months", async () => {
    // jsdom has no layout: give the box a width, as a 1000 px window does.
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 925, height: 180, top: 0, left: 0, right: 925, bottom: 180, x: 0, y: 0, toJSON: () => ({}) });
    render(<StreakSection notes={[]} stacked />);
    // The runner's window sets k; the box is 925 wide, 48 in a side, 27 a column, all times k.
    const k = stageScale(window.innerWidth, window.innerHeight);
    const weeks = weeksThatFit(925 - 2 * 48 * k + 5.4 * k, 27 * k);
    expect(weeks).toBeGreaterThan(18);
    expect(await screen.findByText(`Last ${weeks} weeks`)).toBeTruthy();
    expect(screen.getByRole("group", { name: new RegExp(`of the last ${weeks * 7} days`) })).toBeTruthy();
    expect(screen.getAllByTestId("heat-month").length).toBeGreaterThanOrEqual(6);
    rect.mockRestore();
  });

  it("side by side it keeps the drawn 18 weeks and no month row", async () => {
    render(<StreakSection notes={[]} />);
    expect(await screen.findByText("Last 18 weeks")).toBeTruthy();
    expect(screen.queryAllByTestId("heat-month")).toHaveLength(0);
  });
});

/** The day tooltip. */
describe("StreakSection's day tooltip", () => {
  const notes = [
    { id: "g", title: "Groceries", created_at: Date.now(), updated_at: Date.now(), color: "#E8C86A", emoji: null },
  ] as unknown as Note[];

  async function map() {
    render(<StreakSection notes={notes} />);
    await waitFor(() => expect(screen.getByText("4 days")).toBeTruthy());
    return screen.getByRole("group", { name: /Writing on 6 of the last 126 days/ });
  }
  const todayCell = () => screen.getByRole("img", { name: new RegExp(`^${dateWords(0)}`) });

  it("the squares no longer carry the browser's title", async () => {
    const grid = await map();
    expect(grid.querySelector("[title]")).toBeNull();
  });

  it("hovering a square shows its day in words, what was written, and the streak", async () => {
    await map();
    fireEvent.mouseEnter(todayCell());
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain(dateWords(0));
    expect(tip.textContent).toContain("Today");
    expect(tip.textContent).toContain("Wrote once");
    expect(tip.textContent).toContain("Groceries");
    expect(tip.textContent).toContain("Day 2 of a 2-day streak");
    fireEvent.mouseLeave(todayCell());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("is one Tab stop; arrows move a day (up, down) or a week (left, right), and Esc closes", async () => {
    const grid = await map();
    const stops = [...grid.querySelectorAll<HTMLElement>("[tabindex='0']")];
    expect(stops).toEqual([todayCell()]);
    todayCell().focus();
    expect((await screen.findByRole("tooltip")).textContent).toContain(dateWords(0));
    fireEvent.keyDown(todayCell(), { key: "ArrowUp" });
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(new RegExp(`^${dateWords(-1)}`));
    expect(screen.getByRole("tooltip").textContent).toContain("Yesterday");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(new RegExp(`^${dateWords(-8)}`));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

function dateWords(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

/** "1 day … 1 day Longest" said the same thing twice. */
describe("StreakSection's Longest", () => {
  it("shows only once it is more than the current streak", async () => {
    __setPlatform({ listWritingDays: vi.fn(async () => [{ day: today, edits: 1 }]) } as unknown as PinloPlatform);
    render(<StreakSection notes={[]} />);
    await waitFor(() => expect(screen.getByText("Current streak")).toBeTruthy());
    expect(screen.queryByText("Longest")).toBeNull();
  });

  it("does show when the best run was longer", async () => {
    render(<StreakSection notes={[]} />);
    await waitFor(() => expect(screen.getByText("Longest")).toBeTruthy());
    expect(screen.getByText("4 days")).toBeTruthy();
  });
});
