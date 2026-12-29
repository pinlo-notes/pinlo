import { plainText } from "../../lib/plainText";
import { textHead } from "../../lib/textHead";
import type { Note, Reminder, Timestamp } from "../../types";

/**
 * What Expanded Home's reminder cards show, worked out from the reminders and
 * their notes. Pure, so the six states and the grouping are tested
 * without a DOM.
 */

/** The six card states, as drawn in References/ExpandedHome/Reminder-states-*.webp. */
export type TicketState = "upcoming" | "next" | "ringing" | "snoozed" | "missed" | "notification";

export interface Ticket {
  reminder: Reminder;
  note: Note | undefined;
  state: TicketState;
  /** The time the card's big clock shows. */
  at: Timestamp;
}

export interface TicketGroup {
  /** `YYYY-MM-DD`, local. */
  day: string;
  /** "TODAY", "TOMORROW", "SAT 3 OCT". */
  label: string;
  tickets: Ticket[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How far ahead "Upcoming Reminders" looks. */
export const WINDOW_MS = 7 * DAY;

/** The time a card shows: when it rang (missed), when it rings again (snoozed), or when it is due. */
export function ticketTime(reminder: Reminder): Timestamp {
  if (reminder.missed_at !== null && reminder.ringing_since === null) return reminder.missed_at;
  return reminder.snooze_until ?? reminder.fire_at;
}

function stateOf(reminder: Reminder): Exclude<TicketState, "next"> {
  if (reminder.ringing_since !== null) return "ringing";
  if (reminder.missed_at !== null) return "missed";
  if (reminder.state === "snoozed") return "snoozed";
  if (reminder.alert === "notification") return "notification";
  return "upcoming";
}

/**
 * The tickets for the next seven days, sorted by time and grouped by day.
 * Ringing, snoozed and missed reminders are always shown whatever their
 * time — they are the ones that need a click. The soonest plain upcoming
 * alarm is "next up".
 */
export function buildTickets(reminders: Reminder[], notes: Map<string, Note>, now: Timestamp): TicketGroup[] {
  const tickets: Ticket[] = reminders
    .map((reminder) => ({
      reminder,
      note: notes.get(reminder.note_id),
      state: stateOf(reminder) as TicketState,
      at: ticketTime(reminder),
    }))
    .filter((ticket) => {
      const pending = ticket.state === "upcoming" || ticket.state === "notification";
      return !pending || ticket.at < now + WINDOW_MS;
    })
    .filter((ticket) => ticket.note?.trashed_at == null)
    .sort((a, b) => a.at - b.at);

  // Next up is the soonest alarm still to ring: the card whose sound chip
  // is lit. A notification-only reminder has no sound to light.
  const next = tickets.find((ticket) => ticket.state === "upcoming");
  if (next) next.state = "next";

  const groups: TicketGroup[] = [];
  for (const ticket of tickets) {
    const day = localDay(ticket.at);
    let group = groups[groups.length - 1];
    if (!group || group.day !== day) {
      group = { day, label: dayLabel(ticket.at, now), tickets: [] };
      groups.push(group);
    }
    group.tickets.push(ticket);
  }
  return groups;
}

export function localDay(at: Timestamp): string {
  const date = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * "TODAY", "TOMORROW", "YESTERDAY", else the day in the system's style:
 * "SAT, OCT 3" (US English), "SAT 3 OCT" (British). Home follows the system's
 * locale (option 4A); `locale` is for tests.
 */
export function dayLabel(at: Timestamp, now: Timestamp, locale?: string): string {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const that = new Date(at);
  that.setHours(0, 0, 0, 0);
  const days = Math.round((that.getTime() - today.getTime()) / DAY);
  if (days === 0) return "TODAY";
  if (days === 1) return "TOMORROW";
  if (days === -1) return "YESTERDAY";
  return that.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
}

/** "6:30 PM" — the big clock on a card. */
export function clockTime(at: Timestamp): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "in 42 min", "in 5h 45m", "in 16h", "in 1 day", "in 3 days" — or "now". */
export function untilLabel(at: Timestamp, now: Timestamp): string {
  const ms = at - now;
  if (ms < MINUTE) return "now";
  if (ms < HOUR) return `in ${Math.round(ms / MINUTE)} min`;
  if (ms < DAY) {
    const hours = Math.floor(ms / HOUR);
    const minutes = Math.round((ms - hours * HOUR) / MINUTE);
    if (minutes === 0 || minutes === 60) return `in ${minutes === 60 ? hours + 1 : hours}h`;
    return `in ${hours}h ${minutes}m`;
  }
  const days = Math.round(ms / DAY);
  return `in ${days} ${days === 1 ? "day" : "days"}`;
}

/** "rings again in 8 min" for a snoozed card. */
export function ringsAgainLabel(at: Timestamp, now: Timestamp): string {
  const until = untilLabel(at, now);
  return until === "now" ? "rings again now" : `rings again ${until}`;
}

/**
 * The sound the shell will actually play for `sound`: a voice, a file path,
 * or else Chime (`Sound::from_setting`). Older examples stored "none".
 */
export function playedSound(sound: string): string {
  const voice = ["chime", "bell", "soft_rise", "birdsong"].includes(sound);
  return voice || /[\\/]/.test(sound) ? sound : "chime";
}

/** The display name of a reminder's sound: a voice's name, or a file's name. */
export function soundName(sound: string): string {
  switch (playedSound(sound)) {
    case "chime":
      return "Chime";
    case "bell":
      return "Bell";
    case "soft_rise":
      return "Soft rise";
    case "birdsong":
      return "Birdsong";
    default: {
      const base = sound.split(/[\\/]/).pop() ?? sound;
      return base.replace(/\.[^.]+$/, "") || "Your file";
    }
  }
}

/**
 * The two lines under the clock. A reminder has no words of its own — it
 * belongs to a note — so the card shows the note's first line of writing as
 * its title and the next as its body, with the note's name on the tag above.
 * A note with nothing written but a title shows that title.
 */
export function ticketLines(note: Note | undefined): { title: string; body: string } {
  if (!note) return { title: "Reminder", body: "" };
  // A locked note's words stay off the tickets.
  if (note.locked) return { title: note.title || "Locked note", body: "" };
  const lines = [
    // Two lines are all a ticket shows: only the start is read.
    ...textHead(note.body_md).split("\n"),
    ...note.checklist.filter((item) => !item.done).map((item) => item.text),
  ]
    .map((line) => plainText(line.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|#+\s+|>\s*(?:\[!\w+\]\s*)?)/, "")))
    .filter((line) => line.length > 0);
  if (lines.length === 0) return { title: note.title || "Untitled", body: "" };
  return { title: lines[0]!, body: lines[1] ?? "" };
}

// Moved to lib/plainText, shared with search snippets and the list preview.
export { plainText };

/**
 * Reschedule…'s quick picks. "This evening" is 6 PM today, and is not
 * offered once 6 PM has passed.
 */
export function reschedulePicks(now: Timestamp): { label: string; at: Timestamp }[] {
  const picks: { label: string; at: Timestamp }[] = [{ label: "In 1 hour", at: now + HOUR }];
  const evening = new Date(now);
  evening.setHours(18, 0, 0, 0);
  if (evening.getTime() > now) picks.push({ label: "This evening", at: evening.getTime() });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  picks.push({ label: "Tomorrow 9 AM", at: tomorrow.getTime() });
  return picks;
}
