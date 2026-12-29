import { useUndo } from "../store/undo";
import { CloseIcon } from "./overlay/icons";

export interface UndoAction {
  message: string;
  /** Absent when there is nothing to undo (an export): the toast just says it. */
  undo?: (() => void) | undefined;
  /** A failure: announced as an alert, and it stays until dismissed. */
  error?: boolean;
}

interface UndoToastProps {
  action: UndoAction | null;
  onDismiss: () => void;
  /** Distance from the bottom of its box, px: raised over Select mode's bar while that shows. */
  bottom?: number;
  /** Placed against the window rather than its box, over any overlay (`SharedUndoToast`). */
  fixed?: boolean;
  /**
   * `sheet`: on Minimized Home, at the right of the Recent sheet's heading row,
   * which the mockup leaves empty. At the bottom left it covered the
   * first card, which is where the note just saved appears.
   */
  placement?: "corner" | "sheet";
}

/** The sheet's heading row, from the sheet's top: 44.5 + 40 / 2 (RecentSheet, artboard px). */
const SHEET_ROW_MIDDLE = 64.5;
/** The sheet's height and right padding (RecentSheet, artboard px). */
const SHEET_HEIGHT = 301;
const SHEET_RIGHT = 48.3;

/**
 * The 5 s undo toast, as drawn in
 * `References/YourNotes/wide-trash-undo-*.webp` at 1440 wide (image px ÷
 * 1.389): "Moved “Buy stamps” to Trash · Undo · ✕" in a 52px pill, the
 * shell turned inside out (cream on dark, dark on light), sitting at the
 * bottom-left of the page's content, 20 px up. The timer and the action
 * live in the caller (`YourNotesView`); this is the toast's look and its
 * two controls.
 */
export const TOAST_HEIGHT = 52;
export const TOAST_BOTTOM = 20;

export default function UndoToast({
  action,
  onDismiss,
  bottom = TOAST_BOTTOM,
  fixed = false,
  placement = "corner",
}: UndoToastProps) {
  if (!action) return null;
  const place =
    placement === "sheet"
      ? {
          right: `calc(${SHEET_RIGHT}px * var(--k, 1))`,
          bottom: `calc(${SHEET_HEIGHT - SHEET_ROW_MIDDLE}px * var(--k, 1) - ${TOAST_HEIGHT / 2}px)`,
          maxWidth: "min(60%, calc(100% - 60px))",
        }
      : { left: 30, bottom, maxWidth: "calc(100% - 60px)" };

  return (
    <div
      role={action.error ? "alert" : "status"}
      data-undo-toast
      data-error={action.error || undefined}
      className={`${fixed ? "fixed z-[60]" : "absolute z-40"} flex items-center bg-[var(--color-toast)] text-[var(--color-toast-ink)] motion-safe:animate-[pinlo-rise-in_var(--duration-base)_var(--ease-out)]`}
      style={{
        ...place,
        height: TOAST_HEIGHT,
        borderRadius: 10,
        padding: "0 7px 0 18px",
        gap: 16,
        fontSize: 15,
        boxShadow: "0 18px 40px -18px rgb(0 0 0 / 0.55)",
      }}
    >
      <span className="min-w-0 truncate">{action.message}</span>
      {action.undo && (
      <button
        type="button"
        onClick={() => {
          action.undo?.();
          onDismiss();
        }}
        className="shrink-0 bg-[var(--color-toast-button)] font-semibold transition hover:brightness-95"
        style={{ height: 37, padding: "0 13px", borderRadius: 8 }}
      >
        Undo
      </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex size-9 shrink-0 items-center justify-center rounded-md transition hover:bg-[var(--color-toast-button)]"
      >
        <CloseIcon size={15} />
      </button>
    </div>
  );
}

/** “Buy stamps” for the toast's message: the title in curly quotes, or Untitled. */
export function quoted(note: { title: string }): string {
  return `“${note.title.trim() || "Untitled"}”`;
}

/**
 * The shared Undo toast, for every page but Your Notes, which shows
 * the same one in its own place: bottom left of the window, over any overlay.
 */
export function SharedUndoToast({ placement = "corner" }: { placement?: "corner" | "sheet" }) {
  const action = useUndo((state) => state.action);
  const dismiss = useUndo((state) => state.dismiss);
  return <UndoToast action={action} onDismiss={dismiss} fixed placement={placement} />;
}
