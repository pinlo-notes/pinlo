import { useState } from "react";

import { px } from "../../lib/stage";
import { useReminders } from "../../store/reminders";
import type { AlertSettings, Note, Reminder } from "../../types";
import AlertFields, { saveAlertDefaults } from "./AlertFields";
import { clockTime, dayLabel, ticketTime } from "./reminderView";
import TicketPopover from "./TicketPopover";

/**
 * "Alert", from a card's sound chip, as drawn in
 * Reminder-states-*.webp: the note and its time, the alert controls, "Make
 * this the default" and Done. Nothing is written until Done; Esc or a press
 * outside leaves the reminder as it was.
 */
export default function AlertPopover({
  anchor,
  reminder,
  note,
  now,
  onClose,
}: {
  anchor: DOMRect;
  reminder: Reminder;
  note: Note | undefined;
  now: number;
  onClose: () => void;
}) {
  const setAlert = useReminders((state) => state.setAlert);
  const [draft, setDraft] = useState<AlertSettings>({
    alert: reminder.alert,
    sound: reminder.sound,
    snooze_minutes: reminder.snooze_minutes,
  });
  const [savedDefault, setSavedDefault] = useState(false);
  const at = ticketTime(reminder);
  const day = dayLabel(at, now);
  const when = `${day.charAt(0)}${day.slice(1).toLowerCase()}, ${clockTime(at)}`;

  return (
    <TicketPopover anchor={anchor} width={478} label="Alert" onClose={onClose}>
      <h3 style={{ fontFamily: "var(--font-display)", fontSize: `max(17px, ${px(27)})`, lineHeight: px(34) }}>Alert</h3>
      <p className="truncate text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(17)})`, marginBottom: px(18) }}>
        {note?.title || "Reminder"} · {when}
      </p>

      <AlertFields
        idPrefix={`alert-${reminder.id}`}
        value={draft}
        onChange={(next) => {
          setDraft(next);
          setSavedDefault(false);
        }}
      />

      <div className="flex items-center justify-between" style={{ marginTop: px(24), gap: px(12) }}>
        <button
          type="button"
          onClick={() => {
            void saveAlertDefaults(draft).then(() => setSavedDefault(true));
          }}
          className="text-[var(--color-ink)] underline underline-offset-4"
          style={{ fontSize: `max(12px, ${px(17)})` }}
        >
          {savedDefault ? "Saved as the default" : "Make this the default"}
        </button>
        <button
          type="button"
          onClick={() => {
            void setAlert(reminder.id, draft);
            onClose();
          }}
          className="bg-[var(--color-overlay-primary)] font-semibold text-[var(--color-overlay-primary-ink)]"
          style={{ height: px(48), padding: `0 ${px(26)}`, borderRadius: px(10), fontSize: `max(13px, ${px(18)})` }}
        >
          Done
        </button>
      </div>
    </TicketPopover>
  );
}
