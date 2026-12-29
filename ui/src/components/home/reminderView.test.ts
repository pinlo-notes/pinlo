import { describe, expect, it } from "vitest";

import type { Note, Reminder } from "../../types";
import {
  buildTickets,
  dayLabel,
  reschedulePicks,
  playedSound,
  soundName,
  ticketLines,
  untilLabel,
} from "./reminderView";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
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

const notes = new Map<string, Note>([["n", { id: "n", title: "Groceries", body_md: "", checklist: [], trashed_at: null } as unknown as Note]]);

describe("the six card states", () => {
  it("tells each state from the reminder's fields", () => {
    const groups = buildTickets(
      [
        reminder({ id: "ringing", fire_at: NOW - MIN, ringing_since: NOW - MIN }),
        reminder({ id: "snoozed", state: "snoozed", snooze_until: NOW + 8 * MIN }),
        reminder({ id: "missed", state: "completed", missed_at: NOW - 2 * HOUR }),
        reminder({ id: "notif", alert: "notification", fire_at: NOW + 20 * HOUR }),
        reminder({ id: "next", fire_at: NOW + 30 * MIN }),
        reminder({ id: "later", fire_at: NOW + 2 * DAY }),
      ],
      notes,
      NOW,
    );
    const states = Object.fromEntries(
      groups.flatMap((g) => g.tickets).map((t) => [t.reminder.id, t.state]),
    );
    expect(states).toEqual({
      ringing: "ringing",
      snoozed: "snoozed",
      missed: "missed",
      notif: "notification",
      next: "next",
      later: "upcoming",
    });
  });

  it("groups by day in time order and looks seven days ahead", () => {
    const groups = buildTickets(
      [
        reminder({ id: "b", fire_at: NOW + 2 * HOUR }),
        reminder({ id: "a", fire_at: NOW + HOUR }),
        reminder({ id: "tomorrow", fire_at: NOW + DAY }),
        reminder({ id: "too-far", fire_at: NOW + 8 * DAY }),
      ],
      notes,
      NOW,
    );
    expect(groups.map((g) => [g.label, g.tickets.map((t) => t.reminder.id)])).toEqual([
      ["TODAY", ["a", "b"]],
      ["TOMORROW", ["tomorrow"]],
    ]);
  });
});

describe("labels", () => {
  it("counts down the way the reference does", () => {
    expect(untilLabel(NOW + 42 * MIN, NOW)).toBe("in 42 min");
    expect(untilLabel(NOW + 5 * HOUR + 45 * MIN, NOW)).toBe("in 5h 45m");
    expect(untilLabel(NOW + 16 * HOUR, NOW)).toBe("in 16h");
    expect(untilLabel(NOW + DAY, NOW)).toBe("in 1 day");
  });

  it("names days the way the reference does", () => {
    expect(dayLabel(NOW + HOUR, NOW)).toBe("TODAY");
    expect(dayLabel(NOW + DAY, NOW)).toBe("TOMORROW");
    expect(dayLabel(NOW + 2 * DAY, NOW, "en-GB")).toBe("SAT 3 OCT");
    // The system's style, here US English.
    expect(dayLabel(NOW + 2 * DAY, NOW, "en-US")).toBe("SAT, OCT 3");
  });

  it("names a file sound by its file name", () => {
    expect(soundName("soft_rise")).toBe("Soft rise");
    expect(soundName("C:\\Music\\wake up.mp3")).toBe("wake up");
  });

  it("calls a sound that is neither a voice nor a file Chime, as the shell plays it", () => {
    for (const odd of ["none", "", "  "]) {
      expect(playedSound(odd)).toBe("chime");
      expect(soundName(odd)).toBe("Chime");
    }
    expect(playedSound("bell")).toBe("bell");
    expect(playedSound("C:/Music/wake.mp3")).toBe("C:/Music/wake.mp3");
  });

  it("takes a card's two lines from the note's writing", () => {
    const note = { title: "Groceries", body_md: "- Beef\n- Chicken", checklist: [] } as unknown as Note;
    expect(ticketLines(note)).toEqual({ title: "Beef", body: "Chicken" });
    expect(ticketLines({ title: "t", body_md: "Walk through **the new** [[Home]] page, ==now==", checklist: [] } as unknown as Note).title).toBe(
      "Walk through the new Home page, now",
    );
    expect(ticketLines({ title: "Call mum", body_md: "", checklist: [] } as unknown as Note)).toEqual({
      title: "Call mum",
      body: "",
    });
  });

  it("keeps a locked note's words off the ticket", () => {
    const body = { body_md: "The code is 4821", checklist: [{ id: "c", text: "Secret item", done: false }] };
    expect(ticketLines({ title: "Bank", locked: true, ...body } as unknown as Note)).toEqual({ title: "Bank", body: "" });
    expect(ticketLines({ title: "", locked: true, ...body } as unknown as Note)).toEqual({ title: "Locked note", body: "" });
  });
});

describe("Reschedule's quick picks", () => {
  it("offers this evening before 6 PM and not after", () => {
    expect(reschedulePicks(NOW).map((p) => p.label)).toEqual(["In 1 hour", "This evening", "Tomorrow 9 AM"]);
    const late = new Date(2026, 9, 1, 19, 0).getTime();
    expect(reschedulePicks(late).map((p) => p.label)).toEqual(["In 1 hour", "Tomorrow 9 AM"]);
    const tomorrow9 = reschedulePicks(NOW).find((p) => p.label === "Tomorrow 9 AM")!.at;
    expect(new Date(tomorrow9).getHours()).toBe(9);
    expect(new Date(tomorrow9).getDate()).toBe(2);
  });
});
