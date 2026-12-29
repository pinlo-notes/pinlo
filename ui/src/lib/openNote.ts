import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import type { NoteId } from "../types";

/**
 * Opens a note by id in the View overlay — what a click on a square on the
 * desktop does. The note may be newer than this window's list (made
 * in focus mode or a quick paper), so a miss reloads the list once before
 * giving up. Resolves to whether it opened.
 */
export async function openNoteById(id: NoteId, options: { emoji?: boolean; edit?: boolean } = {}): Promise<boolean> {
  const find = () => useNotes.getState().notes.find((note) => note.id === id);
  let note = find();
  if (!note) {
    await useNotes.getState().load();
    note = find();
  }
  if (!note) return false;
  // Set emoji… from a square's menu: the Edit form, at its emoji.
  if (options.emoji) useOverlay.getState().edit(note, { emoji: true });
  // A click on a desktop square's peek: straight into Edit.
  else if (options.edit) useOverlay.getState().edit(note);
  else useOverlay.getState().view(note);
  return true;
}

declare global {
  interface Window {
    /** Set by the shell when it opens this window to show a note. */
    __PINLO_OPEN_NOTE__?: string;
    /** With it: open the note at its emoji field. */
    __PINLO_OPEN_NOTE_EMOJI__?: boolean;
  }
}

/** The note the shell asked for when it created this window, once. */
export function takeLaunchNote(): NoteId | null {
  const id = globalThis.window?.__PINLO_OPEN_NOTE__;
  if (typeof id !== "string" || id === "") return null;
  delete globalThis.window.__PINLO_OPEN_NOTE__;
  return id;
}

/** Whether the shell asked for the launch note's emoji field, once. */
export function takeLaunchEmoji(): boolean {
  const wanted = globalThis.window?.__PINLO_OPEN_NOTE_EMOJI__ === true;
  if (globalThis.window) delete globalThis.window.__PINLO_OPEN_NOTE_EMOJI__;
  return wanted;
}
