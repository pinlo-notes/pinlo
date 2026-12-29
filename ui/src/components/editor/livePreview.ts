import { syntaxTree } from "@codemirror/language";
import type { Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { parseCalloutHead } from "../../lib/callouts";

/**
 * Obsidian-style Live Preview for CodeMirror: Markdown drawn
 * formatted, its marks hidden except where the selection is. Block marks
 * (heading #, quote >) are revealed per line, inline ones (**, ==, `, link
 * brackets and URL, [[ ]]) per element. Task markers become clickable
 * checkboxes, bullets dots, rules lines, callouts tinted boxes.
 *
 * Only decorations: the document is never changed by drawing it, so what is
 * stored is exactly what was typed. The look is in index.css
 * (.pinlo-live-editor).
 */
/** Inline elements drawn formatted, by syntax node → class. */
const INLINE: Record<string, string> = {
  Emphasis: "cm-lp-em",
  StrongEmphasis: "cm-lp-strong",
  Strikethrough: "cm-lp-strike",
  Highlight: "cm-lp-highlight",
  InlineCode: "cm-lp-code",
  Link: "cm-lp-link",
  WikiLink: "cm-lp-wikilink",
  Tag: "cm-lp-tag",
};

/** Marks hidden until the cursor reaches their element. */
const INLINE_MARKS = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark", "CodeMark"]);

const hide = Decoration.replace({});
const dim = Decoration.mark({ class: "cm-lp-syntax" });

class BulletWidget extends WidgetType {
  constructor(readonly level: number) {
    super();
  }
  eq(other: BulletWidget) {
    return other.level === this.level;
  }
  toDOM() {
    const dot = document.createElement("span");
    // Disc, ring, square, then round again — the way nested lists read.
    dot.className = `cm-lp-bullet cm-lp-bullet-${this.level % 3}`;
    dot.setAttribute("aria-hidden", "true");
    return dot;
  }
}

class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: TaskWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.className = "pinlo-paper-check cm-lp-task";
    box.setAttribute("aria-label", this.checked ? "Mark task not done" : "Mark task done");
    box.addEventListener("mousedown", (event) => event.preventDefault());
    box.addEventListener("click", (event) => {
      event.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(box));
      const match = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(line.text);
      if (!match) return;
      const at = line.from + match[1]!.length;
      view.dispatch({
        changes: { from: at, to: at + 1, insert: match[2] === " " ? "x" : " " },
      });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const rule = document.createElement("span");
    rule.className = "cm-lp-hr";
    rule.setAttribute("aria-hidden", "true");
    return rule;
  }
}

class CalloutTitleWidget extends WidgetType {
  constructor(readonly title: string | null) {
    super();
  }
  eq(other: CalloutTitleWidget) {
    return other.title === this.title;
  }
  toDOM() {
    const icon = document.createElement("span");
    icon.className = "cm-lp-callout-icon";
    if (this.title) {
      const text = document.createElement("span");
      text.className = "cm-lp-callout-label";
      text.textContent = this.title;
      const wrap = document.createElement("span");
      wrap.append(icon, text);
      return wrap;
    }
    return icon;
  }
}

export function buildDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const focused = view.hasFocus;
  const ranges = state.selection.ranges;
  const touches = (from: number, to: number) => focused && ranges.some((range) => range.from <= to && range.to >= from);
  const activeLines = new Set<number>();
  if (focused) {
    for (const range of ranges) {
      const first = state.doc.lineAt(range.from).number;
      const last = state.doc.lineAt(range.to).number;
      for (let n = first; n <= last; n += 1) activeLines.add(n);
    }
  }
  const lineActive = (pos: number) => activeLines.has(state.doc.lineAt(pos).number);

  const out: Range<Decoration>[] = [];
  const lineClass = (pos: number, cls: string) =>
    out.push(Decoration.line({ class: cls }).range(state.doc.lineAt(pos).from));

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (ref) => {
        const name = ref.name;
        const node = ref.node;

        const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
        if (heading) {
          lineClass(node.from, `cm-lp-h cm-lp-h${heading[1]}`);
          return;
        }

        if (name === "HeaderMark") {
          if (node.parent?.name.startsWith("Setext")) {
            lineClass(node.from, "cm-lp-setext-rule");
            if (!lineActive(node.from)) out.push(hide.range(node.from, node.to));
            return;
          }
          if (lineActive(node.from)) {
            out.push(dim.range(node.from, node.to));
            return;
          }
          // The "# " together, so the heading text starts at the margin.
          const end = state.sliceDoc(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
          const start =
            node.from > state.doc.lineAt(node.from).from && state.sliceDoc(node.from - 1, node.from) === " "
              ? node.from - 1
              : node.from;
          out.push(hide.range(start, end));
          return;
        }

        const inline = INLINE[name];
        if (inline) {
          out.push(Decoration.mark({ class: inline }).range(node.from, node.to));
          if (name === "Link") linkMarks(node);
          if (name === "WikiLink") wikiMarks(node);
          return;
        }

        if (INLINE_MARKS.has(name)) {
          const parent = node.parent;
          if (parent?.name === "FencedCode") return;
          if (parent && touches(parent.from, parent.to)) out.push(dim.range(node.from, node.to));
          else out.push(hide.range(node.from, node.to));
          return;
        }

        if (name === "Blockquote") {
          quote(node);
          return;
        }
        if (name === "QuoteMark") {
          if (lineActive(node.from)) out.push(dim.range(node.from, node.to));
          else {
            const end = state.sliceDoc(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
            out.push(hide.range(node.from, end));
          }
          return;
        }

        if (name === "ListMark") {
          listMark(node);
          return;
        }

        if (name === "HorizontalRule") {
          if (!lineActive(node.from))
            out.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to));
          return;
        }

        if (name === "FencedCode") {
          const first = state.doc.lineAt(node.from).number;
          const last = state.doc.lineAt(node.to).number;
          for (let n = first; n <= last; n += 1) {
            const edge = n === first ? " cm-lp-codeblock-first" : n === last ? " cm-lp-codeblock-last" : "";
            lineClass(state.doc.line(n).from, `cm-lp-codeblock${edge}`);
          }
          return;
        }
        if (name === "CodeInfo" || (name === "CodeMark" && node.parent?.name === "FencedCode")) {
          out.push(dim.range(node.from, node.to));
          return;
        }
      },
    });
  }

  function linkMarks(node: SyntaxNode) {
    const marks: SyntaxNode[] = [];
    let url = false;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LinkMark") marks.push(child);
      if (child.name === "URL") url = true;
    }
    if (!url || marks.length < 2) return;
    if (touches(node.from, node.to)) {
      for (const mark of marks) out.push(dim.range(mark.from, mark.to));
      return;
    }
    out.push(hide.range(marks[0]!.from, marks[0]!.to));
    out.push(hide.range(marks[1]!.from, node.to));
  }

  function wikiMarks(node: SyntaxNode) {
    const marks: SyntaxNode[] = [];
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "WikiLinkMark") marks.push(child);
    }
    if (touches(node.from, node.to)) {
      for (const mark of marks) out.push(dim.range(mark.from, mark.to));
      return;
    }
    // [[target|alias]] shows only the alias; [[target]] the target.
    if (marks.length === 3) out.push(hide.range(node.from, marks[1]!.to));
    else out.push(hide.range(marks[0]!.from, marks[0]!.to));
    const last = marks[marks.length - 1]!;
    out.push(hide.range(last.from, last.to));
  }

  function quote(node: SyntaxNode) {
    const first = state.doc.lineAt(node.from);
    const last = state.doc.lineAt(node.to);
    const headText = first.text.replace(/^\s*>\s?/, "");
    const callout = parseCalloutHead(headText);
    const base = callout ? `cm-lp-callout cm-lp-callout-${callout.kind}` : "cm-lp-quote";
    for (let n = first.number; n <= last.number; n += 1) {
      const edge = n === first.number ? " cm-lp-block-first" : "";
      const tail = n === last.number ? " cm-lp-block-last" : "";
      const head = callout && n === first.number ? " cm-lp-callout-title" : "";
      lineClass(state.doc.line(n).from, base + edge + tail + head);
    }
    if (!callout || activeLines.has(first.number)) return;
    const marker = /\[![A-Za-z-]+\][+-]?\s*/.exec(first.text);
    if (!marker) return;
    const at = first.from + marker.index;
    const hasTitle = first.text.slice(marker.index + marker[0].length).trim() !== "";
    out.push(
      Decoration.replace({
        widget: new CalloutTitleWidget(hasTitle ? null : callout.title),
      }).range(at, at + marker[0].length),
    );
  }

  function listMark(node: SyntaxNode) {
    const item = node.parent;
    const list = item?.parent;
    // How deep this item sits: one per enclosing list, less its own.
    let level = -1;
    for (let up: SyntaxNode | null = list ?? null; up; up = up.parent) {
      if (up.name === "BulletList" || up.name === "OrderedList") level += 1;
    }
    // A nested item's indent is Markdown's (2 or 3 spaces, whatever the
    // parent's marker needs); drawn, it becomes an even step per level, with
    // the spaces themselves hidden so every level lines up.
    const line = state.doc.lineAt(node.from);
    const leading = state.sliceDoc(line.from, node.from);
    if (level > 0 && leading !== "" && leading.trim() === "") {
      out.push(hide.range(line.from, node.from));
      out.push(Decoration.line({ attributes: { style: `padding-left: ${level * 1.6}em` } }).range(line.from));
    }
    let task: SyntaxNode | null = null;
    for (let child = item?.firstChild ?? null; child; child = child.nextSibling) {
      if (child.name === "Task") task = child;
    }
    const marker = task?.firstChild?.name === "TaskMarker" ? task.firstChild : null;
    if (marker) {
      const checked = /\[[xX]\]/.test(state.sliceDoc(marker.from, marker.to));
      if (checked) out.push(Decoration.mark({ class: "cm-lp-task-done" }).range(marker.to, task!.to));
      if (touches(node.from, marker.to)) {
        out.push(dim.range(node.from, marker.to));
        return;
      }
      out.push(Decoration.replace({ widget: new TaskWidget(checked) }).range(node.from, marker.to));
      return;
    }
    if (list?.name === "BulletList") {
      if (touches(node.from, node.to)) out.push(dim.range(node.from, node.to));
      else out.push(Decoration.replace({ widget: new BulletWidget(Math.max(level, 0)) }).range(node.from, node.to));
      return;
    }
    out.push(Decoration.mark({ class: "cm-lp-ordered" }).range(node.from, node.to));
  }

  return Decoration.set(out, true);
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/**
 * The look lives in index.css (`.pinlo-live-editor`), next to the paper ink
 * variables it reads; this theme only resets what CodeMirror's base theme
 * draws that the paper must not have.
 */
const reset = EditorView.theme({
  "&": { backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "inherit",
    overflow: "visible",
  },
  ".cm-content": { padding: "0", caretColor: "var(--lp-title)" },
  ".cm-line": { padding: "0" },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--lp-title)",
    borderLeftWidth: "1.5px",
  },
});

export const livePreview: Extension = [livePreviewPlugin, reset];
