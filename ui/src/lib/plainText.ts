/**
 * Markdown as plain words, for the places that show a note's text as a line
 * rather than rendering it: search snippets, the list view's preview, a
 * reminder ticket's lines (the snippets and the list showed
 * `# The river city A **trading** …` and `==highlighted== [[wiki link]]`).
 */

/** A line of Markdown as plain words: emphasis, highlights, code ticks and link syntax dropped. */
export function plainText(line: string): string {
  return line
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => alias ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|==|~~|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|$|[.,;:!?…])/g, "$1$2")
    .trim();
}

/** The marks a line opens with: a heading, a quote (and a callout's `[!type]`), a task, a bullet, a number. */
const LINE_MARKS = /^\s*(?:#{1,6}\s+|>\s*(?:\[![\w-]+\][+-]?\s*)?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;

/** A table's rule under its heading: `|---|:--:|`, `--- | ---`. */
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$|^\s*\|\s*:?-{3,}:?\s*\|\s*$/;
/** A divider line, `---`, `***` or `___` (also front matter's fences): no words in it. */
const DIVIDER = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
/** A table row, written with its leading pipe (a line that only mentions a | is not one). */
const TABLE_ROW = /^\s*\|.*$/;

/**
 * One line of Markdown as plain words, its own leading marks dropped too. A
 * table row reads as its cells set apart with a dot, and the rule under a
 * table's heading drops out (found in use: Compact showed
 * "| Month | In | Out | |---|---:|").
 */
export function plainLine(line: string): string {
  if (TABLE_RULE.test(line) || DIVIDER.test(line)) return "";
  if (TABLE_ROW.test(line)) {
    return line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map(plainText)
      .filter((cell) => cell !== "")
      .join(" · ");
  }
  return plainText(line.replace(LINE_MARKS, ""));
}

// Private-use characters stand in for the highlight tags while the text is cleaned.
const OPEN = "";
const CLOSE = "";

/**
 * A search snippet (HTML-escaped text whose only markup is `<mark>`, lines
 * kept) as plain words on one line, the highlights kept.
 */
export function plainSnippet(html: string): string {
  const text = html
    .replace(/<mark>/g, OPEN)
    .replace(/<\/mark>/g, CLOSE)
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  const words = text
    .split("\n")
    .map(plainLine)
    .filter((line) => line !== "")
    .join(" ");
  return words
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(new RegExp(OPEN, "g"), "<mark>")
    .replace(new RegExp(CLOSE, "g"), "</mark>");
}
