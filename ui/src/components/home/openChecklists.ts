import { complexBody, depthOf } from "../../lib/checklist";
import { taskLines, toggleTaskLine } from "../../lib/markdown";
import type { Note, NotePatch } from "../../types";
import { plainText } from "./reminderView";

/**
 * What Expanded Home's "Open checklist items" shows, worked out from
 * the notes. Pure, so the grouping, nesting and tick write-back are tested
 * without a DOM.
 *
 * A Simple note's checklist is its `checklist`; a Complex note's is its
 * Markdown `- [ ]` lines — found by the parser that draws them, so the
 * line numbers are the ones `toggleTaskLine` flips.
 */

/** How many notes get a card. */
export const MAX_CARDS = 4;
/** How many items a card lists before "+N more". */
export const MAX_ITEMS = 3;

export type ItemRef = { kind: "item"; id: string } | { kind: "line"; line: number };

export interface OpenItem {
  /** Stable for the life of the note's text: the item id, or the source line. */
  key: string;
  ref: ItemRef;
  text: string;
  depth: number;
  done: boolean;
}

export interface OpenChecklist {
  note: Note;
  /** The items the card lists, in note order, at most `MAX_ITEMS`. */
  items: OpenItem[];
  /** Unticked items in the whole note. */
  left: number;
  /** Open items the card had no room for — "+N more". */
  more: number;
}

/** Every checklist item of a note, in order, whatever its state. */
export function noteItems(note: Note): OpenItem[] {
  if (note.kind === "simple") {
    return note.checklist.map((item) => ({
      key: `${note.id}:${item.id}`,
      ref: { kind: "item", id: item.id },
      text: item.text,
      depth: depthOf(item),
      done: item.done,
    }));
  }
  return taskLines(complexBody(note)).map((task) => ({
    key: `${note.id}:L${task.line}`,
    ref: { kind: "line", line: task.line },
    text: plainText(task.text),
    depth: task.depth,
    done: task.done,
  }));
}

/**
 * The cards: notes with something left to tick, most recently edited first,
 * at most `MAX_CARDS`. A card lists its open items, plus any in `keep` (ticked
 * here a moment ago, so a slip of the mouse can be unticked), plus the
 * parents of whatever it lists so the nesting still reads.
 */
export function buildOpenChecklists(
  notes: Note[],
  keep: ReadonlySet<string> = new Set(),
): { cards: OpenChecklist[]; left: number; notes: number } {
  const all: OpenChecklist[] = [];
  let left = 0;
  for (const note of [...notes].sort((a, b) => b.updated_at - a.updated_at)) {
    const items = noteItems(note);
    const open = items.filter((item) => !item.done).length;
    const shown = items.some((item) => !item.done || keep.has(item.key));
    if (!shown) continue;
    left += open;

    const wanted = items.map((item) => !item.done || keep.has(item.key));
    // Pull in each wanted item's ancestors, walking up from it.
    for (let i = 0; i < items.length; i += 1) {
      if (!wanted[i]) continue;
      let depth = items[i]!.depth;
      for (let j = i - 1; j >= 0 && depth > 0; j -= 1) {
        if (items[j]!.depth < depth) {
          wanted[j] = true;
          depth = items[j]!.depth;
        }
      }
    }
    const listed = items.filter((_, i) => wanted[i]);
    const visible = listed.slice(0, MAX_ITEMS);
    all.push({
      note,
      items: visible,
      left: open,
      more: listed.slice(MAX_ITEMS).filter((item) => !item.done).length,
    });
  }
  return { cards: all.slice(0, MAX_CARDS), left, notes: all.length };
}

/** The write a tick makes: the item flipped in the note it came from. */
export function tickPatch(note: Note, ref: ItemRef): NotePatch {
  if (ref.kind === "item") {
    return {
      id: note.id,
      checklist: note.checklist.map((item) => (item.id === ref.id ? { ...item, done: !item.done } : item)),
    };
  }
  // A Complex note's legacy checklist (pre-F1.2) is folded into the body as
  // task lines, the same write the View overlay makes on a tick.
  return { id: note.id, body_md: toggleTaskLine(complexBody(note), ref.line), checklist: [] };
}


/** "8 left across 4 notes". */
export function checklistMeta(left: number, notes: number): string {
  if (left === 0) return "Nothing left";
  return `${left} left across ${notes} ${notes === 1 ? "note" : "notes"}`;
}
