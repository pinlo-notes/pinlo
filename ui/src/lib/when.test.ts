import { describe, expect, it } from "vitest";

import { relativeTime, reminderTime, shortDate } from "./when";

// A fixed Wednesday afternoon, local time.
const NOW = new Date(2026, 8, 30, 15, 0).getTime();

describe("when", () => {
  it("words elapsed time the way the overlays print it", () => {
    expect(relativeTime(NOW - 20_000, NOW)).toBe("just now");
    expect(relativeTime(NOW - 60_000, NOW)).toBe("1 minute ago");
    expect(relativeTime(NOW - 2 * 3_600_000, NOW)).toBe("2 hours ago");
    expect(relativeTime(NOW - 3 * 86_400_000, NOW)).toBe("3 days ago");
    expect(relativeTime(new Date(2026, 8, 1).getTime(), NOW)).toBe("on 1 Sep");
  });

  it("drops the year only when it is this year", () => {
    expect(shortDate(new Date(2026, 8, 24).getTime(), NOW)).toBe("24 Sep");
    expect(shortDate(new Date(2025, 8, 24).getTime(), NOW)).toBe("24 Sep 2025");
  });

  it("words a reminder as today, tomorrow, or a dated day", () => {
    expect(reminderTime(new Date(2026, 8, 30, 16, 30).getTime(), NOW)).toBe("Today, 4:30 pm");
    expect(reminderTime(new Date(2026, 9, 1, 9, 0).getTime(), NOW)).toBe("Tomorrow, 9:00 am");
    expect(reminderTime(new Date(2026, 9, 2, 10, 0).getTime(), NOW)).toBe("Fri 2 Oct, 10:00 am");
  });
});
