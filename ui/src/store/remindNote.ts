import { reminderTime } from "../lib/when";
import { now } from "../lib/time";
import type { Note, ReminderDraft } from "../types";
import { effectiveDueAt, remindersForNote, useReminders } from "./reminders";
import { useUndo } from "./undo";

/** The note's next reminder time, if it has one. */
export function noteReminderAt(noteId: string): number | null {
  const existing = remindersForNote(useReminders.getState().upcoming, noteId)[0];
  return existing ? effectiveDueAt(existing) : null;
}

/**
 * "Remind me…": sets, moves or removes a note's reminder
 * and says so in the Undo toast. A repeating reminder keeps its repeat when
 * it is moved; Undo puts back exactly what was there.
 */
export async function remindNote(note: Pick<Note, "id" | "title">, at: number | null): Promise<void> {
  const store = useReminders.getState();
  const existing = remindersForNote(store.upcoming, note.id)[0] ?? null;
  const before: ReminderDraft | null = existing
    ? existing.rrule
      ? { kind: "calendar", fire_at: effectiveDueAt(existing), rrule: existing.rrule }
      : { kind: "clock", fire_at: effectiveDueAt(existing) }
    : null;
  const undo = useUndo.getState();

  if (at === null) {
    if (!existing) return;
    await store.deleteReminder(existing.id);
    undo.show("Removed the reminder", before ? () => void useReminders.getState().createReminder(note.id, before) : undefined);
    return;
  }

  const draft: ReminderDraft = existing?.rrule ? { kind: "calendar", fire_at: at, rrule: existing.rrule } : { kind: "clock", fire_at: at };
  const saved = existing ? await store.updateReminder(existing.id, draft) : await store.createReminder(note.id, draft);
  if (!saved) return;
  undo.show(`Reminder set for ${reminderTime(at, now())}`, () => {
    const reminders = useReminders.getState();
    if (existing && before) void reminders.updateReminder(existing.id, before);
    else void reminders.deleteReminder(saved.id);
  });
}
