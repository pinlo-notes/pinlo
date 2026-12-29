import { useCallback, useEffect, useRef, useState } from "react";
import { typedChecklist } from "../../lib/checklist";
import { offerChecklistUndo } from "../../store/undo";

import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { fieldsOf, isEmptyDraft, useOverlay, type NoteFields } from "../../store/overlay";
import { useReminders } from "../../store/reminders";
import type { Note } from "../../types";

/** How long typing pauses before an Edit form writes the note. */
export const SAVE_DEBOUNCE_MS = 400;

/** How long a failed Edit write waits before it is tried again. */
export const RETRY_MS = 3000;

/** Every open Edit form's flush: writes what it holds if it is not saved yet. */
const waitingWrites = new Set<() => Promise<void>>();

/**
 * Writes every open Edit form's change now, without waiting for its
 * debounce: the window is about to close (`lib/flushOnClose.ts`).
 */
export async function flushNoteForms(): Promise<void> {
  await Promise.all([...waitingWrites].map((flush) => flush()));
}

export interface NoteFormState {
  fields: NoteFields;
  set: (changes: Partial<NoteFields>) => void;
  /** Edit only: when the last write landed (for "Saved · just now"), and whether one is in flight. */
  savedAt: number | null;
  saving: boolean;
  /** Edit only: the last write failed; it is tried again. */
  failed: boolean;
  /**
   * Add only: creates the note from the draft. Resolves to the new note and
   * what didn't follow it, or null when nothing was made.
   */
  save: () => Promise<SaveResult | null>;
  /** Add only: throws the draft away. */
  discard: () => void;
}

/** A Save's outcome: the note made, and the steps after it that didn't take. */
export interface SaveResult {
  note: Note;
  missed: string[];
}

/** "reminder", "reminder and tags", "lock, reminder and tags". */
function joinWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * The one draft model behind both the Add and the Edit forms, so the
 * Simple and Complex layouts are only layouts.
 *
 * **Edit** owns its draft locally, seeded from the note once: a store update
 * arriving mid-keystroke cannot overwrite what is being typed. It writes
 * `SAVE_DEBOUNCE_MS` after the last change and flushes on unmount, so closing
 * the form (Done, Esc, a click outside) cannot drop an edit still waiting —
 * the same contract U1's editor had.
 *
 * **Add** keeps its draft in the overlay store instead, so "Esc closes · draft
 * is kept" is literally true: the form can close and reopen and the words are
 * still there. Nothing reaches the notes store until Save.
 */
export function useNoteForm(note: Note | null): NoteFormState {
  const updateNote = useNotes((state) => state.updateNote);
  const createNote = useNotes((state) => state.createNote);
  const loadReminders = useReminders((state) => state.load);
  const addDraft = useOverlay((state) => state.addDraft);
  const setAddDraft = useOverlay((state) => state.setAddDraft);

  const [local, setLocal] = useState<NoteFields | null>(() => (note ? fieldsOf(note) : null));
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failures, setFailures] = useState(0);

  // What the note holds, as far as the form knows: set only once a write
  // lands, so a failed one is tried again.
  const savedRef = useRef(note ? JSON.stringify(fieldsOf(note)) : "");
  // The write on its way, so a flush doesn't send the same one twice.
  const inflightRef = useRef<{ payload: string; done: Promise<void> } | null>(null);
  const latestRef = useRef(local);
  useEffect(() => {
    latestRef.current = local;
  }, [local]);

  const write = useCallback(
    async (fields: NoteFields) => {
      if (!note) return;
      const payload = JSON.stringify(fields);
      if (payload === savedRef.current) return;
      if (inflightRef.current?.payload === payload) return inflightRef.current.done;
      setSaving(true);
      const { reminder_at: _at, reminder_rrule: _rrule, tag_ids: _tags, ...patch } = fields;
      void _at;
      void _rrule;
      void _tags;
      const write = { payload, done: Promise.resolve() };
      inflightRef.current = write;
      write.done = (async () => {
        const updated = await updateNote({ id: note.id, ...patch });
        // An older write landing after a newer one was sent says nothing.
        if (inflightRef.current !== write) return;
        inflightRef.current = null;
        setSaving(false);
        if (updated) {
          savedRef.current = payload;
          setSavedAt(Date.now());
          setFailures(0);
        } else {
          setFailures((count) => count + 1);
        }
      })();
      return write.done;
    },
    [note, updateNote],
  );

  // Edit: debounced write after the last change.
  useEffect(() => {
    if (!note || !local) return;
    const timer = setTimeout(() => void write(local), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [local, note, write]);

  // Edit: a write that failed is tried again, until one lands.
  useEffect(() => {
    if (!note || failures === 0) return;
    const timer = setTimeout(() => {
      const pending = latestRef.current;
      if (pending) void write(pending);
    }, RETRY_MS);
    return () => clearTimeout(timer);
  }, [failures, note, write]);

  // Edit: flush whatever is still waiting when the form goes away, or when
  // its window is about to (a window closed by Alt+F4 never unmounts
  // the form, so the last 400 ms of typing went with it).
  useEffect(() => {
    if (!note) return;
    const flush = async () => {
      const pending = latestRef.current;
      if (pending) await write(pending);
    };
    waitingWrites.add(flush);
    return () => {
      waitingWrites.delete(flush);
      void flush();
    };
  }, [note, write]);

  const fields = note ? (local as NoteFields) : (addDraft as NoteFields);

  const set = useCallback(
    (changes: Partial<NoteFields>) => {
      if (note) setLocal((current) => (current ? { ...current, ...changes } : current));
      else
        setAddDraft({
          ...(useOverlay.getState().addDraft as NoteFields),
          ...changes,
        });
    },
    [note, setAddDraft],
  );

  const save = useCallback(async (): Promise<SaveResult | null> => {
    const draft = useOverlay.getState().addDraft;
    if (note || !draft || isEmptyDraft(draft)) return null;
    useOverlay.getState().setNotice(null);
    // A Simple note's list typed as a list becomes its checklist.
    const listed = draft.kind === "simple" && draft.checklist.length === 0 ? typedChecklist(draft.body_md) : null;
    const created = await createNote({
      kind: draft.kind,
      title: draft.title.trim(),
      body_md: listed?.body ?? draft.body_md,
      checklist: listed?.checklist ?? draft.checklist,
      color: draft.color,
      opacity: draft.opacity,
      on_desktop: draft.on_desktop,
      emoji: draft.emoji,
    });
    if (!created) {
      // Nothing was made: the draft stays for Save to try again.
      useOverlay.getState().setNotice("The note couldn't be saved. Try Save again.");
      return null;
    }
    // The note exists: its draft is done with, so a second Save, or the next
    // New note, can't make it twice. What follows is added to it
    // step by step; a step that fails doesn't stop the others.
    setAddDraft(null);
    if (listed) offerChecklistUndo(created, draft.body_md, listed.checklist.length);
    const missed: string[] = [];
    async function step(what: string, run: () => Promise<boolean>): Promise<void> {
      const took = await run().catch(() => false);
      if (!took) missed.push(what);
    }
    if (draft.locked) await step("lock", async () => (await updateNote({ id: created.id, locked: true })) !== null);
    // Pictures go on once the note exists (the draft has no place for them).
    if ((draft.images ?? []).length > 0) {
      await step("pictures", async () => (await updateNote({ id: created.id, images: draft.images })) !== null);
    }
    if (draft.reminder_at !== null) {
      const at = draft.reminder_at;
      await step("reminder", async () => {
        const host = await platform();
        await host.createReminder(
          created.id,
          draft.reminder_rrule
            ? { kind: "calendar", fire_at: at, rrule: draft.reminder_rrule }
            : { kind: "clock", fire_at: at },
        );
        return true;
      });
      await loadReminders().catch(() => undefined);
    }
    if (draft.tag_ids.length > 0) {
      await step("tags", async () => {
        const host = await platform();
        await host.setNoteTags(created.id, draft.tag_ids);
        return true;
      });
      await useNotes.getState().refreshNoteTags().catch(() => undefined);
    }
    const afterAdd = useOverlay.getState().afterAdd;
    if (afterAdd) await step("app attachment", () => afterAdd(created));
    if (missed.length > 0) {
      // The note's own Edit, where what didn't take can be added again.
      useOverlay.getState().edit(useNotes.getState().notes.find((one) => one.id === created.id) ?? created, {
        made: true,
        notice: `Saved, but its ${joinWords(missed)} couldn't be added. Add ${missed.length === 1 ? "it" : "them"} again here.`,
      });
    }
    return { note: created, missed };
  }, [note, createNote, updateNote, loadReminders, setAddDraft]);

  const discard = useCallback(() => setAddDraft(null), [setAddDraft]);

  return { fields, set, savedAt, saving, failed: failures > 0, save, discard };
}
