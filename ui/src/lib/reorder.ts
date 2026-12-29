import type { Note } from "../types";

/**
 * The `sort_index` to give a note dropped at `targetIndex` within `siblings`
 * — the board's current order with the dragged note already removed.
 *
 * Fractional indexing: the new value sits strictly between its new
 * neighbours, so a reorder only ever writes the one note that moved. `Board`
 * persists it with a plain `updateNote({ id, sort_index })`, the same path
 * every other patch already takes.
 */
export function sortIndexForDrop(siblings: Note[], targetIndex: number): number {
  const before = siblings[targetIndex - 1];
  const after = siblings[targetIndex];

  if (before === undefined) {
    return after === undefined ? 0 : after.sort_index - 1;
  }
  if (after === undefined) return before.sort_index + 1;
  return (before.sort_index + after.sort_index) / 2;
}
