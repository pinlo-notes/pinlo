/**
 * The short, human dates the note overlays print: "Edited 2 hours
 * ago", "Created 24 Sep", "Tomorrow, 9:00 am". Pure functions of a timestamp
 * and a "now", so they test without a clock.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Spelled out rather than taken from toLocaleDateString: en-GB now shortens
// September to "Sept", and the mockups (like every other month) use three
// letters.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago", or "on 24 Sep". */
export function relativeTime(then: number, now: number): string {
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) {
    const minutes = Math.floor(elapsed / MINUTE);
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }
  if (elapsed < DAY) {
    const hours = Math.floor(elapsed / HOUR);
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  if (elapsed < 7 * DAY) {
    const days = Math.floor(elapsed / DAY);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  }
  return `on ${shortDate(then, now)}`;
}

/** "24 Sep", or "24 Sep 2025" when it is not this year. */
export function shortDate(when: number, now: number): string {
  const date = new Date(when);
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === new Date(now).getFullYear() ? base : `${base} ${date.getFullYear()}`;
}

function clock(when: number): string {
  const date = new Date(when);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes} ${hours < 12 ? "am" : "pm"}`;
}

function dayStart(when: number): number {
  const date = new Date(when);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * A reminder's time, as the mockups word it: "Today, 4:30 pm",
 * "Tomorrow, 9:00 am", or "Thu 1 Oct, 10:00 am".
 */
export function reminderTime(when: number, now: number): string {
  const days = Math.round((dayStart(when) - dayStart(now)) / DAY);
  if (days === 0) return `Today, ${clock(when)}`;
  if (days === 1) return `Tomorrow, ${clock(when)}`;
  return `${WEEKDAYS[new Date(when).getDay()]} ${shortDate(when, now)}, ${clock(when)}`;
}
