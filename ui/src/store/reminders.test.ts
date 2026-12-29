import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../platform";
import { effectiveDueAt, isDue, remindersForNote, useReminders } from "./reminders";
import type { Reminder } from "../types";

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: "r1",
    note_id: "note-1",
    kind: "clock",
    fire_at: 1_000,
    dtstart: 1_000,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "notification",
    sound: "chime",
    snooze_minutes: 15,
    ringing_since: null,
    missed_at: null,
    ...overrides,
  };
}

describe("effectiveDueAt", () => {
  it("is fire_at with no active snooze", () => {
    expect(effectiveDueAt(reminder())).toBe(1_000);
  });

  it("is snooze_until once one is set, not fire_at", () => {
    expect(effectiveDueAt(reminder({ snooze_until: 5_000 }))).toBe(5_000);
  });
});

describe("isDue", () => {
  it("is true once the effective time has passed", () => {
    expect(isDue(reminder({ fire_at: 1_000 }), 1_000)).toBe(true);
    expect(isDue(reminder({ fire_at: 1_000 }), 999)).toBe(false);
  });

  it("a completed reminder is never due, however far past its time", () => {
    expect(isDue(reminder({ fire_at: 1_000, state: "completed" }), 999_999)).toBe(false);
  });

  it("honours an active snooze over the original fire_at", () => {
    const snoozed = reminder({ fire_at: 1_000, snooze_until: 5_000, state: "snoozed" });
    expect(isDue(snoozed, 2_000)).toBe(false);
    expect(isDue(snoozed, 5_000)).toBe(true);
  });
});

describe("remindersForNote", () => {
  it("filters to one note's reminders, in the order given", () => {
    const mine = reminder({ id: "mine", note_id: "note-1" });
    const other = reminder({ id: "other", note_id: "note-2" });

    expect(remindersForNote([other, mine], "note-1")).toEqual([mine]);
  });

  it("is empty for a note with no reminders", () => {
    expect(remindersForNote([reminder()], "note-2")).toEqual([]);
  });
});

describe("useReminders.load", () => {
  afterEach(() => __setPlatform(null));

  it("reads every pending reminder, not the 100 soonest", async () => {
    const all = Array.from({ length: 150 }, (_, i) => reminder({ id: `r${i}`, note_id: `note-${i}`, fire_at: i }));
    // As both stores do: soonest first, cut at `limit` (the shells' default is 100 or 50).
    const listUpcomingReminders = vi.fn(async (limit = 100) => all.slice(0, limit));
    __setPlatform({ listUpcomingReminders } as unknown as PinloPlatform);

    await useReminders.getState().load();

    expect(useReminders.getState().upcoming).toHaveLength(150);
    expect(remindersForNote(useReminders.getState().upcoming, "note-149")).toHaveLength(1);
  });
});
