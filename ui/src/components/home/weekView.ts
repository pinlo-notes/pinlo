import type { ReminderOccurrence, Timestamp } from "../../types";
import { localDay } from "./reminderView";

/**
 * Expanded Home's "This week": a rolling seven days from today — no
 * paging — with each reminder's occurrences as dots and one day's agenda.
 * Pure, so the calendar arithmetic is tested without a DOM.
 */

export interface WeekDay {
  /** `YYYY-MM-DD`, local. */
  day: string;
  /** Local midnight. */
  start: Timestamp;
  /** "THU". */
  weekday: string;
  /** Day of the month. */
  date: number;
}

/** Today and the six days after it, each from its own local midnight (DST-safe). */
export function weekDays(now: Timestamp, locale?: string): WeekDay[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return {
      day: localDay(date.getTime()),
      start: date.getTime(),
      weekday: date.toLocaleDateString(locale, { weekday: "short" }).toUpperCase(),
      date: date.getDate(),
    };
  });
}

/** The window the strip asks the core for: today's midnight to the eighth day's. */
export function weekWindow(now: Timestamp): { from: Timestamp; to: Timestamp } {
  const days = weekDays(now);
  const end = new Date(days[6]!.start);
  end.setDate(end.getDate() + 1);
  return { from: days[0]!.start, to: end.getTime() };
}

/**
 * The week as a range in the system's style (option 4A):
 * "Oct 1 – 7" or "Sep 28 – Oct 4" (US English), "1–7 Oct" (British).
 */
export function weekMeta(days: WeekDay[], locale?: string): string {
  const first = new Date(days[0]!.start);
  const last = new Date(days[days.length - 1]!.start);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" })
    .formatRange(first, last)
    .replace(/[\u2009\u202f]/g, " ");
}

/** Occurrences by local day, each day's soonest first. */
export function byDay(occurrences: ReminderOccurrence[]): Map<string, ReminderOccurrence[]> {
  const days = new Map<string, ReminderOccurrence[]>();
  for (const occurrence of [...occurrences].sort((a, b) => a.at - b.at)) {
    const day = localDay(occurrence.at);
    days.set(day, [...(days.get(day) ?? []), occurrence]);
  }
  return days;
}

/**
 * "TODAY, THURSDAY, OCTOBER 1" (US English) or "TODAY, THURSDAY 1 OCTOBER"
 * (British): the system's style (option 4A).
 */
export function agendaLabel(day: WeekDay, now: Timestamp, locale?: string): string {
  const date = new Date(day.start);
  const long = date.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" }).toUpperCase();
  const today = weekDays(now)[0]!;
  if (day.day === today.day) return `TODAY, ${long}`;
  const tomorrow = weekDays(now)[1]!;
  if (day.day === tomorrow.day) return `TOMORROW, ${long}`;
  return long;
}
