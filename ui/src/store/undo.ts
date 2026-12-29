import { create } from "zustand";

import type { UndoAction } from "../components/UndoToast";
import type { Note } from "../types";
import { useNotes } from "./notes";

/** How long the toast stays (F1.5 s2's 5 s). */
export const UNDO_MS = 5_000;

interface UndoState {
  action: UndoAction | null;
  /** Shows the toast (replacing any before it) for {@link UNDO_MS}. */
  show: (message: string, undo?: () => void) => void;
  /**
   * Says that something failed, in the same place. Unlike
   * `show`, it stays until dismissed or replaced: a failure read too late
   * is a failure not read.
   */
  reportError: (message: string) => void;
  dismiss: () => void;
}

/**
 * The one Undo toast: wherever a note is archived or moved
 * to Trash — Home's cards, Rediscover, View, Edit, a card's menu, Your Notes —
 * the same toast offers to put it back. Each window shows it once: Your
 * Notes in its own place (above Select mode's bar), every other page at the
 * bottom left (`SharedUndoToast`).
 */
export const useUndo = create<UndoState>((set) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    action: null,
    show: (message, undo) => {
      if (timer) clearTimeout(timer);
      set({ action: { message, undo } });
      timer = setTimeout(() => set({ action: null }), UNDO_MS);
    },
    reportError: (message) => {
      if (timer) clearTimeout(timer);
      timer = null;
      set({ action: { message, error: true } });
    },
    dismiss: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      set({ action: null });
    },
  };
});

/** “Buy stamps” in curly quotes, or Untitled. */
function quoted(note: Pick<Note, "title">): string {
  return `“${note.title.trim() || "Untitled"}”`;
}

/**
 * The notes store keeps a write's failure in `error` (and clears it on
 * success); this turns one into the error toast. True when it failed.
 */
function failed(what: string): boolean {
  const error = useNotes.getState().error;
  if (error === null) return false;
  useUndo.getState().reportError(`Couldn’t ${what}: ${error}`);
  return true;
}

/** Says a read or write on a page failed, in the shared toast. */
export function reportFailure(what: string, cause: unknown): void {
  const reason = cause instanceof Error ? cause.message : String(cause);
  useUndo.getState().reportError(`Couldn’t ${what}: ${reason}`);
}

/** Archives `note` and offers to take it out of the archive again. */
export async function archiveWithUndo(note: Pick<Note, "id" | "title">): Promise<void> {
  const notes = useNotes.getState();
  await notes.archiveNote(note.id);
  if (failed(`archive ${quoted(note)}`)) return;
  useUndo.getState().show(`Archived ${quoted(note)}`, () => void useNotes.getState().unarchiveNote(note.id));
}

/** Moves `note` to Trash and offers to restore it. */
export async function trashWithUndo(note: Pick<Note, "id" | "title">): Promise<void> {
  const notes = useNotes.getState();
  await notes.trashNote(note.id);
  if (failed(`move ${quoted(note)} to Trash`)) return;
  useUndo.getState().show(`Moved ${quoted(note)} to Trash`, () => void useNotes.getState().restoreNote(note.id));
}

/**
 * A list typed as a list was saved as a checklist: the
 * toast says so, and Undo puts the lines back as they were typed.
 */
export function offerChecklistUndo(note: Pick<Note, "id">, typedBody: string, count: number): void {
  useUndo
    .getState()
    .show(`Made a checklist of ${count} item${count === 1 ? "" : "s"}`, () =>
      void useNotes.getState().updateNote({ id: note.id, body_md: typedBody, checklist: [] }),
    );
}
