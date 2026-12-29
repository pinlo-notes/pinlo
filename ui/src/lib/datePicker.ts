/**
 * The date and time picker's arithmetic, as pure functions of
 * local dates, so the month grid, the keys and the clock test without a
 * calendar on screen.
 */

/** A day, in local time: month 0–11. */
export interface Day {
  year: number;
  month: number;
  day: number;
}

export function dayOf(at: number): Day {
  const date = new Date(at);
  return { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
}

export function sameDay(a: Day, b: Day): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

/** Days since an epoch, for ordering and stepping (DST-proof: noon). */
function serial(day: Day): number {
  return Math.round(new Date(day.year, day.month, day.day, 12).getTime() / 86_400_000);
}

export function compareDays(a: Day, b: Day): number {
  return serial(a) - serial(b);
}

/** `day` moved by `days`, across months and years. */
export function addDays(day: Day, days: number): Day {
  return dayOf(new Date(day.year, day.month, day.day + days, 12).getTime());
}

/** The same day of the month `months` on, held to that month's last day (31 Jan + 1 → 28 Feb). */
export function addMonths(day: Day, months: number): Day {
  const first = new Date(day.year, day.month + months, 1, 12);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0, 12).getDate();
  return { year: first.getFullYear(), month: first.getMonth(), day: Math.min(day.day, last) };
}

/**
 * The month's grid: whole weeks from the one holding the 1st to the one
 * holding the last day, starting on `weekStart` (0 Sunday … 6 Saturday).
 * Days of the months either side are marked out of it.
 */
export function monthGrid(year: number, month: number, weekStart: number): { day: Day; inMonth: boolean }[] {
  const first = new Date(year, month, 1, 12);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const length = new Date(year, month + 1, 0, 12).getDate();
  const cells = Math.ceil((lead + length) / 7) * 7;
  return Array.from({ length: cells }, (_, i) => {
    const day = addDays({ year, month, day: 1 }, i - lead);
    return { day, inMonth: day.month === month };
  });
}

/** The week's first day where this machine is set (0 Sunday … 6 Saturday); Monday if it cannot say. */
export function localWeekStart(locale?: string): number {
  try {
    const info = new Intl.Locale(locale ?? navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const firstDay = info.getWeekInfo?.().firstDay ?? info.weekInfo?.firstDay;
    // Intl counts 1 Monday … 7 Sunday.
    return firstDay === undefined ? 1 : firstDay % 7;
  } catch {
    return 1;
  }
}

/** Whether this machine's clock is 12-hour (am / pm). */
export function localUses12Hour(locale?: string): boolean {
  try {
    const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
    return cycle === "h11" || cycle === "h12";
  } catch {
    return true;
  }
}

/** Two-letter weekday heads from `weekStart`: MO TU … */
export function weekdayHeads(weekStart: number): string[] {
  const names = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  return Array.from({ length: 7 }, (_, i) => names[(weekStart + i) % 7]!);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function monthTitle(year: number, month: number): string {
  return `${MONTHS[month]} ${year}`;
}

/** The moment `day` at `hours`:`minutes`, local time. */
export function at(day: Day, hours: number, minutes: number): number {
  return new Date(day.year, day.month, day.day, hours, minutes, 0, 0).getTime();
}

/** An hour on the 12-hour clock: 1–12 and whether it is pm. */
export function to12(hours: number): { hour: number; pm: boolean } {
  return { hour: hours % 12 === 0 ? 12 : hours % 12, pm: hours >= 12 };
}

export function from12(hour: number, pm: boolean): number {
  return (hour % 12) + (pm ? 12 : 0);
}

/** A typed hour or minute, held in range; `null` for nothing usable. */
export function parseClockPart(text: string, min: number, max: number): number | null {
  if (!/^\d{1,2}$/.test(text.trim())) return null;
  const value = Number(text);
  return value < min || value > max ? null : value;
}

/** The quick times: 9 am, noon, 3, 6 and 9 pm, as 24-hour hours. */
export const QUICK_HOURS = [9, 12, 15, 18, 21];

/** A quick time's label on this clock: "9 am", "Noon", "3 pm" — or "09:00", "12:00", "15:00". */
export function quickLabel(hours: number, twelve: boolean): string {
  if (!twelve) return `${String(hours).padStart(2, "0")}:00`;
  if (hours === 12) return "Noon";
  const { hour, pm } = to12(hours);
  return `${hour} ${pm ? "pm" : "am"}`;
}
