import { describe, expect, it } from "vitest";

import { agendaLabel, byDay, weekDays, weekMeta, weekWindow } from "./weekView";

const THU_1_OCT = new Date(2026, 9, 1, 15, 30).getTime();

describe("weekDays", () => {
  it("starts today and runs seven days, from local midnight", () => {
    const days = weekDays(THU_1_OCT, "en-GB");
    expect(days.map((d) => `${d.weekday} ${d.date}`)).toEqual([
      "THU 1",
      "FRI 2",
      "SAT 3",
      "SUN 4",
      "MON 5",
      "TUE 6",
      "WED 7",
    ]);
    expect(days[0]!.start).toBe(new Date(2026, 9, 1).getTime());
    expect(days[0]!.day).toBe("2026-10-01");
  });

  it("asks the core for midnight today to midnight a week on", () => {
    expect(weekWindow(THU_1_OCT)).toEqual({
      from: new Date(2026, 9, 1).getTime(),
      to: new Date(2026, 9, 8).getTime(),
    });
  });
});

describe("weekMeta", () => {
  it("reads like the reference, and names both months across a month end", () => {
    expect(weekMeta(weekDays(THU_1_OCT), "en-GB")).toBe("1 – 7 Oct");
    expect(weekMeta(weekDays(new Date(2026, 8, 28).getTime()), "en-GB")).toBe("28 Sept – 4 Oct");
  });
});

describe("byDay", () => {
  it("groups by local day, soonest first", () => {
    const at = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
    const grouped = byDay([
      { reminder_id: "b", note_id: "n", at: at(1, 23) },
      { reminder_id: "a", note_id: "n", at: at(1, 18) },
      { reminder_id: "c", note_id: "n", at: at(3, 9) },
    ]);
    expect(grouped.get("2026-10-01")!.map((o) => o.reminder_id)).toEqual(["a", "b"]);
    expect(grouped.get("2026-10-03")).toHaveLength(1);
    expect(grouped.has("2026-10-02")).toBe(false);
  });
});

describe("agendaLabel", () => {
  it("names today and tomorrow", () => {
    const days = weekDays(THU_1_OCT);
    expect(agendaLabel(days[0]!, THU_1_OCT, "en-GB")).toBe("TODAY, THURSDAY 1 OCTOBER");
    expect(agendaLabel(days[1]!, THU_1_OCT, "en-GB")).toBe("TOMORROW, FRIDAY 2 OCTOBER");
    expect(agendaLabel(days[2]!, THU_1_OCT, "en-GB")).toBe("SATURDAY 3 OCTOBER");
  });
});

/** Home writes dates the way the system does. */
describe("dates follow the system's locale", () => {
  it("US English: month first", () => {
    const days = weekDays(THU_1_OCT, "en-US");
    expect(days[0]!.weekday).toBe("THU");
    expect(weekMeta(days, "en-US")).toBe("Oct 1 – 7");
    expect(agendaLabel(days[0]!, THU_1_OCT, "en-US")).toBe("TODAY, THURSDAY, OCTOBER 1");
    expect(weekMeta(weekDays(new Date(2026, 8, 28).getTime()), "en-US")).toBe("Sep 28 – Oct 4");
  });

  it("with no locale given, the system's", () => {
    const system = new Date(THU_1_OCT).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    expect(agendaLabel(weekDays(THU_1_OCT)[2]!, THU_1_OCT)).toBe(
      new Date(2026, 9, 3).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }).toUpperCase(),
    );
    expect(system.length).toBeGreaterThan(0);
  });
});
