import type { Note, Reminder, Timestamp } from "../../types";
import { clockTime, localDay, ticketTime } from "../home/reminderView";

const DAY = 24 * 60 * 60 * 1000;
/** From this hour "today" reads "tonight". */
const EVENING_HOUR = 18;

/** "tonight at 11:45 PM", "today at 9:00 AM", "tomorrow at …", "on Thursday at …", "on 14 Oct at …". */
export function whenPhrase(at: Timestamp, now: Timestamp): string {
  const time = clockTime(at);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(localDay(at) + "T00:00:00").getTime() - start.getTime()) / DAY);
  if (days === 0) return `${new Date(at).getHours() >= EVENING_HOUR ? "tonight" : "today"} at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  const date = new Date(at);
  if (days > 1 && days < 7) return `on ${date.toLocaleDateString(undefined, { weekday: "long" })} at ${time}`;
  return `on ${date.getDate()} ${date.toLocaleDateString(undefined, { month: "short" })} at ${time}`;
}

/**
 * Settings → Reminders' count line: "4 reminders set, the next tonight
 * at 11:45 PM." Reminders on notes in Trash don't count, as Home leaves them
 * out. With nothing still to come (every one has rung) it is the count
 * alone; with none, "No reminders set." and no link.
 */
export function reminderCountLine(
  reminders: readonly Reminder[],
  notesById: ReadonlyMap<string, Note>,
  now: Timestamp,
): { text: string; any: boolean } {
  const live = reminders.filter((reminder) => notesById.get(reminder.note_id)?.trashed_at == null);
  if (live.length === 0) return { text: "No reminders set.", any: false };
  const count = live.length === 1 ? "1 reminder set" : `${live.length} reminders set`;
  const next = live
    .filter((reminder) => reminder.ringing_since === null && reminder.missed_at === null)
    .map(ticketTime)
    .filter((at) => at > now)
    .sort((a, b) => a - b)[0];
  return { text: next === undefined ? `${count}.` : `${count}, the next ${whenPhrase(next, now)}.`, any: true };
}
