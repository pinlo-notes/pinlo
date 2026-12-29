import { useEffect } from "react";
import { create } from "zustand";

import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOnboarding } from "../../store/onboarding";
import { archiveWithUndo, reportFailure, trashWithUndo } from "../../store/undo";
import type { Note } from "../../types";

const RECENT_LIMIT = 12;

/**
 * The row itself, shared: the Minimized sheet and Expanded Home's Recent row
 * are both mounted while Home is expanded, and each used to read it after
 * every change, a card action a third time. Now one read per
 * change of the notes store, whoever asks.
 */
const useRecentRow = create<{ recent: Note[] | null }>(() => ({ recent: null }));

let inFlight: Promise<void> | null = null;
let again = false;
/** The notes-store list the last read was for: a second row asking for the same one is answered by it. */
let readFor: unknown = undefined;

async function readRecent(): Promise<void> {
  let notes: Note[];
  try {
    const host = await platform();
    notes = await host.listNotes({ state: "active", sort: "updated_desc", limit: RECENT_LIMIT });
  } catch (cause) {
    // Said, not an unhandled rejection; the row keeps what it had.
    reportFailure("load your recent notes", cause);
    return;
  }
  useRecentRow.setState({ recent: notes });
  // First-run onboarding is done the moment a real note exists, even
  // if every one of them is later archived or trashed — it is a "how does
  // this work" hint, not a permanently-recurring empty state.
  if (notes.length > 0) useOnboarding.getState().dismiss();
}

/** Reads the row, once for any number of asks at the same time: an ask during a read reads again after it. */
function loadRecent(trigger?: unknown): Promise<void> {
  if (trigger !== undefined) {
    if (trigger === readFor) return inFlight ?? Promise.resolve();
    readFor = trigger;
  }
  if (inFlight) {
    again = true;
    return inFlight;
  }
  inFlight = (async () => {
    do {
      again = false;
      await readRecent();
    } while (again);
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** For tests: forget the shared row. */
export function __resetRecent(): void {
  useRecentRow.setState({ recent: null });
  inFlight = null;
  again = false;
  readFor = undefined;
}

/**
 * Home's Recent notes and the card actions on them — shared by the
 * Minimized sheet and Expanded Home's Recent row, so both show the same
 * notes in the same order.
 */
export function useRecent() {
  const recent = useRecentRow((state) => state.recent);
  const updateNote = useNotes((state) => state.updateNote);

  // Re-read whenever the notes store changes: a note added, edited or ticked
  // in an overlay goes through the store, and the row must show it —
  // before, it kept whatever it read when Home mounted.
  const storeNotes = useNotes((state) => state.notes);

  useEffect(() => {
    void loadRecent(storeNotes);
  }, [storeNotes]);

  /**
   * Runs a card action, then re-reads the row it just changed. Archive and
   * Trash report their own failures (`store/undo`); a pin that fails comes
   * back `null` from the notes store and is said here.
   */
  function act(run: () => Promise<unknown>) {
    void (async () => {
      const before = useNotes.getState().notes;
      try {
        await run();
      } catch (cause) {
        reportFailure("change that note", cause);
      }
      // A change through the store re-reads the row already (the effect
      // above); only one that left the store as it was reads it here.
      if (useNotes.getState().notes === before) await loadRecent();
    })();
  }

  return {
    recent,
    onPin: (note: Note) =>
      act(async () => {
        const pinned = await updateNote({ id: note.id, pinned: !note.pinned });
        if (pinned === null) throw new Error(useNotes.getState().error ?? "unknown error");
      }),
    onArchive: (note: Note) => act(() => archiveWithUndo(note)),
    onTrash: (note: Note) => act(() => trashWithUndo(note)),
  };
}
