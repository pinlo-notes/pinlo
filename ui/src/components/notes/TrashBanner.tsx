import { TRASH_RETENTION_DAYS } from "../../lib/notesView";
import { ClockIcon } from "../overlay/icons";

/**
 * Trash's banner, from `References/YourNotes/wide-trash-undo-*.webp`
 * at 1440 wide (image px ÷ 1.389): the content's full width, 58 tall, the
 * clock 16 in and the words 48 in, Empty trash (113 × 33, outlined in the
 * danger colour) 14 from the right. Empty trash asks first: it cannot be
 * undone.
 */
export const BANNER_HEIGHT = 58;

export default function TrashBanner({ count, onEmpty }: { count: number; onEmpty: () => void }) {
  return (
    <div
      data-trash-banner
      className="flex items-center border border-[var(--color-home-panel-line)] bg-[var(--color-surface)]"
      style={{ minHeight: BANNER_HEIGHT, borderRadius: 10, padding: "8px 14px 8px 16px", gap: 14, marginBottom: 14 }}
    >
      <ClockIcon size={19} className="shrink-0 text-[var(--color-ink-muted)]" />
      <p className="min-w-0 flex-1" style={{ fontSize: 15 }}>
        Notes in Trash are deleted for good {TRASH_RETENTION_DAYS} days after you trash them.
      </p>
      <button
        type="button"
        onClick={onEmpty}
        disabled={count === 0}
        className="shrink-0 border border-[var(--color-danger)] font-semibold text-[var(--color-danger)] transition hover:bg-[var(--color-danger-bg)] disabled:border-[var(--color-home-panel-line)] disabled:text-[var(--color-ink-muted)] disabled:hover:bg-transparent"
        style={{ height: 33, padding: "0 12px", borderRadius: 8, fontSize: 15 }}
      >
        Empty trash
      </button>
    </div>
  );
}
