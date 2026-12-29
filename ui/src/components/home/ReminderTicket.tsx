import type { ReactNode } from "react";

import { paperVar } from "../../lib/colors";
import { px } from "../../lib/stage";
import {
  clockTime,
  ringsAgainLabel,
  soundName,
  ticketLines,
  untilLabel,
  type Ticket,
} from "./reminderView";

/**
 * One reminder on Expanded Home — "tickets, not paper": a clay card
 * with a big time and a small paper-coloured tag naming the note it belongs
 * to. Six states, drawn to References/ExpandedHome/Reminder-states-*.webp:
 *
 *   upcoming      sound chip · Dismiss
 *   next up       outlined, "in 42 min" in bold, the sound chip lit
 *   ringing       the only tan card: Ringing now · Snooze N min · Dismiss
 *   snoozed       dashed outline, "Was 6:00 PM · rings again in 8 min" · Ring now
 *   missed        time dimmed, red Missed · Reschedule…
 *   notification  a notification icon where the sound would be
 *
 * Measurements are the states image's px x 0.96 (its cards are 1.25x the
 * Expanded image's, which is 1/1.2 of the artboard), times `--k`.
 */
export interface TicketActions {
  onDismiss: () => void;
  onSnooze: () => void;
  onRingNow: () => void;
  /** Reschedule…: the button's box, for the popover to sit by. */
  onReschedule: (anchor: DOMRect) => void;
  /** The sound chip: opens the Alert popover by the chip. */
  onAlert: (anchor: DOMRect) => void;
  onOpenNote: () => void;
}

export default function ReminderTicket({
  ticket,
  now,
  actions,
}: {
  ticket: Ticket;
  now: number;
  actions: TicketActions;
}) {
  const { reminder, note, state, at } = ticket;
  const ringing = state === "ringing";
  const { title, body } = ticketLines(note);
  const noteName = note?.title || "Untitled";
  const label = `${noteName} reminder, ${clockTime(at)}`;

  const border =
    state === "next"
      ? `max(1px, ${px(1.5)}) solid var(--color-ticket-next-line)`
      : state === "snoozed"
        ? `max(1px, ${px(1.5)}) dashed var(--color-ticket-line)`
        : ringing
          ? "none"
          : `1px solid var(--color-ticket-line)`;

  const tag = (
    <button
      type="button"
      onClick={actions.onOpenNote}
      className={`flex min-w-0 items-center hover:underline ${ringing ? "" : "text-[var(--color-ink-muted)]"}`}
      style={{ gap: px(10) }}
      aria-label={`Open ${noteName}`}
    >
      <span
        aria-hidden="true"
        className="shrink-0"
        style={{
          width: px(12.5),
          height: px(12.5),
          borderRadius: px(2.5),
          background: note ? paperVar(note.color) : "var(--color-line-strong)",
          boxShadow: ringing ? "0 0 0 1px rgb(0 0 0 / 0.12)" : undefined,
        }}
      />
      <span className="truncate">{noteName}</span>
    </button>
  );

  let corner: ReactNode = null;
  if (state === "next" || state === "upcoming" || state === "notification") {
    corner = (
      <span
        className={state === "next" ? "font-bold text-[var(--color-ink)]" : "text-[var(--color-ink-muted)]"}
      >
        {untilLabel(at, now)}
      </span>
    );
  } else if (state === "snoozed") {
    corner = (
      <span className="flex items-center text-[var(--color-ink-muted)]" style={{ gap: px(8) }}>
        <SnoozeIcon />
        Snoozed
      </span>
    );
  } else if (state === "missed") {
    corner = (
      <span className="flex items-center font-medium text-[var(--color-overlay-danger)]" style={{ gap: px(8) }}>
        <MissedIcon />
        Missed
      </span>
    );
  }

  const lineTwo =
    state === "snoozed"
      ? `Was ${clockTime(reminder.fire_at)} · ${ringsAgainLabel(at, now)}`
      : state === "missed"
        ? "Rang while you were away"
        : body;

  return (
    <article
      aria-label={label}
      data-state={state}
      className={`relative flex shrink-0 flex-col ${
        ringing
          ? "bg-[var(--color-ticket-ring)] text-[var(--color-ticket-ring-ink)] shadow-[0_14px_30px_-12px_rgb(0_0_0/0.45)]"
          : "bg-[var(--color-ticket)] text-[var(--color-ink)]"
      }`}
      style={{
        width: px(354),
        height: px(234),
        borderRadius: px(17),
        border,
        padding: `${px(22)} ${px(23)} 0`,
        fontFamily: "var(--font-body)",
      }}
    >
      <div
        className="flex items-center justify-between"
        style={{ gap: px(12), fontSize: `max(12px, ${px(16.3)})`, lineHeight: px(20) }}
      >
        {ringing ? (
          <>
            <span className="flex shrink-0 items-center font-medium" style={{ gap: px(10) }}>
              <BellIcon ringing />
              Ringing now
            </span>
            <span className="min-w-0 opacity-80">{tag}</span>
          </>
        ) : (
          <>
            {tag}
            <span className="shrink-0">{corner}</span>
          </>
        )}
      </div>

      <p
        className={state === "missed" ? "text-[var(--color-ink-muted)]" : ""}
        style={{
          marginTop: px(12),
          fontFamily: "var(--font-display)",
          fontWeight: 400,
          fontSize: `max(22px, ${px(36)})`,
          lineHeight: px(42),
          whiteSpace: "nowrap",
        }}
      >
        {clockTime(at)}
      </p>

      <p
        className="truncate font-semibold"
        style={{ marginTop: px(4), fontSize: `max(13px, ${px(19)})`, lineHeight: px(24) }}
      >
        {title}
      </p>
      <p
        className={`truncate ${ringing ? "opacity-[0.78]" : "text-[var(--color-ink-muted)]"}`}
        style={{ fontSize: `max(12px, ${px(17)})`, lineHeight: px(22) }}
      >
        {lineTwo}
      </p>

      <div className="mt-auto">
        {ringing ? (
          <div className="flex" style={{ gap: px(12), paddingBottom: px(12) }}>
            <TicketButton onClick={actions.onSnooze} grow tone="soft">
              Snooze {reminder.snooze_minutes} min
            </TicketButton>
            <TicketButton onClick={actions.onDismiss} tone="strong">
              Dismiss
            </TicketButton>
          </div>
        ) : (
          <div
            className="flex items-center justify-between border-t border-[var(--color-ticket-line)]"
            style={{ height: px(62), fontSize: `max(12px, ${px(17)})` }}
          >
            {state === "snoozed" ? (
              <TextButton onClick={actions.onRingNow}>Ring now</TextButton>
            ) : state === "missed" ? (
              <TextButton
                strong
                onClick={(event) => actions.onReschedule(event.currentTarget.getBoundingClientRect())}
              >
                Reschedule…
              </TextButton>
            ) : (
              <button
                type="button"
                onClick={(event) => actions.onAlert(event.currentTarget.getBoundingClientRect())}
                aria-label={`Alert: ${reminder.alert === "notification" ? "notification only" : soundName(reminder.sound)}. Change`}
                className={`flex items-center transition-colors hover:text-[var(--color-ink)] ${
                  state === "next"
                    ? "bg-[var(--color-ticket-chip)] text-[var(--color-ink)]"
                    : "text-[var(--color-ink-muted)]"
                }`}
                style={{ gap: px(10), padding: `${px(6)} ${px(10)}`, marginLeft: px(-10), borderRadius: px(8) }}
              >
                {reminder.alert === "notification" ? <NotificationIcon /> : <BellIcon />}
                {reminder.alert === "notification" ? "Notification" : soundName(reminder.sound)}
              </button>
            )}
            <TextButton onClick={actions.onDismiss}>Dismiss</TextButton>
          </div>
        )}
      </div>
    </article>
  );
}

function TextButton({
  onClick,
  strong,
  children,
}: {
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`transition-colors hover:text-[var(--color-home-heading)] ${
        strong ? "font-semibold text-[var(--color-ink)]" : "text-[var(--color-ink)]"
      }`}
      style={{ padding: `${px(6)} 0` }}
    >
      {children}
    </button>
  );
}

function TicketButton({
  onClick,
  tone,
  grow,
  children,
}: {
  onClick: () => void;
  tone: "soft" | "strong";
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`font-semibold transition-[filter] hover:brightness-95 ${grow ? "flex-1" : ""} ${
        tone === "strong"
          ? "bg-[var(--color-ticket-ring-strong)] text-[var(--color-ticket-ring-strong-ink)]"
          : "bg-[var(--color-ticket-ring-button)] text-[var(--color-ticket-ring-ink)]"
      }`}
      style={{
        height: px(44),
        padding: `0 ${px(24)}`,
        borderRadius: px(10),
        fontSize: `max(12px, ${px(17.5)})`,
      }}
    >
      {children}
    </button>
  );
}

const iconStyle = { width: px(19), height: px(19) };

function BellIcon({ ringing }: { ringing?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={iconStyle}>
      <path d="M5 8.5a5 5 0 0 1 10 0c0 4 1.6 5.5 1.6 5.5H3.4S5 12.5 5 8.5zM8.2 16.6a1.9 1.9 0 0 0 3.6 0" />
      {ringing && <path d="M2.2 6.2A8 8 0 0 1 4.6 3M17.8 6.2A8 8 0 0 0 15.4 3" />}
    </svg>
  );
}

function NotificationIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={iconStyle}>
      <rect x="2.5" y="4" width="15" height="11.5" rx="2" />
      <path d="M6 8.3h8M6 11.3h5" />
    </svg>
  );
}

function SnoozeIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ width: px(16), height: px(16) }}>
      <path d="M3 9h5l-5 6h5M11 4h5l-5 5h5" />
    </svg>
  );
}

function MissedIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true" style={{ width: px(17), height: px(17) }}>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 6v4.6M10 13.6v.1" />
    </svg>
  );
}
