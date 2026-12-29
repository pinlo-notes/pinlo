import { copyTitle, noteAsText } from "../lib/noteText";
import { newItem } from "../lib/checklist";
import { platform } from "../platform";
import type { Note } from "../types";
import { useNotes } from "./notes";
import { useUndo } from "./undo";

/**
 * Duplicate: a new note with the same paper, kind, body,
 * checklist, tags and app attachment, titled "… (copy)". Not copied: its
 * reminder, its pin and Show on desktop (a copy should not suddenly float
 * or ring). Undo deletes the copy.
 */
export async function duplicateNote(note: Note): Promise<Note | null> {
  const store = useNotes.getState();
  const host = await platform();
  const created = await store.createNote({
    kind: note.kind,
    title: copyTitle(note.title, store.notes.map((n) => n.title)),
    body_md: note.body_md,
    checklist: note.checklist.map((item) => ({ ...newItem(item.text), done: item.done, ...(item.depth ? { depth: item.depth } : {}) })),
    color: note.color,
    opacity: note.opacity,
    on_desktop: false,
  });
  if (!created) return null;
  const tags = await host.tagsForNote(note.id);
  if (tags.length > 0) {
    await host.setNoteTags(created.id, tags.map((tag) => tag.id));
    await useNotes.getState().refreshNoteTags();
  }
  if (note.attached_target && note.attached_platform) {
    await useNotes.getState().attachNote(created.id, {
      platform: note.attached_platform,
      target: note.attached_target,
      label: note.attached_label ?? "",
    });
  }
  useUndo.getState().show(`Duplicated as “${created.title}”`, () => void useNotes.getState().deleteNote(created.id));
  return created;
}

/** Copy as text: the note on the clipboard, as Markdown. */
export async function copyNoteText(note: Note): Promise<void> {
  const text = noteAsText(note);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // A webview without the async clipboard: the old way.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  useUndo.getState().show(`Copied “${note.title.trim() || "Untitled"}” as text`);
}
