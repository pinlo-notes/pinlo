import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";

import { FLOAT_K_MIN, floatScale, floatWindowSize } from "../../lib/floatingNote";
import { stageScale, useWindowSize } from "../../lib/stage";
import { platform } from "../../platform";
import type { NoteKind } from "../../types";

/** What NoteForm draws the floating form with (`useFloatingFrame`). */
export interface FloatingForm {
  /** The form's scale. */
  k: number;
  /** The kind a switch is on its way to: the switch shows it at once. */
  pending: NoteKind | null;
  /**
   * Switches Simple ⇄ Complex: `apply` changes the form. To Complex, the
   * window grows first and the form changes once it has the room; to Simple,
   * the form changes first and the window then shrinks round it. Either way
   * the scale holds still, so nothing in it zooms while the window moves.
   * `ready`: what the other form needs before it is shown (Complex's
   * editor), waited for alongside the window, a second and a half at most.
   */
  switchKind: (next: NoteKind, apply: () => void, ready?: Promise<unknown>) => void;
}

/**
 * The floating New note window's sizing (lib/floatingNote): the form's scale
 * worked out from the window's size, so the whole form scales as the window
 * is resized; the window sized for the form's kind when it opens; and the
 * Simple ⇄ Complex switch, which keeps the window's top-left corner and moves
 * its right and bottom edges, quickly and smoothly (the
 * window used to keep its centre and jump to the new size). Null outside the
 * floating window (`sizedForRef` null).
 */
export function useFloatingFrame(
  kind: NoteKind | null,
  sizedForRef: MutableRefObject<NoteKind | null> | null,
): FloatingForm | null {
  const [width, height] = useWindowSize();
  const [held, setHeld] = useState<number | null>(null);
  const [pending, setPending] = useState<NoteKind | null>(null);
  const switching = useRef(false);

  // The first time, from the stage scale the full-screen overlay used (the
  // window still covers the work area then), so the form opens the size it
  // always did. A kind that changed some other way than the switch (a note
  // reopened as Edit) gets a plain fit at the scale the window has.
  useEffect(() => {
    if (!sizedForRef || kind === null || switching.current) return;
    const last = sizedForRef.current;
    if (last === kind) return;
    const scale =
      last === null
        ? stageScale(window.innerWidth, window.innerHeight)
        : floatScale(last, window.innerWidth, window.innerHeight);
    sizedForRef.current = kind;
    void platform().then((host) => host.fitNewNote(floatWindowSize(kind, scale)));
  }, [kind, sizedForRef]);

  const switchKind = useCallback(
    (next: NoteKind, apply: () => void, ready?: Promise<unknown>) => {
      const from = sizedForRef?.current ?? null;
      if (!sizedForRef || from === null || next === from) {
        apply();
        return;
      }
      if (switching.current) return;
      switching.current = true;
      const scale = floatScale(from, window.innerWidth, window.innerHeight);
      const size = floatWindowSize(next, Math.max(scale, FLOAT_K_MIN[next]));
      const grows = next === "complex";
      sizedForRef.current = next;
      setHeld(scale);
      setPending(next);
      if (!grows) apply();
      const resized = platform()
        .then((host) => host.fitNewNote({ ...size, animate: !reducedMotion() }))
        .catch(() => undefined)
        .then(settled);
      const needed = ready
        ? Promise.race([ready.catch(() => undefined), new Promise((done) => window.setTimeout(done, 1500))])
        : undefined;
      void Promise.all([resized, needed])
        .then(() => {
          if (grows) apply();
          setPending(null);
          setHeld(null);
          switching.current = false;
        });
    },
    [sizedForRef],
  );

  if (!sizedForRef) return null;
  return { k: held ?? (kind ? floatScale(kind, width, height) : 1), pending, switchKind };
}

/**
 * What the form sits in when the New note window floats: in place of
 * OverlayBackdrop's blurred screen, the window itself, `--k` set for every
 * size inside.
 */
export default function FloatingFrame({ k, children }: { k: number; children: ReactNode }) {
  return (
    <div data-tauri-drag-region data-floating-note className="fixed inset-0 flex" style={{ ["--k" as string]: k }}>
      {children}
    </div>
  );
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/**
 * Resolves once the page has the window's new size: the host has set it, but
 * the page hears of it a frame or two later, and the scale let go of then is
 * worked out from the size the page has.
 */
function settled(): Promise<void> {
  const frame = (go: () => void) =>
    typeof requestAnimationFrame === "function" ? requestAnimationFrame(go) : window.setTimeout(go, 16);
  return new Promise((resolve) => {
    let last = `${window.innerWidth}x${window.innerHeight}`;
    let still = 0;
    let frames = 0;
    const check = () => {
      const now = `${window.innerWidth}x${window.innerHeight}`;
      still = now === last ? still + 1 : 0;
      last = now;
      frames += 1;
      if (still >= 2 || frames >= 12) resolve();
      else frame(check);
    };
    frame(check);
  });
}
