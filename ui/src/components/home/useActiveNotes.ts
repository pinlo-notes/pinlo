import { useMemo } from "react";

import { useNotes } from "../../store/notes";
import type { Note } from "../../types";

/**
 * Every active note, most recently edited first — what Expanded Home's
 * checklists, On the desktop and Rediscover are worked out from.
 *
 * Worked out from the notes store, which already holds every note and is
 * kept current by every change (a tick, a toggle, an archive all go through
 * it). It used to read the whole active list again over IPC after each of
 * them: at 871 notes about 0.2 s of a blocked page per change.
 * The order is the store's `updated_desc`: newest first, then by id.
 * `readable` leaves out locked notes: their words are not shown on a
 * dashboard any more than on a card. A locked note's title still appears
 * where a title is all there is (On the desktop).
 */
export function useActiveNotes(): { all: Note[] | null; readable: Note[] | null } {
  const storeNotes = useNotes((state) => state.notes);
  const all = useMemo(
    () =>
      storeNotes
        .filter((note) => note.archived_at === null && note.trashed_at === null)
        .sort((a, b) => b.updated_at - a.updated_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [storeNotes],
  );
  const readable = useMemo(() => all.filter((note) => !note.locked), [all]);
  return { all, readable };
}
