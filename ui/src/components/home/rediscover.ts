import type { Note, NoteId, Timestamp } from "../../types";

/**
 * Expanded Home's "Rediscover": an active, unpinned note nobody has
 * opened for four weeks or more, picked at random. Pure, so who qualifies and
 * how the age reads are tested without a DOM.
 */

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
/** How long a note has to go unopened. */
export const UNOPENED_FOR = 4 * WEEK;

/** When the note was last opened or its words edited — or, neither since F1.3 recorded it, when it was written. */
export function lastSeen(note: Note): Timestamp {
  return note.opened_at ?? note.created_at;
}

/** Active (the caller passes active notes), unpinned, unopened for four weeks. */
export function rediscoverable(notes: Note[], now: Timestamp): Note[] {
  return notes.filter((note) => !note.pinned && now - lastSeen(note) >= UNOPENED_FOR);
}

/**
 * The note on screen: the candidate a random `seed` (0 ≤ seed < 1) lands on
 * among those not skipped yet. Derived rather than stored, so a note archived
 * elsewhere simply drops out.
 */
export function choose(candidates: Note[], skipped: ReadonlySet<NoteId>, seed: number): Note | null {
  const pool = candidates.filter((note) => !skipped.has(note.id));
  const from = pool.length > 0 ? pool : candidates;
  if (from.length === 0) return null;
  return from[Math.min(from.length - 1, Math.floor(seed * from.length))]!;
}

/**
 * "Show another": skips the note on screen. Once every candidate has been
 * skipped the round starts again — without the one just shown, so it never
 * comes straight back while there is any other.
 */
export function skip(candidates: Note[], skipped: ReadonlySet<NoteId>, current: NoteId): Set<NoteId> {
  const next = new Set(skipped).add(current);
  return candidates.every((note) => next.has(note.id)) ? new Set([current]) : next;
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** "five weeks ago", "three months ago", "two years ago". */
export function ageWords(then: Timestamp, now: Timestamp): string {
  const days = Math.max(0, Math.floor((now - then) / DAY));
  const say = (n: number, unit: string) => `${WORDS[n] ?? n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (days < 14) return say(days, "day");
  if (days < 9 * 7) return say(Math.floor(days / 7), "week");
  if (days < 365) return say(Math.floor(days / 30.44), "month");
  return say(Math.floor(days / 365.25), "year");
}

/** "Written five weeks ago and not opened since." — the line beside the card. */
export function rediscoverLine(note: Note, now: Timestamp): string {
  const written = `Written ${ageWords(note.created_at, now)}`;
  if (note.opened_at === null) return `${written} and not opened since.`;
  return `${written}; last opened or edited ${ageWords(note.opened_at, now)}.`;
}

/** "From Aug 24" / "From 24 Aug" (the system's style), with the year when it is not this one. */
export function fromLabel(note: Note, now: Timestamp, locale?: string): string {
  const date = new Date(note.created_at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return `From ${date.toLocaleDateString(locale, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })}`;
}
