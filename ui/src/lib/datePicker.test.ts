import { describe, expect, it } from "vitest";

import {
  addDays,
  addMonths,
  at,
  compareDays,
  dayOf,
  from12,
  localUses12Hour,
  localWeekStart,
  monthGrid,
  parseClockPart,
  quickLabel,
  to12,
  weekdayHeads,
} from "./datePicker";

describe("the month grid", () => {
  it("October 2026 from Monday: five weeks, 28 Sep to 1 Nov", () => {
    const grid = monthGrid(2026, 9, 1);
    expect(grid).toHaveLength(35);
    expect(grid[0]).toEqual({ day: { year: 2026, month: 8, day: 28 }, inMonth: false });
    expect(grid[3]).toEqual({ day: { year: 2026, month: 9, day: 1 }, inMonth: true });
    expect(grid.at(-1)).toEqual({ day: { year: 2026, month: 10, day: 1 }, inMonth: false });
  });

  it("starts where the week starts", () => {
    // 1 Oct 2026 is a Thursday: four days before it from Sunday.
    expect(monthGrid(2026, 9, 0)[4]!.day).toEqual({ year: 2026, month: 9, day: 1 });
    expect(weekdayHeads(0)).toEqual(["SU", "MO", "TU", "WE", "TH", "FR", "SA"]);
    expect(weekdayHeads(1)[0]).toBe("MO");
  });

  it("a February starting on the week's first day fills exactly four weeks", () => {
    // 1 Feb 2027 is a Monday.
    expect(monthGrid(2027, 1, 1)).toHaveLength(28);
  });
});

describe("stepping days and months", () => {
  it("crosses months and years", () => {
    expect(addDays({ year: 2026, month: 11, day: 31 }, 1)).toEqual({ year: 2027, month: 0, day: 1 });
    expect(addDays({ year: 2026, month: 2, day: 1 }, -1)).toEqual({ year: 2026, month: 1, day: 28 });
  });

  it("holds a month step to the month's last day", () => {
    expect(addMonths({ year: 2027, month: 0, day: 31 }, 1)).toEqual({ year: 2027, month: 1, day: 28 });
    expect(addMonths({ year: 2026, month: 11, day: 15 }, 1)).toEqual({ year: 2027, month: 0, day: 15 });
  });

  it("orders days", () => {
    expect(compareDays({ year: 2026, month: 9, day: 30 }, { year: 2026, month: 9, day: 29 })).toBeGreaterThan(0);
    expect(compareDays(dayOf(at({ year: 2026, month: 9, day: 29 }, 23, 59)), { year: 2026, month: 9, day: 29 })).toBe(0);
  });
});

describe("the clock", () => {
  it("goes round 12 hours and back", () => {
    expect(to12(0)).toEqual({ hour: 12, pm: false });
    expect(to12(12)).toEqual({ hour: 12, pm: true });
    expect(to12(21)).toEqual({ hour: 9, pm: true });
    for (let h = 0; h < 24; h++) expect(from12(to12(h).hour, to12(h).pm)).toBe(h);
  });

  it("takes only what is in range", () => {
    expect(parseClockPart("7", 1, 12)).toBe(7);
    expect(parseClockPart("13", 1, 12)).toBeNull();
    expect(parseClockPart("ab", 0, 59)).toBeNull();
    expect(parseClockPart("05", 0, 59)).toBe(5);
  });

  it("words the quick times for either clock", () => {
    expect([9, 12, 15].map((h) => quickLabel(h, true))).toEqual(["9 am", "Noon", "3 pm"]);
    expect([9, 12, 15].map((h) => quickLabel(h, false))).toEqual(["09:00", "12:00", "15:00"]);
  });

  it("reads the machine's habits by locale", () => {
    expect(localUses12Hour("en-US")).toBe(true);
    expect(localUses12Hour("en-GB")).toBe(false);
    expect(localWeekStart("en-GB")).toBe(1);
  });
});
