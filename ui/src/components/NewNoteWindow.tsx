import { useEffect, useRef } from "react";

import { FloatingWindow } from "../lib/floatingNote";
import { keepNewNoteDraft, restoreNewNoteDraft } from "../lib/newNoteDraft";
import { openNoteById } from "../lib/openNote";
import { CURRENT_PLATFORM } from "../lib/platform";
import { platform } from "../platform";
import { useCompose } from "../store/compose";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import { usePinSession } from "../store/pin";
import { useReminders } from "../store/reminders";
import { useTags } from "../store/tags";
import type { NoteKind } from "../types";
import NoteOverlay from "./overlay/NoteOverlay";

/**
 * New note from anywhere (Ctrl Shift Alt N; and the Drawer's
 * New note since F1.8 retired the quick paper): the main app's New note form
 * (F1.2's Add overlay, Simple or Complex) in a short-lived window of its own,
 * `index.html?compose=1`, over the screen the pointer is on.
 *
 * Placed where it is made: the host says in the address whether it was made
 * over the desktop (`desktop=1`: Show on desktop starts on) or over an app
 * (`attach`, `label`: the saved note is attached to it). Save, Discard, Esc or
 * a click outside the form close the window. Esc and a click outside keep the
 * draft for the next one (`lib/newNoteDraft`).
 *
 * A new note (`float=1`) floats since 2026-12-21: the window is the form's
 * own size, moved and resized like any window, with nothing blurred behind
 * it, so what is on screen can be read while writing (lib/floatingNote).
 * There is no outside to click; Esc still keeps the draft.
 *
 * With `note=<id>` it shows that note's View instead: a square's note
 * over the desktop, Edit a key away.
 *
 * A separate webview and JS context: the stores load what the form needs
 * themselves.
 */
export default function NewNoteWindow({ params }: { params: URLSearchParams }) {
  const mode = useOverlay((state) => state.mode);
  const opened = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void useTags.getState().load();
    void useReminders.getState().load();
    void usePinSession.getState().refreshHasPin();
    void (async () => {
      // A square's note over the desktop: a click on
      // a square, an open card or a peek, or the menu's Open note, shows its
      // View here, with Edit (E) as in the app; Set emoji… opens Edit at the
      // emoji field. A note that is gone closes the window.
      const noteId = params.get("note");
      if (noteId) {
        const shown = await openNoteById(noteId, {
          emoji: params.get("emoji") === "1",
          // A click on the square's peek: Edit at once.
          edit: params.get("edit") === "1",
        });
        if (cancelled) return;
        if (!shown) {
          void platform().then((host) => host.closeNewNote());
          return;
        }
        opened.current = true;
        return;
      }
      await useCompose.getState().load();
      if (cancelled) return;
      const color = useCompose.getState().color;
      // The draft the last New note window closed with (Esc, a click
      // outside) comes back; else a fresh form. A draft left in
      // the main window's store is not this one's.
      const kept = await restoreNewNoteDraft(color);
      if (cancelled) return;
      const overlay = useOverlay.getState();
      overlay.setAddDraft(null);
      overlay.add(color);
      const draft = kept ?? useOverlay.getState().addDraft;
      // Where it goes follows the window it is saved from: Show on desktop
      // over the desktop, attached over an app (below).
      if (draft) overlay.setAddDraft({ ...draft, on_desktop: params.get("desktop") === "1" });
      const target = params.get("attach");
      const label = params.get("label") || target;
      overlay.setAfterAdd(
        target && label
          ? async (created) =>
              (await useNotes.getState().updateNote({
                id: created.id,
                attach: { platform: CURRENT_PLATFORM, target, label },
              })) !== null
          : null,
        label,
      );
      opened.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, [params]);

  // Every change to the draft is kept, as it is made: Esc and a click outside
  // close this window, and its page with it. Save and Discard
  // empty the draft, which clears what was kept.
  useEffect(() => {
    if (params.get("note")) return undefined;
    return useOverlay.subscribe((state, before) => {
      if (opened.current && state.addDraft !== before.addDraft) keepNewNoteDraft(state.addDraft);
    });
  }, [params]);

  // The form closed (saved, discarded, Esc, a click outside): so does the window.
  useEffect(() => {
    if (opened.current && mode === "none") {
      void platform().then((host) => host.closeNewNote());
    }
  }, [mode]);

  // A New note from the Drawer's + or Ctrl Shift Alt N (`float=1`): a window
  // of its own that can be moved and resized, nothing blurred behind it
  // (lib/floatingNote). A square's note keeps the overlay.
  const sizedForRef = useRef<NoteKind | null>(null);
  if (params.get("float") === "1") {
    return (
      <FloatingWindow.Provider value={sizedForRef}>
        <NoteOverlay />
      </FloatingWindow.Provider>
    );
  }
  return <NoteOverlay />;
}
