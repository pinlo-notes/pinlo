import { useEffect, useMemo, useState } from "react";

import { paperVar } from "../../lib/colors";
import { px } from "../../lib/stage";
import { platform } from "../../platform";
import { useOverlay } from "../../store/overlay";
import { useReminders } from "../../store/reminders";
import type { Note, ReminderOccurrence } from "../../types";
import SectionHeading from "./SectionHeading";
import { clockTime, localDay, ticketLines } from "./reminderView";
import { agendaLabel, byDay, weekDays, weekMeta, weekWindow } from "./weekView";

/** How often the strip checks whether today has rolled over. */
const DAY_CHECK_MS = 60_000;
/** Dots under a day before they would crowd the number. */
const MAX_DOTS = 4;

/**
 * "This week" on Expanded Home: today and the next six days, a dot per
 * reminder in its note's paper colour, and the picked day's agenda (time ·
 * note) below. Rolling, so there is no paging. Recurring reminders show on
 * every day they come due — the core expands their rules.
 *
 * Drawn to Expanded-home-*.webp (image px x 1.2): 70 px day columns inside
 * 20 px of padding, the picked day a 60 x 102 pill, a rule 139 px down,
 * agenda rows 45 px apart.
 */
export default function WeekSection({ notes }: { notes: Note[] | null }) {
  const upcoming = useReminders((state) => state.upcoming);
  const openView = useOverlay((state) => state.view);
  const [now, setNow] = useState(() => Date.now());
  const [occurrences, setOccurrences] = useState<ReminderOccurrence[]>([]);
  const [extra, setExtra] = useState<Map<string, Note>>(new Map());
  const [picked, setPicked] = useState<string | null>(null);

  const days = useMemo(() => weekDays(now), [now]);
  const today = days[0]!.day;

  // Roll over at midnight: the strip always starts today.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), DAY_CHECK_MS);
    return () => clearInterval(timer);
  }, []);

  const known = useMemo(() => new Map((notes ?? []).map((note) => [note.id, note])), [notes]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const host = await platform();
      const { from, to } = weekWindow(Date.now());
      const found = await host.reminderOccurrences(from, to);
      // A reminder on an archived note still rings; fetch the few notes the
      // active list does not have.
      const missing = [...new Set(found.map((o) => o.note_id))].filter((id) => !known.has(id));
      const fetched = await Promise.all(missing.map((id) => host.getNote(id).catch(() => null)));
      if (cancelled) return;
      setOccurrences(found);
      setExtra(new Map(fetched.filter((n): n is Note => n !== null).map((n) => [n.id, n])));
    })();
    return () => {
      cancelled = true;
    };
  }, [upcoming, today, known]);

  const grouped = useMemo(() => byDay(occurrences), [occurrences]);
  const noteOf = (id: string) => known.get(id) ?? extra.get(id);
  const pickedDay = days.find((day) => day.day === picked) ?? days[0]!;
  const agenda = grouped.get(pickedDay.day) ?? [];
  // A quiet day says what comes next: the first reminder
  // after it, this week. "Tomorrow" when that is tomorrow.
  const next = agenda.length > 0 ? null : (occurrences.filter((o) => localDay(o.at) > pickedDay.day).sort((a, b) => a.at - b.at)[0] ?? null);
  const nextNote = next ? noteOf(next.note_id) : undefined;
  const nextWhen = next
    ? localDay(next.at) === days[1]!.day
      ? "Tomorrow"
      : new Date(next.at).toLocaleDateString(undefined, { weekday: "long" })
    : "";

  return (
    // `self-start` and no drawn minimum: the box fits what it holds rather than
    // stretching to the checklists' height.
    <section aria-labelledby="home-week" className="flex flex-col self-start">
      <SectionHeading id="home-week" title="This week" meta={weekMeta(days)} />
      <div
        data-home-box="week"
        className="flex flex-col border border-[var(--color-home-card-line)] bg-[var(--color-home-card)]"
        style={{
          marginTop: px(18),
          borderRadius: px(17),
          padding: `${px(22.8)} ${px(24)} ${px(18)}`,
          fontFamily: "var(--font-body)",
        }}
      >
        <div role="group" aria-label="Pick a day" className="grid grid-cols-7">
          {days.map((day) => {
            const dots = grouped.get(day.day) ?? [];
            const selected = day.day === pickedDay.day;
            return (
              <button
                key={day.day}
                type="button"
                aria-pressed={selected}
                aria-label={`${day.weekday} ${day.date}, ${dots.length} ${dots.length === 1 ? "reminder" : "reminders"}`}
                onClick={() => setPicked(day.day)}
                className={`mx-auto flex flex-col items-center border ${
                  selected
                    ? "border-[var(--color-home-day-pick-line)] bg-[var(--color-home-day-pick)]"
                    : "border-transparent hover:bg-[var(--color-home-card-rule)]"
                }`}
                style={{ width: px(72), height: px(122.4), borderRadius: px(14.4), paddingTop: px(14) }}
              >
                <span
                  className={selected ? "text-[var(--color-home-heading)]" : "text-[var(--color-ink-muted)]"}
                  style={{ fontSize: `max(10px, ${px(15)})`, letterSpacing: "0.08em", fontWeight: 500 }}
                >
                  {day.weekday}
                </span>
                <span
                  className="text-[var(--color-home-heading)]"
                  style={{ fontFamily: "var(--font-display)", fontSize: `max(18px, ${px(31)})`, lineHeight: px(38) }}
                >
                  {day.date}
                </span>
                <span aria-hidden="true" className="flex" style={{ gap: px(4.8), marginTop: px(6), height: px(7.2) }}>
                  {dots.slice(0, MAX_DOTS).map((occurrence) => (
                    <span
                      key={`${occurrence.reminder_id}:${occurrence.at}`}
                      className="rounded-full"
                      style={{
                        width: px(7.2),
                        height: px(7.2),
                        background: dotColor(noteOf(occurrence.note_id)),
                      }}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        <div className="border-t border-[var(--color-home-card-rule)]" style={{ marginTop: px(21.6) }} />

        <p
          className="text-[var(--color-ink-muted)]"
          style={{ marginTop: px(18), fontSize: `max(10px, ${px(15)})`, letterSpacing: "0.1em", fontWeight: 500 }}
        >
          {agendaLabel(pickedDay, now)}
        </p>
        <ul
          aria-label={`Reminders on ${agendaLabel(pickedDay, now).toLowerCase()}`}
          style={{ marginTop: px(8) }}
        >
          {agenda.length === 0 ? (
            <li style={{ paddingTop: px(14), fontSize: `max(13px, ${px(18)})`, lineHeight: 1.6 }}>
              <span className="block text-[var(--color-ink-muted)]">
                {pickedDay.day === today ? "Nothing today." : "Nothing that day."}
              </span>
              {next && (
                <button
                  type="button"
                  onClick={() => nextNote && openView(nextNote)}
                  aria-label={`Next: ${nextWhen}, ${clockTime(next.at)}, ${nextNote?.title.trim() || ticketLines(nextNote).title}`}
                  className="text-left text-[var(--color-ink)] transition-colors hover:text-[var(--color-home-heading)]"
                >
                  Next: {nextWhen} · <b style={{ fontWeight: 600 }}>{clockTime(next.at)}</b> ·{" "}
                  {nextNote?.title.trim() || ticketLines(nextNote).title}
                </button>
              )}
            </li>
          ) : (
            agenda.map((occurrence) => {
              const note = noteOf(occurrence.note_id);
              const title = note?.title.trim() || ticketLines(note).title;
              return (
                <li key={`${occurrence.reminder_id}:${occurrence.at}`}>
                  <button
                    type="button"
                    onClick={() => note && openView(note)}
                    className="flex w-full items-center text-left"
                    style={{ height: px(54), fontSize: `max(13px, ${px(19.2)})` }}
                  >
                    <span
                      className="shrink-0 text-[var(--color-home-heading)]"
                      style={{ width: px(133), fontWeight: 700 }}
                    >
                      {clockTime(occurrence.at)}
                    </span>
                    <span
                      aria-hidden="true"
                      className="shrink-0"
                      style={{
                        width: px(10.8),
                        height: px(10.8),
                        borderRadius: px(2.4),
                        marginRight: px(14.4),
                        background: dotColor(note),
                      }}
                    />
                    <span className="min-w-0 truncate text-[var(--color-ink)]">{title}</span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </section>
  );
}

/** A note's paper; a faint clay dot if the note could not be read. */
function dotColor(note: Note | undefined): string {
  return note ? paperVar(note.color) : "var(--color-ink-faint)";
}
