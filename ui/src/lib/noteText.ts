import type { Note } from "../types";

/**
 * A note as text to paste elsewhere: the title as a
 * heading, the body as written (Markdown), then a Simple note's checklist
 * as task lines.
 */
export function noteAsText(note: Pick<Note, "title" | "body_md" | "checklist" | "kind">): string {
  const parts: string[] = [];
  if (note.title.trim()) parts.push(`# ${note.title.trim()}`);
  if (note.body_md.trim()) parts.push(note.body_md.trim());
  if (note.kind === "simple" && note.checklist.length > 0) {
    parts.push(note.checklist.map((item) => `${"  ".repeat(item.depth ?? 0)}- [${item.done ? "x" : " "}] ${item.text}`).join("\n"));
  }
  return parts.join("\n\n");
}

/** The title a duplicate gets: "Groceries (copy)", "Groceries (copy 2)", … */
export function copyTitle(title: string, taken: readonly string[]): string {
  const base = title.trim() === "" ? "Untitled" : title.trim();
  const names = new Set(taken.map((name) => name.trim().toLowerCase()));
  let candidate = `${base} (copy)`;
  for (let n = 2; names.has(candidate.toLowerCase()); n++) candidate = `${base} (copy ${n})`;
  return candidate;
}
