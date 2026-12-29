import { useRef, type ReactNode } from "react";

import { useStageScale } from "../../lib/stage";

interface OverlayBackdropProps {
  onDismiss: () => void;
  label: string;
  children: ReactNode;
}

/**
 * The layer every note overlay sits on: the whole main window, blurred
 * and dimmed behind the overlay, as the references draw it.
 *
 * It carries its own `--k` (lib/stage.ts), so an overlay opened from Your
 * Notes or Settings is sized exactly as one opened from Home. The overlays'
 * measurements come from the original mockups (2560x1600 @2x) scaled by
 * 0.625 — the factor the maintainer's own 1920x1080 Affinity placement of the Simple
 * Add form implies — and then by `k` like everything else on Home.
 *
 * A click on the dimmed area outside the overlay closes it, like Esc — only
 * when the press also began there. A click is dispatched to the common
 * ancestor of where the button went down and where it came up, and the Live
 * Preview editor redraws the line under the pointer on mousedown (the marks
 * appear), detaching the pressed node: the click then lands on this backdrop
 * though it began inside the note.
 */
export default function OverlayBackdrop({ onDismiss, label, children }: OverlayBackdropProps) {
  const k = useStageScale();
  const pressedHere = useRef(false);
  return (
    <div
      role="presentation"
      onPointerDown={(event) => {
        pressedHere.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedHere.current) onDismiss();
        pressedHere.current = false;
      }}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[var(--color-scrim)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      style={{
        ["--k" as string]: k,
        backdropFilter: "blur(calc(9px * var(--k, 1)))",
        padding: "calc(24px * var(--k, 1))",
      }}
      aria-label={label}
    >
      {children}
    </div>
  );
}
