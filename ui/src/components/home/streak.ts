import type { Note, Timestamp, WritingDay } from "../../types";
import { localDay } from "./reminderView";

/**
 * Expanded Home's "Writing streak", worked out from the core's writing
 * log (a day is in it if a note was created or its words edited). Pure, so
 * the streak arithmetic is tested without a DOM.
 */

/** How many weeks the heatmap covers. */
export const HEAT_WEEKS = 18;

/** `YYYY-MM-DD` of the local day `offset` days from `day`'s. */
export function shiftDay(day: string, offset: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return localDay(new Date(y, m - 1, d + offset, 12).getTime());
}

function written(days: WritingDay[]): Set<string> {
  return new Set(days.filter((day) => day.edits > 0).map((day) => day.day));
}

/**
 * Days in a row with writing, ending today — or ending yesterday while today
 * is still blank, since a streak is not broken until the day is over.
 */
export function currentStreak(days: WritingDay[], today: string): number {
  const set = written(days);
  let day = set.has(today) ? today : shiftDay(today, -1);
  let count = 0;
  while (set.has(day)) {
    count += 1;
    day = shiftDay(day, -1);
  }
  return count;
}

/** The longest run of days in a row with writing, ever. */
export function longestStreak(days: WritingDay[]): number {
  const sorted = [...written(days)].sort();
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of sorted) {
    run = previous !== null && shiftDay(previous, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}

export interface HeatCell {
  day: string;
  edits: number;
  /** 0 (none) to 4 (most), the legend's Less -> More. */
  level: 0 | 1 | 2 | 3 | 4;
  /** After today: drawn empty. */
  future: boolean;
}

/**
 * The heatmap: `HEAT_WEEKS` columns of Monday-to-Sunday, the last column this
 * week. Levels are on a log scale against the busiest day shown, so one
 * marathon day does not wash every other day out to the lowest step.
 */
export function heatmap(days: WritingDay[], now: Timestamp, weeks: number = HEAT_WEEKS): HeatCell[][] {
  const today = localDay(now);
  const weekday = (new Date(now).getDay() + 6) % 7; // Monday = 0
  const start = shiftDay(today, -weekday - 7 * (weeks - 1));
  const edits = new Map(days.map((day) => [day.day, day.edits]));

  const columns: { day: string; edits: number; future: boolean }[][] = [];
  for (let week = 0; week < weeks; week += 1) {
    const column = [];
    for (let row = 0; row < 7; row += 1) {
      const day = shiftDay(start, week * 7 + row);
      column.push({ day, edits: edits.get(day) ?? 0, future: day > today });
    }
    columns.push(column);
  }

  const max = Math.max(0, ...columns.flat().map((cell) => cell.edits));
  return columns.map((column) =>
    column.map((cell) => ({ ...cell, level: levelOf(cell.edits, max) })),
  );
}

function levelOf(edits: number, max: number): HeatCell["level"] {
  if (edits <= 0 || max <= 0) return 0;
  const ratio = Math.log(1 + edits) / Math.log(1 + max);
  return Math.min(4, Math.max(1, Math.ceil(ratio * 4))) as HeatCell["level"];
}

/** A year of weeks: the most a wide box shows. */
export const MAX_HEAT_WEEKS = 53;

/**
 * How many weeks fit across `room` px at `pitch` px a column:
 *  stacked, the box is a whole line wide and the heatmap
 * fills it. Never fewer than the drawn 18, never more than a year.
 */
export function weeksThatFit(room: number, pitch: number): number {
  if (!(pitch > 0)) return HEAT_WEEKS;
  return Math.min(MAX_HEAT_WEEKS, Math.max(HEAT_WEEKS, Math.floor(room / pitch)));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The month names over a heatmap: over each week whose Monday starts a new month. */
export function monthLabels(columns: HeatCell[][]): { column: number; name: string }[] {
  const labels: { column: number; name: string }[] = [];
  for (let index = 1; index < columns.length; index += 1) {
    const month = columns[index]![0]!.day.slice(5, 7);
    if (month !== columns[index - 1]![0]!.day.slice(5, 7)) {
      labels.push({ column: index, name: MONTHS[Number(month) - 1]! });
    }
  }
  return labels;
}

/** What each shade of the scale is called in a day's tooltip. */
const LEVEL_WORDS = ["", "a light day", "a steady day", "a busy day", "a big day"] as const;

/** The notes a tooltip can name: just what it shows of each. */
export type StoryNote = Pick<Note, "id" | "title" | "color" | "emoji" | "created_at" | "updated_at">;

export interface DayStory {
  /** "Thursday 22 October". */
  date: string;
  /** "Today", "Yesterday", or "". */
  relative: string;
  /** "Wrote 4 times · a big day", or "No writing". */
  amount: string;
  /** Notes created that day. */
  created: StoryNote[];
  /** Notes last edited that day (created earlier): a note keeps only its last edit. */
  edited: StoryNote[];
  /** Where the day sits in a streak, if anywhere worth saying. */
  streak: { kind: "in" | "after" | "today"; text: string } | null;
}

/**
 * What a day's tooltip says:
 * the date in words, how much was written (in words that follow the
 * square's shade, `level`), the notes created or last edited that day, and
 * where the day sits in a streak.
 */
export function dayStory(
  day: string,
  days: WritingDay[],
  notes: StoryNote[],
  today: string,
  level: HeatCell["level"] = 0,
  /** The system's, unless a test says (option 4A). */
  locale?: string,
): DayStory {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d, 12).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  const relative = day === today ? "Today" : day === shiftDay(today, -1) ? "Yesterday" : "";
  const edits = days.filter((entry) => entry.day === day).reduce((sum, entry) => sum + entry.edits, 0);
  const amount =
    edits <= 0 ? "No writing" : `Wrote ${edits === 1 ? "once" : `${edits} times`} · ${LEVEL_WORDS[Math.max(1, level)]}`;
  const created = notes.filter((note) => localDay(note.created_at) === day);
  const edited = notes.filter((note) => localDay(note.updated_at) === day && localDay(note.created_at) !== day);

  const set = written(days);
  const longest = longestStreak(days);
  const runAround = (at: string) => {
    let start = at;
    while (set.has(shiftDay(start, -1))) start = shiftDay(start, -1);
    let length = 0;
    for (let cursor = start; set.has(cursor) && cursor <= today; cursor = shiftDay(cursor, 1)) length += 1;
    let position = 0;
    for (let cursor = start; cursor <= at; cursor = shiftDay(cursor, 1)) position += 1;
    return { length, position };
  };
  const longestNote = (length: number) => length === longest && length > 1;

  let streak: DayStory["streak"] = null;
  if (set.has(day)) {
    const run = runAround(day);
    if (run.length > 1) {
      streak = { kind: "in", text: `Day ${run.position} of a ${run.length}-day streak${longestNote(run.length) ? " · your longest" : ""}` };
    }
  } else if (day === today && currentStreak(days, today) > 0) {
    streak = { kind: "today", text: `Write something today to keep your ${currentStreak(days, today)}-day streak` };
  } else if (set.has(shiftDay(day, -1))) {
    const run = runAround(shiftDay(day, -1));
    if (run.length > 1) {
      streak = { kind: "after", text: `The day after your ${run.length}-day streak${longestNote(run.length) ? ", your longest" : ""}` };
    }
  }
  return { date, relative, amount, created, edited, streak };
}
