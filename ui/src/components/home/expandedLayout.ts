/**
 * How Expanded Home's rows fit a window.
 *
 * The rows are drawn for the full-width reference — checklists beside This
 * week, three boxes in row B (the two Coming soon banners under them came
 * out with the free Windows release) — and every box inside them is
 * artboard px × `k`. In a narrow window (`k` held at its floor, the window
 * narrower than the artboard at that scale) the columns were squeezed under
 * the boxes' own drawn widths, and headings, cards and drawings ran into one
 * another. Below the width the rows were drawn for, they stack instead: one
 * box per line, each at least as wide as it was drawn. Nothing changes where
 * the rows fit, which includes every 16:9 or wider window.
 *
 * All widths are artboard px; `k` is the page's stage scale.
 */

/** The panel's side margins (60 each). */
const MARGIN = 60;
const GAP = 36;
/** Row A: checklists 950 and This week 520, one gap. */
const ROW_A = 950 + GAP + 520;
/** Row B: three 480 boxes, two gaps. */
const ROW_B = 3 * 480 + 2 * GAP;
/** Two checklist cards, 465 each, 24 apart. */
const CHECKLIST_PAIR = 2 * 465 + 24;

export interface ExpandedLayout {
  /** Every row one box per line. */
  stacked: boolean;
  /** Checklist cards per line. */
  checklistColumns: 1 | 2;
  /** Content width, in CSS px. */
  content: number;
}

export function expandedLayout(windowWidth: number, k: number): ExpandedLayout {
  const content = windowWidth - 2 * MARGIN * k;
  const stacked = content < Math.max(ROW_A, ROW_B) * k;
  // Side by side the checklist box is its 950 share of row A, which always
  // holds two cards; stacked, it is the whole content width.
  const checklistColumns = !stacked || content >= CHECKLIST_PAIR * k ? 2 : 1;
  return { stacked, checklistColumns, content };
}
