/**
 * The keys of Home's composer, the one quick writing surface left (the
 * Drawer's quick paper was retired in F1.8). After a demo
 * a plain Enter that saved felt odd, so Enter now writes and moves on, and
 * the chords finish:
 *
 *   Enter           title → body; a new line in the body
 *   Ctrl+Enter      save the note as it is (title or body)
 *   Shift+Enter     open the full New note form with what was written
 *   Tab             title → body
 *   Shift+Tab       body → title
 *
 * (Until 2026-12-17: Enter saved, Ctrl+Enter opened the form, Shift+Enter
 * was the body's new line.)
 *
 * Anything else is left to the field (typing, and Tab / Shift+Tab out of the
 * paper in the other directions, so the gear stays reachable).
 */
export type PaperKeyAction = "save" | "expand" | "to-body" | "to-title" | null;

export interface PaperKey {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export function paperKeyAction(event: PaperKey, field: "title" | "body"): PaperKeyAction {
  if (event.altKey) return null;
  if (event.key === "Enter") {
    if (event.ctrlKey || event.metaKey) return "save";
    if (event.shiftKey) return "expand";
    // The body's Enter is the textarea's own: a new line.
    return field === "title" ? "to-body" : null;
  }
  if (event.key === "Tab" && !event.ctrlKey && !event.metaKey) {
    if (field === "title" && !event.shiftKey) return "to-body";
    if (field === "body" && event.shiftKey) return "to-title";
  }
  return null;
}
