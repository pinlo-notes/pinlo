import { describe, expect, it } from "vitest";

import { remindPresets, toLocalInput } from "./remind";

const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("Remind me…'s presets", () => {
  it("offers later today, tomorrow at 9 and next Monday at 9", () => {
    // Wednesday 8 October 2026, 10:20.
    const presets = remindPresets(at(2026, 10, 8, 10, 20));
    expect(presets.map((p) => [p.label, toLocalInput(p.at)])).toEqual([
      ["Later today", "2026-10-08T13:00"],
      ["Tomorrow", "2026-10-09T09:00"],
      ["Next week", "2026-10-12T09:00"],
    ]);
  });

  it("drops Later today in the evening, and a Monday's next week is the Monday after", () => {
    const presets = remindPresets(at(2026, 10, 12, 21, 5));
    expect(presets.map((p) => p.label)).toEqual(["Tomorrow", "Next week"]);
    expect(toLocalInput(presets[1]!.at)).toBe("2026-10-19T09:00");
  });

  it("keeps Later today at least two hours away", () => {
    const presets = remindPresets(at(2026, 10, 8, 10, 0));
    expect(toLocalInput(presets[0]!.at)).toBe("2026-10-08T13:00");
  });
});

describe("a preset's time beside it", () => {
  it("is the time today or tomorrow, the weekday and time further on", async () => {
    const { presetTime } = await import("./remind");
    const base = at(2026, 10, 8, 10, 20);
    expect(presetTime(at(2026, 10, 9, 9), base)).toBe("9:00 am");
    expect(presetTime(at(2026, 10, 12, 9), base)).toBe("Mon, 9:00 am");
  });
});
