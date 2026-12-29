import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { useReminders } from "../../store/reminders";
import { remindNote } from "../../store/remindNote";
import { useUndo } from "../../store/undo";
import type { Note, NoteDraft, Reminder, ReminderDraft } from "../../types";
import { SharedUndoToast } from "../UndoToast";
import NoteContextMenu from "./NoteContextMenu";
import NoteOverlay from "./NoteOverlay";
import RemindList from "./RemindList";

/** "Remind me…" in the menu, over View's dock and in the Simple strip. */

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Call dentist",
    body_md: "",
    checklist: [],
    color: "#E8C86A",
    opacity: 1,
    pinned: false,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: 0,
    archived_at: null,
    trashed_at: null,
    device_id: "d",
    version_vector: {},
    overlay_x: null,
    overlay_y: null,
    overlay_w: null,
    overlay_h: null,
    sort_index: 0,
    opened_at: null,
    attached_platform: null,
    attached_target: null,
    attached_label: null,
    ...overrides,
  };
}

function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: "r1",
    note_id: "n1",
    kind: "clock",
    fire_at: Date.now() + 86_400_000,
    dtstart: 0,
    rrule: null,
    snooze_until: null,
    state: "pending",
    alert: "notification",
    sound: "chime",
    snooze_minutes: 10,
    ringing_since: null,
    missed_at: null,
    ...overrides,
  } as Reminder;
}

function host(overrides: Partial<PinloPlatform> = {}) {
  const createReminder = vi.fn(async (noteId: string, draft: ReminderDraft) => reminder({ id: "new", note_id: noteId, fire_at: draft.fire_at }));
  const updateReminder = vi.fn(async (id: string, draft: ReminderDraft) => reminder({ id, fire_at: draft.fire_at, rrule: draft.rrule ?? null }));
  const deleteReminder = vi.fn(async () => undefined);
  const base: Partial<PinloPlatform> = {
    name: "tauri",
    hasDesktopSurfaces: true,
    createReminder,
    updateReminder,
    deleteReminder,
    listUpcomingReminders: async () => useReminders.getState().upcoming,
    listTags: async () => [],
    listNoteTags: async () => [],
    tagsForNote: async () => [],
    listNotes: async () => [],
    hasPin: async () => false,
    getSetting: async () => null,
    ...overrides,
  };
  __setPlatform(
    new Proxy(base, {
      get: (target, key) => (key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined),
    }) as PinloPlatform,
  );
  return { createReminder, updateReminder, deleteReminder };
}

beforeEach(() => {
  useReminders.setState({ upcoming: [] });
  useNotes.setState({ notes: [] });
});

afterEach(() => {
  cleanup();
  useOverlay.getState().close();
  useOverlay.setState({ addDraft: null });
  useUndo.getState().dismiss();
  __setPlatform(null);
});

describe("Remind me…", () => {
  it("lists the presets, a date and time to pick, and Remove when there is one", () => {
    const onPick = vi.fn();
    const { rerender } = render(<RemindList current={null} onPick={onPick} />);
    const list = screen.getByRole("group", { name: "Remind me" });
    expect(within(list).getByRole("menuitem", { name: /^Tomorrow/ })).toBeTruthy();
    expect(within(list).getByRole("menuitem", { name: /^Next week/ })).toBeTruthy();
    expect(within(list).queryByRole("menuitem", { name: "Remove reminder" })).toBeNull();

    fireEvent.click(within(list).getByRole("menuitem", { name: /^Tomorrow/ }));
    const tomorrow = new Date(onPick.mock.calls[0]![0] as number);
    expect([tomorrow.getHours(), tomorrow.getMinutes()]).toEqual([9, 0]);

    fireEvent.click(within(list).getByRole("menuitem", { name: "Pick a date and time…" }));
    // The app's own picker: a page with ‹ back; next month's 2nd at 7:30.
    expect(screen.getByRole("menuitem", { name: "Pick a date and time" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    fireEvent.click(screen.getAllByRole("gridcell").find((cell) => / 02 /.test(cell.getAttribute("aria-label") ?? ""))!);
    fireEvent.change(screen.getByLabelText("Hour"), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Minute"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    const picked = new Date(onPick.mock.calls.at(-1)![0] as number);
    expect([picked.getDate(), picked.getMinutes()]).toEqual([2, 30]);
    expect([7, 19]).toContain(picked.getHours());
    fireEvent.click(screen.getByRole("menuitem", { name: "Pick a date and time" }));

    rerender(<RemindList current={Date.now() + 1000} onPick={onPick} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove reminder" }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it("sets a reminder with Undo; moving a repeating one keeps its repeat; Undo puts back what was there", async () => {
    const { createReminder, updateReminder, deleteReminder } = host();
    render(<SharedUndoToast />);

    await act(() => remindNote(note(), 1_900_000_000_000));
    expect(createReminder).toHaveBeenCalledWith("n1", { kind: "clock", fire_at: 1_900_000_000_000 });
    expect(screen.getByText(/^Reminder set for/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(deleteReminder).toHaveBeenCalledWith("new"));

    useReminders.setState({ upcoming: [reminder({ id: "r9", rrule: "FREQ=WEEKLY", kind: "calendar", fire_at: 1_800_000_000_000 })] });
    await act(() => remindNote(note(), 1_900_000_000_000));
    expect(updateReminder).toHaveBeenCalledWith("r9", { kind: "calendar", fire_at: 1_900_000_000_000, rrule: "FREQ=WEEKLY" });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(updateReminder).toHaveBeenLastCalledWith("r9", { kind: "calendar", fire_at: 1_800_000_000_000, rrule: "FREQ=WEEKLY" }),
    );
  });

  it("is a page of a card's menu", async () => {
    const { createReminder } = host();
    const onClose = vi.fn();
    render(
      <NoteContextMenu note={note()} x={10} y={10} siblings={[note()]} onClose={onClose} onPin={() => {}} onArchive={() => {}} onTrash={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remind me…" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Tomorrow/ }));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(createReminder).toHaveBeenCalledWith("n1", expect.objectContaining({ kind: "clock" })));
  });

  it("sits on View's dock; its keys stay in its list", async () => {
    const { createReminder } = host();
    useOverlay.getState().view(note());
    render(<NoteOverlay />);
    fireEvent.click(screen.getByRole("button", { name: "Remind me…" }));
    const list = screen.getByRole("group", { name: "Remind me" });
    // An arrow key in the list does not step View to another note, and Esc closes only the list.
    fireEvent.keyDown(within(list).getByRole("menuitem", { name: /^Tomorrow/ }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Remind me" })).toBeNull();
    expect(useOverlay.getState().mode).toBe("view");

    fireEvent.click(screen.getByRole("button", { name: "Remind me…" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Next week/ }));
    await waitFor(() => expect(createReminder).toHaveBeenCalled());
  });

  it("New note (Simple): the strip's reminder waits in the draft and is set on Save", async () => {
    const createNote = vi.fn(async (draft: NoteDraft) => note({ id: "made", title: draft.title ?? "" }));
    const { createReminder } = host({ createNote });
    render(<NoteOverlay />);
    act(() => useOverlay.getState().add("#E8C86A"));
    await screen.findByRole("dialog", { name: "New note" });
    fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Call dentist" } });
    const strip = document.querySelector("[data-simple-strip]") as HTMLElement;
    fireEvent.click(within(strip).getByRole("button", { name: "Remind me" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Tomorrow/ }));
    expect(within(strip).getByRole("button", { name: /^Reminder: Tomorrow/ })).toBeTruthy();
    expect(createReminder).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() => expect(createReminder).toHaveBeenCalledWith("made", expect.objectContaining({ kind: "clock" })));
  });
});
