import type { InlineContext, MarkdownConfig } from "@lezer/markdown";
import { tags } from "@lezer/highlight";

/**
 * Obsidian's Markdown additions, as @lezer/markdown extensions.
 *
 * The editor's parser is CodeMirror's Markdown (CommonMark + GFM, which
 * already brings ~~strikethrough~~ and "- [ ]" task lines). For
 * Obsidian's syntax on top, three inline forms are added here:
 *
 *   ==highlight==       Highlight, with HighlightMark on each "=="
 *   [[Note]] [[Note|x]] WikiLink, with WikiLinkMark on the brackets and the
 *                       optional "|alias" separator; WikiLinkTarget is the
 *                       note title
 *   #tag  #nested/tag   Tag (a "#" at the start of a word, followed by at
 *                       least one non-digit tag character — "#1" is not a
 *                       tag in Obsidian and is not one here)
 *
 * The fourth, > [!note] callouts, needs no parser: a callout IS a blockquote
 * whose first line starts with "[!type]", and the live preview and the View
 * renderer both recognise it from that.
 *
 * The note is stored as the Markdown typed — these only teach the parser to
 * see these forms, they never rewrite text.
 */

const EQUALS = 61; // "="
const OPEN_BRACKET = 91; // "["
const HASH = 35; // "#"

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\p{P}\p{S}]/u;

const HighlightDelim = { resolve: "Highlight", mark: "HighlightMark" };

/** ==highlight==, delimited exactly the way GFM delimits ~~strikethrough~~. */
export const Highlight: MarkdownConfig = {
  defineNodes: [
    {
      name: "Highlight",
      style: { "Highlight/...": tags.special(tags.content) },
    },
    { name: "HighlightMark", style: tags.processingInstruction },
  ],
  parseInline: [
    {
      name: "Highlight",
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== EQUALS || cx.char(pos + 1) !== EQUALS || cx.char(pos + 2) === EQUALS) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        const spaceBefore = /\s|^$/.test(before);
        const spaceAfter = /\s|^$/.test(after);
        const punctBefore = PUNCTUATION.test(before);
        const punctAfter = PUNCTUATION.test(after);
        return cx.addDelimiter(
          HighlightDelim,
          pos,
          pos + 2,
          !spaceAfter && (!punctAfter || spaceBefore || punctBefore),
          !spaceBefore && (!punctBefore || spaceAfter || punctAfter),
        );
      },
      after: "Emphasis",
    },
  ],
};

/** [[Note title]] and [[Note title|shown text]]. */
export const WikiLink: MarkdownConfig = {
  defineNodes: [
    { name: "WikiLink", style: tags.link },
    { name: "WikiLinkMark", style: tags.processingInstruction },
    { name: "WikiLinkTarget", style: tags.link },
  ],
  parseInline: [
    {
      name: "WikiLink",
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== OPEN_BRACKET || cx.char(pos + 1) !== OPEN_BRACKET) return -1;
        const rest = cx.slice(pos + 2, cx.end);
        const close = rest.indexOf("]]");
        if (close <= 0) return -1;
        const inner = rest.slice(0, close);
        if (/[[\]\n]/.test(inner) || inner.trim() === "") return -1;
        const start = pos;
        const end = pos + 2 + close + 2;
        const bar = inner.indexOf("|");
        const targetEnd = pos + 2 + (bar < 0 ? inner.length : bar);
        const children = [cx.elt("WikiLinkMark", start, start + 2), cx.elt("WikiLinkTarget", start + 2, targetEnd)];
        if (bar >= 0) children.push(cx.elt("WikiLinkMark", targetEnd, targetEnd + 1));
        children.push(cx.elt("WikiLinkMark", end - 2, end));
        return cx.addElement(cx.elt("WikiLink", start, end, children));
      },
      before: "Link",
    },
  ],
};

const TAG_CHAR = /[\p{L}\p{N}_\-/]/u;

/** #tag and #nested/tag. */
export const Tag: MarkdownConfig = {
  defineNodes: [{ name: "Tag", style: tags.labelName }],
  parseInline: [
    {
      name: "Tag",
      parse(cx: InlineContext, next: number, pos: number) {
        if (next !== HASH) return -1;
        const before = cx.slice(pos - 1, pos);
        if (before !== "" && !/\s/.test(before)) return -1;
        let end = pos + 1;
        while (end < cx.end && TAG_CHAR.test(cx.slice(end, end + 1))) end += 1;
        const body = cx.slice(pos + 1, end);
        if (body === "" || /^[\d/]+$/.test(body)) return -1;
        return cx.addElement(cx.elt("Tag", pos, end));
      },
    },
  ],
};

export const obsidianExtensions: MarkdownConfig[] = [Highlight, WikiLink, Tag];
