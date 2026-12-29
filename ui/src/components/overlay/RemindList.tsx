import { useState } from "react";

import { presetTime, remindPresets, remindWhen } from "../../lib/remind";
import { now } from "../../lib/time";
import DateTimePicker from "../DateTimePicker";
import { px } from "./formParts";
import { BellIcon, ChevronLeftIcon, ClockIcon, CloseIcon } from "./icons";

/**
 * "Remind me…": the quick choices — Later today, Tomorrow
 * 9:00 am, Next week — then Pick a date and time…, and Remove reminder when
 * there is one. The same rows in a card's menu (a page of it, like Attach
 * to…), over View's dock and over the Simple form's strip. Choosing calls
 * `onPick` (`null` removes). Sized in the menu's `px()` units.
 *
 * Its keys stay its own: Esc closes it (`onClose`) and no key reaches the
 * window behind (View's arrows and letters, the form's Esc / Ctrl+Enter).
 */
export default function RemindList({
  current,
  onPick,
  onBack,
  onClose,
}: {
  /** The note's reminder time now, if any. */
  current: number | null;
  onPick: (at: number | null) => void;
  /** The ‹ header steps back (the card's menu); without it the header is plain. */
  onBack?: () => void;
  onClose?: () => void;
}) {
  const at = now();
  // Pick a date and time… is a page of its own, with ‹ back here.
  const [picking, setPicking] = useState(false);

  const rowStyle = {
    height: px(42),
    gap: px(14),
    padding: `0 ${px(13)}`,
    borderRadius: px(8),
    fontSize: `max(14px, ${px(16)})`,
  };
  const rowClass =
    "flex w-full items-center whitespace-nowrap text-left text-[var(--color-home-greeting)] outline-none hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)]";
  const iconBox = { display: "flex", width: px(17), height: px(17), flexShrink: 0 };
  const muted = { fontSize: `max(12px, ${px(13.6)})` };
  const rule = <div aria-hidden="true" className="bg-[var(--color-overlay-line)]" style={{ height: 1, margin: `${px(4)} ${px(6)}` }} />;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && picking) {
      event.preventDefault();
      setPicking(false);
    } else if (event.key === "Escape" && onClose && !onBack) {
      event.preventDefault();
      onClose();
    }
    // Not for View's arrows and letters, nor the form's Esc / Ctrl+Enter.
    if (!onBack) event.stopPropagation();
  };

  if (picking) {
    return (
      <div role="group" aria-label="Remind me" onKeyDown={onKeyDown}>
        <DateTimePicker
          value={current ?? at + 60 * 60 * 1000}
          now={at}
          title="Pick a date and time"
          onBack={() => setPicking(false)}
          onSet={onPick}
        />
      </div>
    );
  }

  return (
    <div role="group" aria-label="Remind me" onKeyDown={onKeyDown}>
      {onBack ? (
        <button type="button" role="menuitem" onClick={onBack} className={rowClass} style={rowStyle}>
          <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
            <ChevronLeftIcon size="100%" />
          </span>
          <span className="flex-1 font-semibold">Remind me</span>
        </button>
      ) : (
        <p className="flex items-center font-semibold text-[var(--color-home-greeting)]" style={{ ...rowStyle, height: px(36) }}>
          Remind me
        </p>
      )}
      {rule}
      {remindPresets(at).map((preset) => (
        <button
          key={preset.label}
          type="button"
          role="menuitem"
          onClick={() => onPick(preset.at)}
          className={rowClass}
          style={rowStyle}
        >
          <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
            <BellIcon size="100%" />
          </span>
          <span className="flex-1">{preset.label}</span>
          <span className="text-[var(--color-ink-muted)]" style={muted}>
            {presetTime(preset.at, at)}
          </span>
        </button>
      ))}
      <button
        type="button"
        role="menuitem"
        aria-haspopup="dialog"
        onClick={() => setPicking(true)}
        className={rowClass}
        style={rowStyle}
      >
        <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
          <ClockIcon size="100%" />
        </span>
        <span className="flex-1">Pick a date and time…</span>
      </button>
      {current !== null && (
        <>
          {rule}
          <p className="text-[var(--color-ink-muted)]" style={{ padding: `${px(4)} ${px(13)}`, ...muted }}>
            Now: {remindWhen(current, at)}
          </p>
          <button type="button" role="menuitem" onClick={() => onPick(null)} className={rowClass} style={rowStyle}>
            <span className="text-[var(--color-overlay-icon)]" style={iconBox}>
              <CloseIcon size="100%" />
            </span>
            <span className="flex-1">Remove reminder</span>
          </button>
        </>
      )}
    </div>
  );
}
