import { create } from "zustand";

import { platform } from "../platform";
import type { AlertSettings, NoteId, Reminder, ReminderDraft, ReminderId, SnoozePreset } from "../types";

/**
 * The global not-yet-completed reminder list — every note's, not only the
 * currently-filtered view's. Note cards and the upcoming-reminders panel both
 * derive from this one load rather than each querying per note, the same
 * reason `useTags` loads every tag once instead of per note.
 */
interface RemindersState {
  upcoming: Reminder[];
  loading: boolean;
  error: string | null;

  load: () => Promise<void>;
  createReminder: (noteId: NoteId, draft: ReminderDraft) => Promise<Reminder | null>;
  updateReminder: (id: ReminderId, draft: ReminderDraft) => Promise<Reminder | null>;
  snoozeReminder: (id: ReminderId, preset: SnoozePreset) => Promise<Reminder | null>;
  completeReminder: (id: ReminderId) => Promise<void>;
  deleteReminder: (id: ReminderId) => Promise<void>;

  // -- the card actions --------------------------------------------
  dismiss: (id: ReminderId) => Promise<Reminder | null>;
  /** Snooze N min; omitted = the reminder's own length. */
  snoozeFor: (id: ReminderId, minutes?: number) => Promise<Reminder | null>;
  ringNow: (id: ReminderId) => Promise<Reminder | null>;
  reschedule: (id: ReminderId, at: number) => Promise<Reminder | null>;
  setAlert: (id: ReminderId, alert: AlertSettings) => Promise<Reminder | null>;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Every pending reminder, not a page of them: Your Notes' "Has
 * reminder" and each card's bell read this list, so a cut at the shells'
 * default (the 100 soonest) dropped every note whose reminder came later.
 * The largest u32 the command takes.
 */
const EVERY_REMINDER = 4_294_967_295;

export const useReminders = create<RemindersState>((set) => {
  async function refresh(): Promise<void> {
    const host = await platform();
    const upcoming = await host.listUpcomingReminders(EVERY_REMINDER);
    set({ upcoming });
  }

  /** Runs a write, refreshes, and routes any failure to the banner. */
  async function mutate<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      const result = await action();
      await refresh();
      set({ error: null });
      return result;
    } catch (error) {
      set({ error: describe(error) });
      return null;
    }
  }

  return {
    upcoming: [],
    loading: false,
    error: null,

    load: async () => {
      set({ loading: true, error: null });
      try {
        await refresh();
        set({ loading: false });
      } catch (error) {
        set({ error: describe(error), loading: false });
      }
    },

    createReminder: (noteId, draft) =>
      mutate(async () => (await platform()).createReminder(noteId, draft)),
    updateReminder: (id, draft) =>
      mutate(async () => (await platform()).updateReminder(id, draft)),
    snoozeReminder: (id, preset) =>
      mutate(async () => (await platform()).snoozeReminder(id, preset)),
    completeReminder: async (id) => {
      await mutate(async () => (await platform()).completeReminder(id));
    },
    deleteReminder: async (id) => {
      await mutate(async () => (await platform()).deleteReminder(id));
    },

    dismiss: (id) => mutate(async () => (await platform()).dismissReminder(id)),
    snoozeFor: (id, minutes) =>
      mutate(async () => (await platform()).snoozeReminderFor(id, minutes ?? null)),
    ringNow: (id) => mutate(async () => (await platform()).ringReminderNow(id)),
    reschedule: (id, at) => mutate(async () => (await platform()).rescheduleReminder(id, at)),
    setAlert: (id, alert) => mutate(async () => (await platform()).setReminderAlert(id, alert)),
  };
});

/** A note's reminders, soonest first. Derived, not stored — see `useReminders`'s doc comment. */
export function remindersForNote(upcoming: Reminder[], noteId: NoteId): Reminder[] {
  return upcoming.filter((reminder) => reminder.note_id === noteId);
}

/** The time a reminder is next due, honouring an active snooze — mirrors `Reminder::effective_due_at` in Rust. */
export function effectiveDueAt(reminder: Reminder): number {
  return reminder.snooze_until ?? reminder.fire_at;
}

export function isDue(reminder: Reminder, now: number): boolean {
  return reminder.state !== "completed" && effectiveDueAt(reminder) <= now;
}
