/**
 * Obsidian callouts (`> [!note] Title`), shared by the Live Preview editor and
 * the View renderer. Kept free of any editor import so the eager View chunk
 * can use it without pulling in the lazy editor.
 */

/** The callout types Obsidian ships, with the accent each is drawn in. */
export const CALLOUTS: Record<string, string> = {
  note: "note",
  info: "note",
  todo: "note",
  abstract: "note",
  summary: "note",
  tip: "tip",
  hint: "tip",
  important: "tip",
  success: "success",
  check: "success",
  done: "success",
  question: "question",
  help: "question",
  faq: "question",
  warning: "warning",
  caution: "warning",
  attention: "warning",
  failure: "danger",
  fail: "danger",
  missing: "danger",
  danger: "danger",
  error: "danger",
  bug: "danger",
  example: "example",
  quote: "quote",
  cite: "quote",
};

/** "[!warning] Title" at the start of a blockquote's first line → its type and title. */
export function parseCalloutHead(text: string): { type: string; kind: string; title: string } | null {
  const match = /^\[!([A-Za-z-]+)\][+-]?\s*(.*)$/.exec(text.trim());
  if (!match) return null;
  const type = match[1]!.toLowerCase();
  const title = match[2]!.trim() || type.charAt(0).toUpperCase() + type.slice(1);
  return { type, kind: CALLOUTS[type] ?? "note", title };
}
