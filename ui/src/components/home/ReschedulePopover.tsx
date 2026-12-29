import { useState } from "react";

import { px } from "../../lib/stage";
import { clockTime, reschedulePicks } from "./reminderView";
import TicketPopover from "./TicketPopover";
import { DateTimeField } from "../DateTimePicker";

/**
 * Reschedule… on a missed card: three quick picks — In 1 hour, This
 * evening (6 PM, not offered after it), Tomorrow 9 AM — and the app's date
 * and time field for anything else.
 */
export default function ReschedulePopover({
  anchor,
  title,
  now,
  onPick,
  onClose,
}: {
  anchor: DOMRect;
  /** The note the reminder belongs to, for the subtitle. */
  title: string;
  now: number;
  onPick: (at: number) => void;
  onClose: () => void;
}) {
  const picks = reschedulePicks(now);
  const [customAt, setCustom] = useState(() => picks[picks.length - 1]!.at);
  const customValid = customAt > now;

  return (
    <TicketPopover anchor={anchor} width={380} label="Reschedule" onClose={onClose}>
      <h3 style={{ fontFamily: "var(--font-display)", fontSize: `max(16px, ${px(24)})`, lineHeight: px(30) }}>
        Reschedule
      </h3>
      <p className="truncate text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(16)})` }}>
        {title}
      </p>

      <ul className="flex flex-col" style={{ marginTop: px(14), gap: px(4) }}>
        {picks.map((pick) => (
          <li key={pick.label}>
            <button
              type="button"
              onClick={() => onPick(pick.at)}
              className="flex w-full items-center justify-between hover:bg-[var(--color-overlay-button)]"
              style={{ padding: `${px(10)} ${px(12)}`, borderRadius: px(10), fontSize: `max(13px, ${px(17.5)})` }}
            >
              <span>{pick.label}</span>
              <span className="text-[var(--color-ink-muted)]">{clockTime(pick.at)}</span>
            </button>
          </li>
        ))}
      </ul>

      <div
        className="flex items-start border-t border-[var(--color-overlay-line)]"
        style={{ marginTop: px(12), paddingTop: px(14), gap: px(10) }}
      >
        <div className="min-w-0 flex-1">
          <DateTimeField label="Date and time" value={customAt} now={now} onChange={setCustom} />
        </div>
        <button
          type="button"
          disabled={!customValid}
          onClick={() => onPick(customAt)}
          className="bg-[var(--color-overlay-primary)] font-semibold text-[var(--color-overlay-primary-ink)] disabled:opacity-50"
          style={{ height: px(40), padding: `0 ${px(18)}`, borderRadius: px(8), fontSize: `max(12px, ${px(16)})` }}
        >
          Set
        </button>
      </div>
    </TicketPopover>
  );
}
