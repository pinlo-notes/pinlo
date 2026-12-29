import { describe, expect, it } from "vitest";

import { currentStreak, dayStory, HEAT_WEEKS, heatmap, longestStreak, monthLabels, shiftDay, weeksThatFit } from "./streak";

const log = (...days: string[]) => days.map((day) => ({ day, edits: 1 }));

describe("shiftDay", () => {
  it("crosses month and year ends", () => {
    expect(shiftDay("2026-10-01", -1)).toBe("2026-09-30");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("currentStreak", () => {
  it("counts back from today", () => {
    expect(currentStreak(log("2026-09-29", "2026-09-30", "2026-10-01"), "2026-10-01")).toBe(3);
  });

  it("is still alive from yesterday while today is blank, and broken by a gap", () => {
    expect(currentStreak(log("2026-09-29", "2026-09-30"), "2026-10-01")).toBe(2);
    expect(currentStreak(log("2026-09-28", "2026-09-29"), "2026-10-01")).toBe(0);
  });

  it("ignores days logged with no edits", () => {
    expect(currentStreak([{ day: "2026-10-01", edits: 0 }], "2026-10-01")).toBe(0);
  });
});

describe("longestStreak", () => {
  it("finds the longest run across month ends", () => {
    expect(longestStreak(log("2026-08-30", "2026-08-31", "2026-09-01", "2026-09-05", "2026-09-06"))).toBe(3);
    expect(longestStreak([])).toBe(0);
  });
});

describe("heatmap", () => {
  const thursday = new Date(2026, 9, 1, 15).getTime();

  it("is 18 weeks of Monday-to-Sunday, ending this week", () => {
    const columns = heatmap([], thursday);
    expect(columns).toHaveLength(HEAT_WEEKS);
    expect(columns.every((column) => column.length === 7)).toBe(true);
    const last = columns[HEAT_WEEKS - 1]!;
    expect(last[0]!.day).toBe("2026-09-28"); // Monday
    expect(last[3]!.day).toBe("2026-10-01"); // today
    expect(last[3]!.future).toBe(false);
    expect(last[4]!.future).toBe(true);
    expect(columns[0]![0]!.day).toBe("2026-06-01");
  });

  it("grades days on a log scale against the busiest one", () => {
    const columns = heatmap(
      [
        { day: "2026-09-28", edits: 1 },
        { day: "2026-09-29", edits: 10 },
        { day: "2026-09-30", edits: 100 },
      ],
      thursday,
    );
    const week = columns[HEAT_WEEKS - 1]!;
    expect(week.map((cell) => cell.level)).toEqual([1, 3, 4, 0, 0, 0, 0]);
  });
});

/** Stacked, the heatmap shows as many weeks as fit, months named. */
describe("a wider heatmap", () => {
  const now = new Date(2026, 9, 21, 12).getTime(); // Wednesday 21 October 2026

  it("takes a week count and still ends on this week", () => {
    const columns = heatmap(log("2026-10-20"), now, 51);
    expect(columns).toHaveLength(51);
    expect(columns.at(-1)![0]!.day).toBe("2026-10-19");
    expect(heatmap([], now)).toHaveLength(HEAT_WEEKS);
  });

  it("weeksThatFit: never fewer than drawn, never more than a year", () => {
    expect(weeksThatFit(300, 27)).toBe(HEAT_WEEKS);
    expect(weeksThatFit(27 * 30, 27)).toBe(30);
    expect(weeksThatFit(27 * 90, 27)).toBe(53);
  });

  it("names a month over the first week that starts in it", () => {
    const labels = monthLabels(heatmap([], now, 8));
    // Weeks from Mon 31 Aug: Aug, then 7 Sep, ... 28 Sep, then 5 Oct.
    expect(labels.map((label) => label.name)).toEqual(["Sep", "Oct"]);
    expect(labels[0]!.column).toBe(1);
  });
});

/** The day tooltip. */
describe("dayStory: what a day's tooltip says", () => {
  const today = "2026-10-22";
  const at = (day: string, hour = 10) => {
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    return new Date(y, m - 1, d, hour).getTime();
  };
  const note = (title: string, created: string, updated = created) =>
    ({ id: title, title, created_at: at(created), updated_at: at(updated, 16), color: "#E8C86A", emoji: null }) as unknown as import("../../types").Note;
  const log = [
    ...["2026-10-09", "2026-10-10", "2026-10-11", "2026-10-12", "2026-10-13"].map((day) => ({ day, edits: 1 })),
    { day: "2026-10-13", edits: 0 },
    { day: "2026-10-17", edits: 4 },
    ...["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22"].map((day) => ({ day, edits: 2 })),
  ];
  const notes = [note("Groceries", today), note("Garden plan", "2026-10-21", today), note("Old", "2026-09-01")];

  it("names the day in words, with Today or Yesterday", () => {
    expect(dayStory("2026-10-22", log, notes, today, 0, "en-GB")).toMatchObject({ date: "Thursday 22 October", relative: "Today" });
    expect(dayStory("2026-10-22", log, notes, today, 0, "en-US").date).toBe("Thursday, October 22");
    expect(dayStory("2026-10-21", log, notes, today).relative).toBe("Yesterday");
    expect(dayStory("2026-10-17", log, notes, today).relative).toBe("");
  });

  it("says how much, in words that follow the scale", () => {
    // The level is the square's own shade, so the words always match its colour.
    expect(dayStory("2026-10-17", log, notes, today, 4).amount).toBe("Wrote 4 times · a big day");
    expect(dayStory("2026-10-09", log, notes, today, 1).amount).toBe("Wrote once · a light day");
    expect(dayStory("2026-10-19", log, notes, today, 3).amount).toBe("Wrote 2 times · a busy day");
    expect(dayStory("2026-10-15", log, notes, today, 0).amount).toBe("No writing");
  });

  it("lists the notes created that day, and those last edited that day", () => {
    const story = dayStory(today, log, notes, today);
    expect(story.created.map((n) => n.title)).toEqual(["Groceries"]);
    expect(story.edited.map((n) => n.title)).toEqual(["Garden plan"]);
  });

  it("places the day in its streak, the longest named", () => {
    expect(dayStory("2026-10-11", log, notes, today).streak).toEqual({ kind: "in", text: "Day 3 of a 5-day streak · your longest" });
    expect(dayStory("2026-10-20", log, notes, today).streak).toEqual({ kind: "in", text: "Day 2 of a 4-day streak" });
    expect(dayStory("2026-10-14", log, notes, today).streak).toEqual({ kind: "after", text: "The day after your 5-day streak, your longest" });
    expect(dayStory("2026-10-16", log, notes, today).streak).toBeNull();
  });

  it("an empty today asks to keep the streak going", () => {
    const quiet = log.filter((day) => day.day !== today);
    expect(dayStory(today, quiet, notes, today).streak).toEqual({ kind: "today", text: "Write something today to keep your 3-day streak" });
  });
});
