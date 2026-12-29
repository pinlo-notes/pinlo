import { describe, expect, it } from "vitest";

import type { Note, Reminder } from "../../types";
import { clockTime } from "../home/reminderView";
import { reminderCountLine, whenPhrase } from "./reminderCount";

const MIN = 60_000;
const HOUR = 60 * MIN;
// Thursday 1 October 2026, 14:00 local.
const NOW = new Date(2026, 9, 1, 14, 0).getTime();

function reminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: over.id ?? "r",
    note_id: "n",
    kind: "clock",
    fire_at: NOW + HOUR,
    dtstart: NOW + HOUR,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "alarm",
    sound: "chime",
    snooze_minutes: 10,
    ringing_since: null,
    missed_at: null,
    ...over,
  };
}

const note = (id: string, trashed = false) => ({ id, trashed_at: trashed ? NOW : null }) as unknown as Note;
const notes = new Map<string, Note>([
  ["n", note("n")],
  ["gone", note("gone", true)],
]);

describe("whenPhrase", () => {
  it("says today, tonight from six, tomorrow, a weekday, then a date", () => {
    const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).getTime();
    expect(whenPhrase(at(1, 16), NOW)).toBe(`today at ${clockTime(at(1, 16))}`);
    expect(whenPhrase(at(1, 23, 45), NOW)).toBe(`tonight at ${clockTime(at(1, 23, 45))}`);
    expect(whenPhrase(at(2, 9), NOW)).toBe(`tomorrow at ${clockTime(at(2, 9))}`);
    expect(whenPhrase(at(5, 9), NOW)).toBe(`on Monday at ${clockTime(at(5, 9))}`);
    expect(whenPhrase(at(14, 9), NOW)).toBe(`on 14 Oct at ${clockTime(at(14, 9))}`);
  });
});

describe("reminderCountLine", () => {
  it("counts the reminders and names the next one", () => {
    const next = new Date(2026, 9, 1, 23, 45).getTime();
    const line = reminderCountLine(
      [reminder({ id: "a", fire_at: next + HOUR }), reminder({ id: "b", fire_at: next }), reminder({ id: "c", fire_at: next + 2 * HOUR }), reminder({ id: "d", fire_at: next + 3 * HOUR })],
      notes,
      NOW,
    );
    expect(line).toEqual({ text: `4 reminders set, the next tonight at ${clockTime(next)}.`, any: true });
  });

  it("takes a snooze's time and skips one that is ringing or missed", () => {
    const line = reminderCountLine(
      [
        reminder({ id: "ringing", fire_at: NOW - MIN, ringing_since: NOW - MIN }),
        reminder({ id: "snoozed", state: "snoozed", fire_at: NOW - MIN, snooze_until: NOW + 30 * MIN }),
      ],
      notes,
      NOW,
    );
    expect(line.text).toBe(`2 reminders set, the next today at ${clockTime(NOW + 30 * MIN)}.`);
  });

  it("is the count alone when nothing is still to come, and singular for one", () => {
    expect(reminderCountLine([reminder({ fire_at: NOW - HOUR, missed_at: NOW - HOUR })], notes, NOW).text).toBe("1 reminder set.");
  });

  it("leaves out reminders on notes in Trash", () => {
    expect(reminderCountLine([reminder({ note_id: "gone" })], notes, NOW)).toEqual({ text: "No reminders set.", any: false });
  });

  it("says No reminders set with nothing to link to", () => {
    expect(reminderCountLine([], notes, NOW)).toEqual({ text: "No reminders set.", any: false });
  });
});
