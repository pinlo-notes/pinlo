/**
 * Checklist list-surgery, kept out of the component.
 *
 * These are the operations the spec asks for — add, reorder, tick, delete —
 * and every one of them is a pure array transform, so they are testable
 * without rendering anything and reusable by the overlay and the mobile shells
 * later. The checklist itself is a plain `Vec<ChecklistItem>` on the note, so
 * there is no domain rule down in the store for these to duplicate: a reorder
 * is a reorder.
 */

import type { ChecklistItem } from "../types";

function newId(): string {
  // `crypto.randomUUID` needs a secure context. The Tauri webview and the
  // https web build both have one; a plain-http preview does not, and losing
  // checklist editing there would be a silly way to fail.
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function newItem(text: string): ChecklistItem {
  return { id: newId(), text, done: false };
}

/** Appends. Blank text is refused — an empty row is never what was wanted. */
export function addItem(items: ChecklistItem[], text: string): ChecklistItem[] {
  if (text.trim() === "") return items;
  return [...items, newItem(text)];
}

export function toggleItem(items: ChecklistItem[], id: string): ChecklistItem[] {
  return items.map((item) => (item.id === id ? { ...item, done: !item.done } : item));
}

export function renameItem(
  items: ChecklistItem[],
  id: string,
  text: string,
): ChecklistItem[] {
  return items.map((item) => (item.id === id ? { ...item, text } : item));
}

export function removeItem(items: ChecklistItem[], id: string): ChecklistItem[] {
  return items.filter((item) => item.id !== id);
}

/**
 * Moves the item at `from` to sit at `to`.
 *
 * Out-of-range indices return the original array by reference rather than a
 * copy, so a no-op drag does not re-render the note or mark it dirty.
 */
export function moveItem(
  items: ChecklistItem[],
  from: number,
  to: number,
): ChecklistItem[] {
  if (from === to) return items;
  if (from < 0 || from >= items.length) return items;
  if (to < 0 || to >= items.length) return items;

  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (!moved) return items;
  next.splice(to, 0, moved);
  return next;
}

/** How many are still unticked — what the card badge shows. */
export function remaining(items: ChecklistItem[]): number {
  return items.reduce((count, item) => (item.done ? count : count + 1), 0);
}

// ── Nesting ───────────────────────────────────────────────────
// A checklist stays a flat array; each item carries a `depth`. An item's
// children are the run of items straight after it that are deeper than it —
// the same shape an indented Markdown list has, and what `depth` round-trips
// to in export. Every operation keeps the one invariant that makes the shape
// readable: an item is at most one level deeper than the item above it.

export const MAX_DEPTH = 6;

export function depthOf(item: ChecklistItem | undefined): number {
  return item?.depth ?? 0;
}

/** Index one past `index`'s last descendant. */
export function subtreeEnd(items: ChecklistItem[], index: number): number {
  const depth = depthOf(items[index]);
  let end = index + 1;
  while (end < items.length && depthOf(items[end]) > depth) end += 1;
  return end;
}

/** Re-establishes "at most one deeper than the item above" from the top down. */
function normalise(items: ChecklistItem[]): ChecklistItem[] {
  let previous = -1;
  let changed = false;
  const next = items.map((item) => {
    const depth = Math.max(0, Math.min(depthOf(item), previous + 1, MAX_DEPTH));
    previous = depth;
    if (depth === depthOf(item)) return item;
    changed = true;
    return { ...item, depth };
  });
  return changed ? next : items;
}

function shift(items: ChecklistItem[], id: string, by: 1 | -1): ChecklistItem[] {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return items;
  const depth = depthOf(items[index]);
  if (by === 1 && (index === 0 || depth >= depthOf(items[index - 1]) + 1 || depth >= MAX_DEPTH)) return items;
  if (by === -1 && depth === 0) return items;
  const end = subtreeEnd(items, index);
  return items.map((item, at) => (at >= index && at < end ? { ...item, depth: depthOf(item) + by } : item));
}

/** Tab: nests the item (and everything under it) under the item above. */
export function indentItem(items: ChecklistItem[], id: string): ChecklistItem[] {
  return shift(items, id, 1);
}

/** Shift+Tab: lifts the item (and everything under it) one level. */
export function outdentItem(items: ChecklistItem[], id: string): ChecklistItem[] {
  return shift(items, id, -1);
}

/**
 * Enter on an item: a new empty item straight below it — its first child
 * when it already has children, otherwise its sibling. Returns the new list
 * and the new item's id, so the caller can move focus there.
 */
export function insertAfter(items: ChecklistItem[], id: string): { items: ChecklistItem[]; id: string } | null {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const hasChildren = subtreeEnd(items, index) > index + 1;
  const created = { ...newItem(""), depth: depthOf(items[index]) + (hasChildren ? 1 : 0) };
  const next = [...items];
  next.splice(index + 1, 0, created);
  return { items: next, id: created.id };
}

/** Appends at a chosen depth, clamped so it can only nest under the last item. */
export function addItemAt(items: ChecklistItem[], text: string, depth: number): ChecklistItem[] {
  if (text.trim() === "") return items;
  const max = items.length === 0 ? 0 : Math.min(depthOf(items[items.length - 1]) + 1, MAX_DEPTH);
  return [...items, { ...newItem(text), depth: Math.max(0, Math.min(depth, max)) }];
}

/** Removes one item; its children move up a level rather than vanishing with it. */
export function removeNested(items: ChecklistItem[], id: string): ChecklistItem[] {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return items;
  const end = subtreeEnd(items, index);
  const next = items.map((item, at) => (at > index && at < end ? { ...item, depth: depthOf(item) - 1 } : item));
  next.splice(index, 1);
  return normalise(next);
}

/**
 * Moves an item, children and all, past its neighbouring sibling (the
 * previous or next item at the same depth, with that sibling's own children).
 * Does nothing at the edge of its parent.
 */
export function moveBlock(items: ChecklistItem[], id: string, direction: -1 | 1): ChecklistItem[] {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return items;
  const depth = depthOf(items[index]);
  const end = subtreeEnd(items, index);
  const block = items.slice(index, end);
  if (direction === -1) {
    let sibling = index - 1;
    while (sibling >= 0 && depthOf(items[sibling]) > depth) sibling -= 1;
    if (sibling < 0 || depthOf(items[sibling]) !== depth) return items;
    return [...items.slice(0, sibling), ...block, ...items.slice(sibling, index), ...items.slice(end)];
  }
  if (end >= items.length || depthOf(items[end]) !== depth) return items;
  const siblingEnd = subtreeEnd(items, end);
  return [...items.slice(0, index), ...items.slice(end, siblingEnd), ...block, ...items.slice(siblingEnd)];
}

// ── Checklist ⇄ Markdown tasks ──────────────────────────────────────────────
// A Complex note's checklist is its Markdown task lines. These
// move a Simple note's checklist into its body and back when the kind changes.

const TASK_LINE = /^((?: {2})*)[-*+] \[([ xX])\] (.*)$/;

/** The checklist as Markdown task lines, two spaces per level. */
export function checklistToMarkdown(items: ChecklistItem[]): string {
  return items
    .map((item) => `${"  ".repeat(depthOf(item))}- [${item.done ? "x" : " "}] ${item.text}`)
    .join("\n");
}

/**
 * Splits a body into its Markdown task lines (as checklist items) and the
 * rest of the text. Only whole runs of task lines are taken, so a task list
 * keeps its order and nesting; everything else stays exactly as written.
 */
export function tasksFromMarkdown(body: string): { items: ChecklistItem[]; rest: string } {
  const items: ChecklistItem[] = [];
  const rest: string[] = [];
  for (const line of body.split("\n")) {
    const match = TASK_LINE.exec(line);
    if (match) {
      items.push({ ...newItem(match[3]!), done: match[2] !== " ", depth: match[1]!.length / 2 });
    } else {
      rest.push(line);
    }
  }
  return { items: normalise(items), rest: rest.join("\n").replace(/\n{3,}/g, "\n\n").trim() };
}

/**
 * A Complex note's Markdown with any checklist it still carries from before
 * F1.2's review (when Complex notes had a separate checklist) appended as
 * task lines — what every surface shows, and what the Edit form saves.
 */
export function complexBody(note: { body_md: string; checklist: ChecklistItem[] }): string {
  if (note.checklist.length === 0) return note.body_md;
  const tasks = checklistToMarkdown(note.checklist);
  return note.body_md.trim() === "" ? tasks : `${note.body_md.replace(/\s+$/, "")}\n\n${tasks}`;
}

/** A line typed as a list item: "- milk", "* milk", "• milk", "[ ] milk", "[x] milk". */
const TYPED_ITEM = /^\s*(?:[-*•]|\[( |x|X)?\])\s+(.*\S)\s*$/;

/**
 * A list typed as a list becomes a checklist: when two or
 * more lines of `body` are list items, they become the checklist (`[x]`
 * ticked) and the other lines stay as the body. `null` when there is no such
 * list — one dash line is more likely a sentence than a list.
 */
export function typedChecklist(body: string): { body: string; checklist: ChecklistItem[] } | null {
  const lines = body.split(/\r?\n/);
  const items: ChecklistItem[] = [];
  const rest: string[] = [];
  for (const line of lines) {
    const match = TYPED_ITEM.exec(line);
    if (match) items.push({ ...newItem(match[2]!), done: (match[1] ?? "").toLowerCase() === "x" });
    else rest.push(line);
  }
  if (items.length < 2) return null;
  return { body: rest.join("\n").trim(), checklist: items };
}
