/**
 * Which section of a scrolling page is "in view" — Settings' section index
 *  highlights it. Pure, so the rule is tested without a layout engine.
 *
 *   - The current section is the last one whose top has passed a reading line
 *     a third of the way down the view; above the first, the first.
 *   - A page that does not scroll at all lights its first section.
 *   - Scrolled to the very bottom, the last section is current even when its
 *     top never reaches the line (a short last card would otherwise never
 *     light up).
 *   - After a click in the index the page jumps; if the page could not scroll
 *     far enough to bring the clicked section to the line, the clicked one
 *     stays current until the page moves away from where the jump left it.
 */

export interface SectionTop {
  id: string;
  /** The section's top, in the scroller's content coordinates. */
  top: number;
}

export interface ScrollState {
  scrollTop: number;
  /** The scroller's visible height. */
  viewHeight: number;
  /** The scroller's full content height. */
  scrollHeight: number;
}

/** Where a click in the index left the page, and what it asked for. */
export interface Jump {
  id: string;
  scrollTop: number;
}

/** How far down the view the reading line sits. */
export const READING_LINE = 1 / 3;

export function currentSection(sections: readonly SectionTop[], scroll: ScrollState, jump: Jump | null = null): string | null {
  if (sections.length === 0) return null;
  if (jump && Math.abs(scroll.scrollTop - jump.scrollTop) < 2 && sections.some((s) => s.id === jump.id)) {
    return jump.id;
  }
  if (scroll.scrollHeight <= scroll.viewHeight) return sections[0]!.id;
  const atBottom = scroll.scrollTop + scroll.viewHeight >= scroll.scrollHeight - 1;
  if (atBottom && scroll.scrollTop > 0) return sections[sections.length - 1]!.id;
  const line = scroll.scrollTop + scroll.viewHeight * READING_LINE;
  let current = sections[0]!.id;
  for (const section of sections) {
    if (section.top <= line) current = section.id;
  }
  return current;
}
