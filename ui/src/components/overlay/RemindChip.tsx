import { useState } from "react";

import { now } from "../../lib/time";
import { reminderTime } from "../../lib/when";
import { px } from "./formParts";
import { BellIcon } from "./icons";
import RemindList from "./RemindList";

/**
 * The Simple form's "Remind me": a chip in the strip under
 * the paper — "Remind me", or the time once one is set — opening the
 * presets above it. Edit writes at once (with Undo); New note keeps it in
 * the draft until Save; the caller decides by `onPick`.
 */
export default function RemindChip({ current, onPick }: { current: number | null; onPick: (at: number | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative shrink-0"
      onKeyDown={(event) => {
        // Esc closes the list, not the form behind it.
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={current !== null ? `Reminder: ${reminderTime(current, now())}. Change` : "Remind me"}
        onClick={() => setOpen((was) => !was)}
        className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
          current !== null
            ? "border-transparent bg-[var(--color-overlay-button)] text-[var(--color-home-greeting)]"
            : "border-dashed border-[var(--color-overlay-line)] text-[var(--color-ink-muted)] hover:text-[var(--color-home-greeting)]"
        }`}
      >
        <BellIcon size={12} />
        <span className="whitespace-nowrap">{current !== null ? reminderTime(current, now()) : "Remind me"}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Remind me"
          className="absolute bottom-full left-0 z-20 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)]"
          style={{ marginBottom: px(8), width: `max(280px, ${px(300)})`, padding: px(8), borderRadius: px(13), boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)" }}
        >
          <RemindList
            current={current}
            onClose={() => setOpen(false)}
            onPick={(at) => {
              setOpen(false);
              onPick(at);
            }}
          />
        </div>
      )}
    </div>
  );
}
