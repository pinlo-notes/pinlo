import { createContext, useContext, type MutableRefObject } from "react";

import type { NoteKind } from "../types";
import { K_MAX } from "./stage";

/**
 * The New note window as a window of its own.
 *
 * It used to cover the whole screen, blurred and dimmed, with the form in the
 * middle: nothing behind it could be read, so a note couldn't be written from
 * what was on screen, least of all on one screen. Opened from the Drawer's +
 * or Ctrl Shift Alt N outside focus mode, the window is now just the form,
 * moved by its header and resized by its edges, and everything in it scales
 * with the window. Focus mode keeps its own New note over the board.
 *
 * The window is the panel, edge to edge, and Windows draws its shadow, so
 * its edges resize the way any window's do: the cursor changes on the
 * panel's edge and just outside it. (The first cut left a 12 px clear band
 * round the panel for a shadow the page drew; the resize zone sat in that
 * band, away from the panel's corner.)
 *
 * The host builds the window hidden over the work area; the page asks for
 * the size its form wants (`fitNewNote`), and the host centres and shows it.
 * A switch between Simple and Complex keeps the window's top-left corner and
 * moves its right and bottom edges, quickly and smoothly (FloatingFrame).
 */

/**
 * The smallest scale each form is drawn at; the window can't be made smaller
 * than its form there. Below it, text that keeps a legible size (the
 * `max(14px, …)` floors) no longer fits the boxes that keep shrinking:
 * Simple's "Show on desktop" wraps under 0.60, and Complex's Opacity row
 * spills from its column under 0.66 (0.5 broke both;
 * measured with every label, then given a little room).
 */
export const FLOAT_K_MIN: Record<NoteKind, number> = { simple: 0.62, complex: 0.68 };

/**
 * Each form's own size at a scale of 1, in artboard pixels, as NoteForm
 * draws it: the panel's padding and border, the header, the paper (Simple's
 * blank paper and the strip under it; Complex's 699 row) and the footer.
 */
export const FORM_SIZE: Record<NoteKind, { width: number; height: number }> = {
  // The chrome is 230.8 (3.4 border, 23.2 + 22.4 padding, 41.9 header, 16,
  // 14 + 42 strip, 21.9 + 45.4 footer). The blank paper is 543, not its
  // 464.2 minimum: the picture field, the 300 body, the hint and the
  // checklist's Add row, measured live, so that row shows
  // without a scroll when the window opens.
  simple: { width: 806.7, height: 774 },
  // 3.4 border + 18.4/20 padding + 41.9 header + 18.4 + 699 + 20 + 46 footer
  complex: { width: 1222, height: 868 },
};

/** The form's scale in a window this size: as large as fits, never under the floor or over Home's ceiling. */
export function floatScale(kind: NoteKind, width: number, height: number): number {
  const form = FORM_SIZE[kind];
  const k = Math.min(width / form.width, height / form.height);
  return Math.min(K_MAX, Math.max(FLOAT_K_MIN[kind], k));
}

/**
 * What the window asks the host for: its size at scale `k`, and the smallest
 * it may be made; `animate` to get there smoothly (a Simple ⇄ Complex switch).
 */
export interface FloatSize {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  animate?: boolean;
}

export function floatWindowSize(kind: NoteKind, k: number): FloatSize {
  const form = FORM_SIZE[kind];
  const at = (scale: number, n: number) => Math.round(n * scale);
  return {
    width: at(k, form.width),
    height: at(k, form.height),
    minWidth: at(FLOAT_K_MIN[kind], form.width),
    minHeight: at(FLOAT_K_MIN[kind], form.height),
  };
}

/**
 * Set by the New note window when it floats. It holds the form kind the
 * window was last sized for, which outlives the form itself: a Save that
 * left something out reopens the note as Edit, a new NoteForm, in the same
 * window, and that must not size it again.
 */
export const FloatingWindow = createContext<MutableRefObject<NoteKind | null> | null>(null);

export function useFloatingWindow(): MutableRefObject<NoteKind | null> | null {
  return useContext(FloatingWindow);
}
