import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface ConfirmRequest {
  title: string;
  body: string;
  /** The button that does it: "Delete forever", "Empty trash". */
  confirm: string;
  onConfirm: () => void;
}

/**
 * Asks before something that cannot be undone (F1.5 session 2: Delete
 * forever and Empty trash, which have no undo). The note overlays' panel on
 * their scrim; Cancel has the focus, so Enter or Esc straight away does
 * nothing destructive. A click on the scrim cancels.
 */
export default function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!request) return;
    cancel.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Before the page's own Esc (which would leave Select mode).
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [request, onClose]);

  if (!request) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[var(--color-scrim)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="pinlo-confirm-title"
        aria-describedby="pinlo-confirm-body"
        className="flex flex-col border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-home-greeting)]"
        style={{ width: 400, maxWidth: "calc(100vw - 32px)", borderRadius: 13, padding: "22px 22px 18px", gap: 8, boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)" }}
      >
        <h2 id="pinlo-confirm-title" style={{ fontFamily: "var(--font-display)", fontSize: 20, lineHeight: "26px" }}>
          {request.title}
        </h2>
        <p id="pinlo-confirm-body" className="text-[var(--color-ink-muted)]" style={{ fontSize: 15, lineHeight: "21px" }}>
          {request.body}
        </p>
        <div className="flex justify-end" style={{ gap: 10, marginTop: 14 }}>
          <button
            ref={cancel}
            type="button"
            onClick={onClose}
            className="border border-[var(--color-overlay-line)] font-semibold hover:bg-[var(--color-overlay-button)]"
            style={{ height: 36, padding: "0 16px", borderRadius: 8, fontSize: 15 }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              request.onConfirm();
            }}
            className="bg-[var(--color-danger)] font-semibold text-[var(--color-danger-ink)] hover:brightness-95"
            style={{ height: 36, padding: "0 16px", borderRadius: 8, fontSize: 15 }}
          >
            {request.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
