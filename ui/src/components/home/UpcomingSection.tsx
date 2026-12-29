import { Fragment, useEffect, useMemo, useState } from "react";

import { px } from "../../lib/stage";
import { platform } from "../../platform";
import { useOverlay } from "../../store/overlay";
import { useReminders } from "../../store/reminders";
import type { Note, Reminder } from "../../types";
import AlertPopover from "./AlertPopover";
import ReminderTicket from "./ReminderTicket";
import ReschedulePopover from "./ReschedulePopover";
import ScrollTrack from "./ScrollTrack";
import SectionHeading from "./SectionHeading";
import { buildTickets } from "./reminderView";

/** How often the countdowns ("in 42 min") refresh while Expanded is open. */
const TICK_MS = 30_000;

/**
 * "Upcoming Reminders" on Expanded Home: the next seven days, grouped
 * by day ("TODAY · 2") and sorted by time, as one sideways row of tickets
 * with the reference's scroll track. Anything ringing, snoozed or missed is
 * always shown. "See all" opens Your Notes with the Reminders filter.
 */
export default function UpcomingSection({ onSeeAll }: { onSeeAll: () => void }) {
  const upcoming = useReminders((state) => state.upcoming);
  const { dismiss, snoozeFor, ringNow, reschedule } = useReminders.getState();
  const openView = useOverlay((state) => state.view);
  const [now, setNow] = useState(() => Date.now());
  const [notes, setNotes] = useState<Map<string, Note>>(new Map());
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const [rescheduling, setRescheduling] = useState<{ reminder: Reminder; anchor: DOMRect } | null>(null);
  const [alerting, setAlerting] = useState<{ reminder: Reminder; anchor: DOMRect } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // A reminder names its note by id; fetch just those notes.
  const noteIds = useMemo(() => [...new Set(upcoming.map((r) => r.note_id))].sort().join(","), [upcoming]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const host = await platform();
      const ids = noteIds ? noteIds.split(",") : [];
      const found = await Promise.all(ids.map((id) => host.getNote(id).catch(() => null)));
      if (cancelled) return;
      setNotes(new Map(found.filter((n): n is Note => n !== null).map((n) => [n.id, n])));
      setNow(Date.now());
    })();
    return () => {
      cancelled = true;
    };
  }, [noteIds, upcoming]);

  const groups = useMemo(() => buildTickets(upcoming, notes, now), [upcoming, notes, now]);

  return (
    <section aria-labelledby="home-reminders" style={{ marginTop: px(44) }}>
      <SectionHeading
        id="home-reminders"
        title="Upcoming Reminders"
        onSeeAll={onSeeAll}
        seeAllLabel="See all reminders"
      />

      {groups.length === 0 ? (
        <p className="text-[var(--color-ink-muted)]" style={{ marginTop: px(18), fontSize: `max(13px, ${px(17)})` }}>
          Nothing in the next seven days.
        </p>
      ) : (
        <>
          <div
            ref={setRow}
            id="home-reminders-row"
            className="flex overflow-x-auto overflow-y-hidden"
            style={{ marginTop: px(22), gap: px(43), scrollbarWidth: "none", paddingBottom: px(18) }}
          >
            {groups.map((group) => (
              <div key={group.day} role="group" aria-label={`${group.label}, ${group.tickets.length}`} className="flex shrink-0 flex-col">
                <p
                  className="text-[var(--color-ink-muted)] uppercase"
                  style={{
                    fontFamily: "var(--font-body)",
                    fontSize: `max(11px, ${px(14.4)})`,
                    lineHeight: px(18),
                    letterSpacing: "0.12em",
                    fontWeight: 500,
                  }}
                >
                  {group.label} · {group.tickets.length}
                </p>
                <div className="flex" style={{ marginTop: px(13), gap: px(25) }}>
                  {group.tickets.map((ticket) => (
                    <Fragment key={ticket.reminder.id}>
                      <ReminderTicket
                        ticket={ticket}
                        now={now}
                        actions={{
                          onDismiss: () => void dismiss(ticket.reminder.id),
                          onSnooze: () => void snoozeFor(ticket.reminder.id),
                          onRingNow: () => void ringNow(ticket.reminder.id),
                          onReschedule: (anchor) => setRescheduling({ reminder: ticket.reminder, anchor }),
                          onAlert: (anchor) => setAlerting({ reminder: ticket.reminder, anchor }),
                          onOpenNote: () => ticket.note && openView(ticket.note),
                        }}
                      />
                    </Fragment>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: px(3.6) }}>
            <ScrollTrack row={row} label="Upcoming reminders" />
          </div>
        </>
      )}

      {rescheduling && (
        <ReschedulePopover
          anchor={rescheduling.anchor}
          title={notes.get(rescheduling.reminder.note_id)?.title || "Reminder"}
          now={now}
          onPick={(at) => {
            void reschedule(rescheduling.reminder.id, at);
            setRescheduling(null);
          }}
          onClose={() => setRescheduling(null)}
        />
      )}
      {alerting && (
        <AlertPopover
          anchor={alerting.anchor}
          reminder={alerting.reminder}
          note={notes.get(alerting.reminder.note_id)}
          now={now}
          onClose={() => setAlerting(null)}
        />
      )}
    </section>
  );
}
