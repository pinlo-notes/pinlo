import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

/**
 * The Complex form's toolbar commands. Each writes plain Markdown —
 * the same characters the user could have typed — into the Live Preview
 * editor; nothing here knows about rendering.
 */
export type FormatCommand = "bold" | "italic" | "h1" | "h2" | "bullet" | "numbered" | "task" | "link" | "code";

export function format(view: EditorView, command: FormatCommand) {
  switch (command) {
    case "bold":
      return wrap(view, "**", "**", "bold");
    case "italic":
      return wrap(view, "*", "*", "italic");
    case "code": {
      const { from, to } = view.state.selection.main;
      const text = view.state.sliceDoc(from, to);
      return text.includes("\n") ? wrap(view, "```\n", "\n```", "") : wrap(view, "`", "`", "code");
    }
    case "link":
      return link(view);
    case "h1":
      return linePrefix(view, "# ", /^#{1,6} /);
    case "h2":
      return linePrefix(view, "## ", /^#{1,6} /);
    case "bullet":
      return linePrefix(view, "- ", /^(\s*)([-*+]|\d+[.)]) (\[[ xX]\] )?/);
    case "numbered":
      return linePrefix(view, "1. ", /^(\s*)([-*+]|\d+[.)]) (\[[ xX]\] )?/);
    case "task":
      return linePrefix(view, "- [ ] ", /^(\s*)([-*+]|\d+[.)]) (\[[ xX]\] )?/);
  }
}

/** Wraps each selection in `before`/`after`, or unwraps it when it already is. */
function wrap(view: EditorView, before: string, after: string, filler: string) {
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const outerFrom = range.from - before.length;
      const outerTo = range.to + after.length;
      if (
        outerFrom >= 0 &&
        state.sliceDoc(outerFrom, range.from) === before &&
        state.sliceDoc(range.to, outerTo) === after
      ) {
        return {
          changes: [
            { from: outerFrom, to: range.from },
            { from: range.to, to: outerTo },
          ],
          range: EditorSelection.range(outerFrom, range.to - before.length),
        };
      }
      const inner = range.empty ? filler : state.sliceDoc(range.from, range.to);
      return {
        changes: {
          from: range.from,
          to: range.to,
          insert: before + inner + after,
        },
        range: EditorSelection.range(range.from + before.length, range.from + before.length + inner.length),
      };
    }),
  );
}

function link(view: EditorView) {
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      const text = range.empty ? "link" : state.sliceDoc(range.from, range.to);
      const insert = `[${text}](https://)`;
      const urlFrom = range.from + text.length + 3;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.range(urlFrom, urlFrom + "https://".length),
      };
    }),
  );
}

/**
 * Gives every selected line `prefix` — replacing a different prefix of the
 * same family (`## ` for `# `, `1. ` for `- `) — or takes it off when every
 * line already has exactly it.
 */
function linePrefix(view: EditorView, prefix: string, family: RegExp) {
  const { state } = view;
  const lines = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    const last = state.doc.lineAt(range.to).number;
    for (let n = first; n <= last; n += 1) lines.add(n);
  }
  const all = [...lines].map((n) => state.doc.line(n));
  const removing = all.every((line) => {
    const match = family.exec(line.text);
    return match !== null && match[0].trimStart() === prefix;
  });
  const changes = all.map((line) => {
    const match = family.exec(line.text);
    const indent = match?.[1] ?? "";
    const existing = match ? match[0].length - indent.length : 0;
    const at = line.from + indent.length;
    return { from: at, to: at + existing, insert: removing ? "" : prefix };
  });
  view.dispatch({ changes });
}

// ── Nested lists ──────────────────────────────────────────────
// Tab / Shift+Tab on a list line nest it under the item above or lift it a
// level — by exactly the width Markdown needs ("- " is 2, "1. " is 3), so the
// nesting is real list structure in every renderer, not just whitespace.
// The item's own children move with it.

const LIST_LINE = /^(\s*)([-*+]|\d+[.)])(\s+)/;

function listLine(text: string): { indent: number; content: number } | null {
  const match = LIST_LINE.exec(text);
  if (!match) return null;
  return { indent: match[1]!.length, content: match[1]!.length + match[2]!.length + 1 };
}

function shiftList(view: EditorView, outdent: boolean): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const current = listLine(line.text);
  if (!current) return false;

  // The item above at this level or shallower decides where "one level in" is;
  // the nearest shallower item is the parent to lift back out to.
  let target: number | null = null;
  for (let n = line.number - 1; n >= 1; n -= 1) {
    const text = state.doc.line(n).text;
    if (text.trim() === "") continue;
    const above = listLine(text);
    if (!above) break;
    if (!outdent && above.indent <= current.indent) {
      target = above.content > current.indent ? above.content : null;
      break;
    }
    if (outdent && above.indent < current.indent) {
      target = above.indent;
      break;
    }
  }
  if (outdent && target === null) target = current.indent > 0 ? 0 : null;
  if (target === null || target === current.indent) return true;

  const delta = target - current.indent;
  const changes = [];
  for (let n = line.number; n <= state.doc.lines; n += 1) {
    const each = state.doc.line(n);
    if (n > line.number) {
      if (each.text.trim() === "") break;
      const leading = /^\s*/.exec(each.text)![0].length;
      if (leading <= current.indent) break;
    }
    if (delta > 0) changes.push({ from: each.from, insert: " ".repeat(delta) });
    else changes.push({ from: each.from, to: each.from + Math.min(-delta, /^\s*/.exec(each.text)![0].length) });
  }
  view.dispatch({ changes });
  return true;
}

export const indentListItem = (view: EditorView) => shiftList(view, false);
export const outdentListItem = (view: EditorView) => shiftList(view, true);
