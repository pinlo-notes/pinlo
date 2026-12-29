import MarkdownIt from "markdown-it";
import type StateCore from "markdown-it/lib/rules_core/state_core.mjs";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import type Token from "markdown-it/lib/token.mjs";

import { parseCalloutHead } from "./callouts";

/**
 * Read-only Markdown rendering, for the View overlay.
 *
 * `html: false` is the safety property: raw HTML in a note is shown as text,
 * never parsed, so a note cannot inject markup into the app. markdown-it's own
 * `validateLink` already refuses `javascript:`/`vbscript:`/`file:` URLs. The
 * only HTML this file adds itself is built from escaped strings below. What
 * comes out is therefore safe to hand to `dangerouslySetInnerHTML`, which is
 * the only way this function's output is used.
 *
 * Obsidian's extras render here too, so the View overlay and the Live Preview
 * editor (components/RichEditor.tsx) agree about a note: ==highlight==,
 * `- [ ]` task lines, `> [!note]` callouts, [[wiki links]] and #tags.
 */
const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  typographer: false,
});

// Every link opens outside the app window rather than navigating it.
const defaultLinkOpen =
  md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!;
  token.attrSet("target", "_blank");
  token.attrSet("rel", "noreferrer noopener");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const escape = md.utils.escapeHtml;

/** ==highlight== → <mark>, with its inside parsed as ordinary inline Markdown. */
function highlight(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x3d || state.src.charCodeAt(start + 1) !== 0x3d) return false;
  const end = state.src.indexOf("==", start + 2);
  if (end < 0 || end + 2 > state.posMax) return false;
  const inner = state.src.slice(start + 2, end);
  if (inner === "" || /^\s|\s$/.test(inner) || inner.includes("\n")) return false;
  if (!silent) {
    state.push("mark_open", "mark", 1);
    const max = state.posMax;
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = max;
    state.push("mark_close", "mark", -1);
  }
  state.pos = end + 2;
  return true;
}

/** [[Note]] / [[Note|shown text]] → a link the View overlay resolves by title. */
function wikiLink(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (!state.src.startsWith("[[", start)) return false;
  const end = state.src.indexOf("]]", start + 2);
  if (end < 0 || end + 2 > state.posMax) return false;
  const inner = state.src.slice(start + 2, end);
  if (inner.trim() === "" || /[[\]\n]/.test(inner)) return false;
  if (!silent) {
    const bar = inner.indexOf("|");
    const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
    const shown = (bar < 0 ? inner : inner.slice(bar + 1)).trim() || target;
    const token = state.push("wikilink", "", 0);
    token.meta = { target, shown };
  }
  state.pos = end + 2;
  return true;
}
md.renderer.rules.wikilink = (tokens, idx) => {
  const { target, shown } = tokens[idx]!.meta as {
    target: string;
    shown: string;
  };
  return `<a href="#" class="pinlo-wikilink" data-note-title="${escape(target)}">${escape(shown)}</a>`;
};

const TAG = /^#([\p{L}\p{N}_\-/]+)/u;

/** #tag at the start of a word → a tag chip. "#1" is not a tag, as in Obsidian. */
function tag(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x23) return false;
  if (start > 0 && !/\s/.test(state.src[start - 1]!)) return false;
  const match = TAG.exec(state.src.slice(start, state.posMax));
  if (!match || /^[\d/]+$/.test(match[1]!)) return false;
  if (!silent) state.push("tag", "", 0).content = match[0];
  state.pos = start + match[0].length;
  return true;
}
md.renderer.rules.tag = (tokens, idx) => `<span class="pinlo-tag">${escape(tokens[idx]!.content)}</span>`;

/** #E8924A / #FFF → the code with a swatch of its colour, before #tag sees it. */
function hexColor(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x23) return false;
  if (start > 0 && /[\w&#/]/.test(state.src[start - 1]!)) return false;
  const match = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])/.exec(state.src.slice(start, state.posMax));
  if (!match) return false;
  if (!silent) state.push("hexcolor", "", 0).content = match[0];
  state.pos = start + match[0].length;
  return true;
}
md.renderer.rules.hexcolor = (tokens, idx) => {
  const hex = escape(tokens[idx]!.content);
  return `<span class="pinlo-hex"><span aria-hidden="true" class="pinlo-swatch" style="background:${hex}"></span>${hex}</span>`;
};

md.inline.ruler.before("emphasis", "highlight", highlight);
md.inline.ruler.before("link", "wikilink", wikiLink);
md.inline.ruler.before("emphasis", "hexcolor", hexColor);
md.inline.ruler.push("tag", tag);

/** "- [ ] thing" / "- [x] thing" → a checkbox in front of the item. */
function tasks(state: StateCore) {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i += 1) {
    const inline = tokens[i]!;
    if (
      inline.type !== "inline" ||
      tokens[i - 1]!.type !== "paragraph_open" ||
      tokens[i - 2]!.type !== "list_item_open"
    )
      continue;
    const match = /^\[([ xX])\] /.exec(inline.content);
    const first = inline.children?.[0];
    if (!match || !first || first.type !== "text" || !first.content.startsWith(match[0])) continue;
    const done = match[1] !== " ";
    first.content = first.content.slice(match[0].length);
    // Interactive (the View overlay): the box carries its source line, so a
    // click can flip exactly that "[ ]" in the note. Elsewhere it is a picture.
    const line = (state.env as RenderEnv).interactive ? inline.map?.[0] : undefined;
    const box = new state.Token("html_inline", "", 0);
    box.content = `<input type="checkbox" class="pinlo-paper-check pinlo-task"${
      line === undefined ? " disabled tabindex=\"-1\"" : ` data-task-line="${line}"`
    }${done ? " checked" : ""} aria-label="${done ? "Done" : "Not done"}"> `;
    // The item's own text in a span of its own, so a done item is struck
    // through without striking the items nested under it.
    const open = new state.Token("html_inline", "", 0);
    open.content = `<span class="pinlo-task-text${done ? " pinlo-task-done" : ""}">`;
    const close = new state.Token("html_inline", "", 0);
    close.content = "</span>";
    inline.children!.unshift(box, open);
    inline.children!.push(close);
    tokens[i - 2]!.attrJoin("class", "pinlo-task-item");
  }
}

/** A blockquote whose first line is "[!type] Title" → a callout box. */
function callouts(state: StateCore) {
  const tokens = state.tokens;
  for (let i = 0; i + 2 < tokens.length; i += 1) {
    const open = tokens[i]!;
    const inline = tokens[i + 2]!;
    if (open.type !== "blockquote_open" || tokens[i + 1]!.type !== "paragraph_open" || inline.type !== "inline")
      continue;
    const firstLine = inline.content.split("\n")[0] ?? "";
    const head = parseCalloutHead(firstLine);
    if (!head) continue;
    open.attrJoin("class", `pinlo-callout pinlo-callout-${head.kind}`);
    open.attrSet("data-callout", head.type);

    const title = new state.Token("html_block", "", 0);
    title.content = `<div class="pinlo-callout-title"><span class="pinlo-callout-icon" aria-hidden="true"></span>${escape(
      head.title,
    )}</div>\n`;
    tokens.splice(i + 1, 0, title);

    // Drop the head line from the paragraph; what follows it is the body.
    const children = inline.children ?? [];
    const cut = children.findIndex((child: Token) => child.type === "softbreak" || child.type === "hardbreak");
    inline.children = cut < 0 ? [] : children.slice(cut + 1);
  }
}

md.core.ruler.after("inline", "pinlo-tasks", tasks);
md.core.ruler.after("pinlo-tasks", "pinlo-callouts", callouts);

interface RenderEnv {
  /** Task checkboxes are live and carry their source line (data-task-line). */
  interactive?: boolean;
}

export function renderMarkdown(source: string, options: RenderEnv = {}): string {
  return md.render(source, { ...options });
}

const TASK_MARK = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/;

/** Flips the "[ ]" / "[x]" on one source line of a body, if that line is a task. */
export function toggleTaskLine(body: string, line: number): string {
  const lines = body.split("\n");
  const text = lines[line];
  const match = text === undefined ? null : TASK_MARK.exec(text);
  if (!text || !match) return body;
  const at = match[1]!.length;
  lines[line] = text.slice(0, at) + (match[2] === " " ? "x" : " ") + text.slice(at + 1);
  return lines.join("\n");
}

/** One `- [ ]` line of a body, as the View overlay renders it. */
export interface TaskLine {
  /** Source line — what `toggleTaskLine` takes. */
  line: number;
  /** List nesting, 0 = top level. */
  depth: number;
  done: boolean;
  /** The item's first line, still Markdown. */
  text: string;
}

/**
 * The task lines of a body, found by the same parser that draws them (so a
 * `- [ ]` inside a code block is not a task here either), each with its
 * source line and nesting (Open checklist items).
 */
export function taskLines(body: string): TaskLine[] {
  const tokens = md.parse(body, {});
  const found: TaskLine[] = [];
  let depth = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.type === "bullet_list_open" || token.type === "ordered_list_open") depth += 1;
    else if (token.type === "bullet_list_close" || token.type === "ordered_list_close") depth -= 1;
    else if (
      token.type === "inline" &&
      token.map &&
      tokens[i - 1]?.type === "paragraph_open" &&
      tokens[i - 2]?.type === "list_item_open"
    ) {
      const match = /^\[([ xX])\] /.exec(token.content);
      if (!match) continue;
      found.push({
        line: token.map[0],
        depth: Math.max(0, depth),
        done: match[1] !== " ",
        text: token.content.slice(match[0].length).split("\n")[0]!,
      });
    }
  }
  return found;
}

/** The tasks in a body, for "3 of 5 done". */
export function countTasks(body: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const line of body.split("\n")) {
    const match = TASK_MARK.exec(line);
    if (!match) continue;
    total += 1;
    if (match[2] !== " ") done += 1;
  }
  return { done, total };
}
