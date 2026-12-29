import { reminderTime } from "./when";

/** One of "Remind me…"'s quick choices: its name and when it fires. */
export interface RemindPreset {
  label: string;
  at: number;
}

const HOUR = 60 * 60 * 1000;

/**
 * "Remind me…"'s presets, from `now`:
 *   Later today  three hours on, on the hour — offered until 8 pm;
 *   Tomorrow     9:00 am;
 *   Next week    Monday 9:00 am (the Monday after this one).
 */
export function remindPresets(now: number): RemindPreset[] {
  const presets: RemindPreset[] = [];
  const later = new Date(now + 3 * HOUR);
  later.setMinutes(0, 0, 0);
  if (later.getTime() <= now + 2 * HOUR) later.setHours(later.getHours() + 1);
  if (new Date(now).getHours() < 20 && sameDay(later.getTime(), now)) {
    presets.push({ label: "Later today", at: later.getTime() });
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  presets.push({ label: "Tomorrow", at: tomorrow.getTime() });
  const monday = new Date(now);
  const toMonday = ((8 - monday.getDay()) % 7) || 7;
  monday.setDate(monday.getDate() + toMonday);
  monday.setHours(9, 0, 0, 0);
  presets.push({ label: "Next week", at: monday.getTime() });
  return presets;
}

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/** A preset's time as the reminders word it ("Tomorrow, 9:00 am"). */
export function remindWhen(at: number, now: number): string {
  return reminderTime(at, now);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A preset's time beside its name: "9:00 am" today or tomorrow, "Mon, 9:00 am" further on. */
export function presetTime(at: number, now: number): string {
  const full = reminderTime(at, now);
  const time = full.slice(full.lastIndexOf(", ") + 2);
  return /^(Today|Tomorrow), /.test(full) ? time : `${WEEKDAYS[new Date(at).getDay()]}, ${time}`;
}

/** `epoch` as a `datetime-local` input's value, in local time. */
export function toLocalInput(epoch: number): string {
  const date = new Date(epoch);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
