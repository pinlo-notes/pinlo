import { useEffect, useMemo, useState } from "react";

import type { Section } from "../../lib/notesView";

/** Notes drawn before the first paint: more than a tall window shows. */
export const FIRST_CHUNK = 60;
/**
 * After it, each frame draws twice as many as the last. Each step re-renders
 * the cards already drawn (they are not memoised), so equal steps cost about
 * five times the work in all at a thousand notes, measured; doubling costs
 * about twice, with the longest frame about the same.
 */
export function nextBudget(budget: number): number {
  return budget * 2;
}

/** A section drawn in part: `total` is how many notes it has, for its heading. */
export type ShownSection = Section & { total?: number };

/** A section's heading count: all its notes, drawn yet or not. */
export function sectionCount(section: Section & { total?: number }): number {
  return section.total ?? section.notes.length;
}

/**
 * The sections with at most `budget` notes drawn, counting only open ones. A
 * section the budget has not reached yet is left out until it is.
 */
export function chunkSections(sections: Section[], folded: string[], budget: number): ShownSection[] {
  let left = budget;
  const shown: ShownSection[] = [];
  for (const section of sections) {
    if (folded.includes(section.key)) {
      shown.push(section);
      continue;
    }
    if (left <= 0) break;
    if (section.notes.length <= left) {
      shown.push(section);
      left -= section.notes.length;
    } else {
      shown.push({ ...section, notes: section.notes.slice(0, left), total: section.notes.length });
      left = 0;
    }
  }
  return shown;
}

/**
 * Your Notes at a thousand notes took 0.2–0.7 s of a frozen window to open.
 *  It now draws the first screenful, paints, and adds the rest in
 * doubling chunks, a frame apart. Once all are drawn, a change re-draws them all at once:
 * the budget only grows, so an edit never makes the list's end flicker.
 * `resetKey` (the layout) starts it over, since another layout draws anew.
 */
export function useChunkedSections(sections: Section[], folded: string[], resetKey: string): ShownSection[] {
  const total = useMemo(
    () => sections.reduce((sum, section) => sum + (folded.includes(section.key) ? 0 : section.notes.length), 0),
    [sections, folded],
  );
  const [state, setState] = useState({ key: resetKey, budget: FIRST_CHUNK });
  // A new layout draws from the first chunk again (state adjusted while rendering, not in an effect).
  if (state.key !== resetKey) setState({ key: resetKey, budget: FIRST_CHUNK });
  const budget = state.key === resetKey ? state.budget : FIRST_CHUNK;

  useEffect(() => {
    if (budget >= total) return;
    // After this frame paints: a timeout from inside the frame callback.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setState((now) => ({ ...now, budget: nextBudget(now.budget) })), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [budget, total]);

  return useMemo(() => (budget >= total ? sections : chunkSections(sections, folded, budget)), [sections, folded, budget, total]);
}
