import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import type { Note, ReminderOccurrence } from "../../types";
import WeekSection from "./WeekSection";

const plumber = { id: "p", title: "Call the plumber", body_md: "", checklist: [], color: "#9FB5C4" } as unknown as Note;

function at(daysFromToday: number, hour: number): number {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  date.setDate(date.getDate() + daysFromToday);
  return date.getTime();
}

const occurrences: ReminderOccurrence[] = [
  { reminder_id: "r1", note_id: "p", at: at(0, 18) },
  { reminder_id: "r2", note_id: "p", at: at(2, 9) },
  { reminder_id: "r2", note_id: "p", at: at(3, 9) },
];
const host = {
  reminderOccurrences: vi.fn(async () => occurrences),
  getNote: vi.fn(async () => null),
};

beforeEach(() => {
  __setPlatform(host as unknown as PinloPlatform);
  host.reminderOccurrences.mockClear();
});
afterEach(cleanup);

describe("WeekSection", () => {
  it("asks for a week from midnight today and shows today's agenda", async () => {
    render(<WeekSection notes={[plumber]} />);
    await waitFor(() => expect(screen.getByText("Call the plumber")).toBeTruthy());
    const [from, to] = host.reminderOccurrences.mock.calls[0] as unknown as [number, number];
    expect(from).toBe(at(0, 0));
    expect(to).toBe(at(7, 0));
    expect(screen.getByText(/^TODAY, /)).toBeTruthy();
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);
  });

  it("shows a picked day's agenda, and says so when it is empty", async () => {
    render(<WeekSection notes={[plumber]} />);
    const days = within(screen.getByRole("group", { name: "Pick a day" })).getAllByRole("button");
    expect(days).toHaveLength(7);
    await waitFor(() => expect(days[2]!.getAttribute("aria-label")).toMatch(/1 reminder$/));
    expect(days[1]!.getAttribute("aria-label")).toMatch(/0 reminders$/);
    fireEvent.click(days[1]!);
    expect(screen.getByText("Nothing that day.")).toBeTruthy();
    fireEvent.click(days[2]!);
    expect(days[2]!.getAttribute("aria-label")).toMatch(/1 reminder$/);
    expect(screen.getByText("Call the plumber")).toBeTruthy();
  });
});

/** A quiet day fits its box and says what comes next. */
describe("WeekSection on a quiet day", () => {
  it("says what comes next, and opens it", async () => {
    const view = vi.fn();
    const { useOverlay } = await import("../../store/overlay");
    useOverlay.setState({ view });
    render(<WeekSection notes={[plumber]} />);
    const days = within(screen.getByRole("group", { name: "Pick a day" })).getAllByRole("button");
    await waitFor(() => expect(days[2]!.getAttribute("aria-label")).toMatch(/1 reminder$/));
    fireEvent.click(days[1]!);
    expect(screen.getByText("Nothing that day.")).toBeTruthy();
    const next = screen.getByRole("button", { name: /^Next: / });
    const weekday = new Date(at(2, 9)).toLocaleDateString(undefined, { weekday: "long" });
    expect(next.textContent).toContain(`Next: ${weekday}`);
    expect(next.textContent).toContain("Call the plumber");
    fireEvent.click(next);
    expect(view).toHaveBeenCalledWith(plumber);
  });

  it("an empty today reads Nothing today, and Tomorrow when that is next", async () => {
    host.reminderOccurrences.mockResolvedValueOnce([{ reminder_id: "r", note_id: "p", at: at(1, 8) }]);
    render(<WeekSection notes={[plumber]} />);
    expect(await screen.findByText("Nothing today.")).toBeTruthy();
    expect((await screen.findByRole("button", { name: /^Next: / })).textContent).toContain("Next: Tomorrow");
  });

  it("with nothing coming at all, says only that", async () => {
    host.reminderOccurrences.mockResolvedValueOnce([]);
    render(<WeekSection notes={[plumber]} />);
    expect(await screen.findByText("Nothing today.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Next: / })).toBeNull();
  });

  it("its box fits its content instead of a drawn minimum height", async () => {
    render(<WeekSection notes={[plumber]} />);
    const box = document.querySelector<HTMLElement>("[data-home-box='week']")!;
    expect(box.style.minHeight).toBe("");
    expect(box.className).not.toContain("flex-1");
    expect(box.closest("section")!.className).toContain("self-start");
  });
});
