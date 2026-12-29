import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { px, useStageScale } from "../../lib/stage";

/**
 * The small panel a reminder card opens — Reschedule… and the Alert
 * settings — drawn in the Alert popover's style from
 * Reminder-states-*.webp: the overlay panel colour, a hairline, generous
 * corners, a soft drop shadow. Sits under the control that opened it (or
 * above, if there is no room), inside the window; Esc or a press outside
 * closes it, and focus goes back to where it came from.
 */
export default function TicketPopover({
  anchor,
  width,
  label,
  onClose,
  children,
}: {
  anchor: DOMRect;
  /** Artboard px. */
  width: number;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const k = useStageScale();
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const placeIt = () => {
      const box = panel.getBoundingClientRect();
      const margin = 12;
      const left = Math.min(Math.max(margin, anchor.left), window.innerWidth - box.width - margin);
      const below = anchor.bottom + 8;
      const top =
        below + box.height <= window.innerHeight - margin
          ? below
          : Math.max(margin, anchor.top - 8 - box.height);
      setPlace({ left, top });
    };
    placeIt();
    // Placed again when it grows (Reschedule's picker opening in it).
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(placeIt);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [anchor, k]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("button, input, select")?.focus();
    // The sound trimmer opens over the Alert popover (in its own
    // portal); its clicks and its Esc are its own, not the popover's.
    const trimmerOpen = () => document.querySelector("[data-sound-trimmer]") !== null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !trimmerOpen()) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (trimmerOpen()) return;
      if (!ref.current?.contains(event.target as Node)) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      className="fixed z-50 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-ink)] shadow-[0_24px_48px_-20px_rgb(0_0_0/0.55)]"
      style={{
        left: place?.left ?? anchor.left,
        top: place?.top ?? anchor.bottom + 8,
        visibility: place ? "visible" : "hidden",
        // Portalled to <body>, outside Home's `--k`: carries its own.
        ["--k" as string]: k,
        maxHeight: "calc(100vh - 24px)",
        overflowY: "auto",
        width: `min(${px(width)}, calc(100vw - 24px))`,
        borderRadius: px(18),
        padding: px(22),
        fontFamily: "var(--font-body)",
      } as CSSProperties}
    >
      {children}
    </div>,
    document.body,
  );
}
