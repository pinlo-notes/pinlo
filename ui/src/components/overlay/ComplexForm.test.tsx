import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { usePinSession } from "../../store/pin";
import { useReminders } from "../../store/reminders";
import type { Note, NoteDraft, NotePatch, ReminderDraft } from "../../types";
import NoteOverlay from "./NoteOverlay";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "complex",
    title: "Weekly team call",
    body_md: "## Agenda\n\n- one",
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
    device_id: "test",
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

/** Only what the Complex form touches is written out; the rest is a no-op. */
function stubPlatform(overrides: Partial<PinloPlatform>): PinloPlatform {
  const base: Partial<PinloPlatform> = {
    name: "web",
    hasDesktopSurfaces: false,
    listNotes: async () => [],
    countNotes: async () => 0,
    listUpcomingReminders: async () => [],
    // The side panel always draws the tag picker.
    tagsForNote: async () => [],
    ...overrides,
  };
  return new Proxy(base, {
    get: (target, key) =>
      key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined,
  }) as PinloPlatform;
}

const created: NoteDraft[] = [];
const patches: NotePatch[] = [];
const reminders: [string, ReminderDraft][] = [];

beforeEach(() => {
  created.length = 0;
  patches.length = 0;
  reminders.length = 0;
  useNotes.setState({ notes: [] });
  useReminders.setState({ upcoming: [] });
  usePinSession.setState({ hasPin: false });
  useOverlay.getState().close();
  useOverlay.getState().setAddDraft(null);
  __setPlatform(
    stubPlatform({
      createNote: vi.fn(async (draft: NoteDraft) => {
        created.push(draft);
        return note({ id: "new", ...draft } as Partial<Note>);
      }),
      updateNote: vi.fn(async (patch: NotePatch) => {
        patches.push(patch);
        return note(patch as Partial<Note>);
      }),
      createReminder: vi.fn(async (noteId: string, draft: ReminderDraft) => {
        reminders.push([noteId, draft]);
        return null as never;
      }),
    }),
  );
});

afterEach(cleanup);

describe("Complex Add form", () => {
  it("keeps reminder, keep-on-desktop and opacity on the draft and writes them on Save", async () => {
    useOverlay.getState().add("#E8C86A", { kind: "complex", title: "Plan" });
    render(<NoteOverlay />);

    fireEvent.click(await screen.findByRole("button", { name: "Add reminder" }));
    // The app's own picker: next month's 15th, 10:00.
    fireEvent.click(screen.getByRole("button", { name: /^Reminder time:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    fireEvent.click(screen.getAllByRole("gridcell").find((cell) => / 15 /.test(cell.getAttribute("aria-label") ?? ""))!);
    fireEvent.change(screen.getByLabelText("Hour"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Minute"), { target: { value: "00" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Repeat"), { target: { value: "weekly" } });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(await screen.findByRole("button", { name: "Remove reminder" })).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "Show on desktop" }));
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "60" } });
    expect(screen.getByText("60%")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Save note/ }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({ kind: "complex", title: "Plan", on_desktop: true, opacity: 0.6 });
    await waitFor(() => expect(reminders).toHaveLength(1));
    expect(reminders[0]![1]).toMatchObject({ kind: "calendar", rrule: "FREQ=WEEKLY" });
    const fire = new Date((reminders[0]![1] as { fire_at: number }).fire_at);
    expect([fire.getDate(), fire.getMinutes()]).toEqual([15, 0]);
    expect(useOverlay.getState().mode).toBe("none");
  });

  it("offers Lock with PIN only once a PIN exists, and links to Settings", async () => {
    useOverlay.getState().add("#E8C86A", { kind: "complex" });
    render(<NoteOverlay />);

    const lock = await screen.findByRole("switch", { name: "Lock with PIN" });
    expect((lock as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(useNotes.getState().view).toBe("settings"));
    expect(useOverlay.getState().mode).toBe("none");
  });

  it("the toolbar writes Markdown into the Markdown view", async () => {
    useOverlay.getState().add("#E8C86A", { kind: "complex", body_md: "Agenda" });
    render(<NoteOverlay />);

    fireEvent.click(await screen.findByRole("radio", { name: "Markdown" }));
    const source = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
    source.setSelectionRange(0, 0);
    fireEvent.click(screen.getByRole("button", { name: "Heading 1" }));
    await waitFor(() => expect(useOverlay.getState().addDraft?.body_md).toBe("# Agenda"));
  });
});

describe("Complex Edit form", () => {
  it("has Archive and Move to trash in the footer, and saves as you type", async () => {
    const existing = note();
    useNotes.setState({ notes: [existing] });
    useOverlay.getState().edit(existing);
    render(<NoteOverlay />);

    expect(await screen.findByText("Changes save as you type")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Archive/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Move to trash/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "Show on desktop" }));
    await waitFor(() => expect(patches.some((patch) => patch.on_desktop === true)).toBe(true));
  });

  // Reported from Mint: with a PIN set, the Edit panel's Lock
  // with PIN switch did nothing and the note stayed unlocked.
  it("Lock with PIN locks the note once a PIN exists", async () => {
    usePinSession.setState({ hasPin: true });
    const existing = note();
    useNotes.setState({ notes: [existing] });
    useOverlay.getState().edit(existing);
    render(<NoteOverlay />);

    const lock = await screen.findByRole("switch", { name: "Lock with PIN" });
    expect((lock as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(lock);
    await waitFor(() => expect(patches.some((patch) => patch.locked === true)).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(patches.filter((patch) => patch.locked === false)).toEqual([]);
  });
});

describe("checklists after the F1.2 review", () => {
  it("Simple: Tab nests a checklist row, Enter adds the next row below it", async () => {
    useOverlay.getState().add("#E8C86A", { kind: "simple", title: "Trip" });
    render(<NoteOverlay />);
    const add = await screen.findByLabelText("Add a checklist item");
    fireEvent.change(add, { target: { value: "Bags" } });
    fireEvent.keyDown(add, { key: "Enter" });
    fireEvent.keyDown(add, { key: "Tab" });
    fireEvent.change(add, { target: { value: "Passport" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(useOverlay.getState().addDraft?.checklist.map((item) => [item.text, item.depth])).toEqual([
      ["Bags", 0],
      ["Passport", 1],
    ]);

    const passport = screen.getAllByLabelText("Checklist item")[1]!;
    fireEvent.keyDown(passport, { key: "Tab", shiftKey: true });
    expect(useOverlay.getState().addDraft?.checklist[1]?.depth).toBe(0);
    fireEvent.keyDown(passport, { key: "Tab" });
    fireEvent.keyDown(passport, { key: "Enter" });
    expect(useOverlay.getState().addDraft?.checklist.map((item) => item.depth)).toEqual([0, 1, 1]);
  });

  it("Complex has no separate checklist; switching kinds carries it through the Markdown", async () => {
    useOverlay.getState().add("#E8C86A", { kind: "simple", title: "Trip", body_md: "Pack light" });
    useOverlay.getState().setAddDraft({
      ...useOverlay.getState().addDraft!,
      checklist: [
        { id: "a", text: "Bags", done: false },
        { id: "b", text: "Passport", done: true, depth: 1 },
      ],
    });
    render(<NoteOverlay />);

    fireEvent.click(await screen.findByRole("radio", { name: "complex" }));
    expect(screen.queryByLabelText("Add a checklist item")).toBeNull();
    expect(useOverlay.getState().addDraft?.body_md).toBe("Pack light\n\n- [ ] Bags\n  - [x] Passport");
    expect(useOverlay.getState().addDraft?.checklist).toEqual([]);

    fireEvent.click(screen.getByRole("radio", { name: "simple" }));
    const back = useOverlay.getState().addDraft!;
    expect(back.body_md).toBe("Pack light");
    expect(back.checklist.map((item) => [item.text, item.done, item.depth])).toEqual([
      ["Bags", false, 0],
      ["Passport", true, 1],
    ]);
  });

  it("View: a Complex note's tasks are its checklist, ticked in place", async () => {
    const existing = note({ body_md: "## Plan\n- [ ] Book room\n  - [x] Find a date" });
    useNotes.setState({ notes: [existing] });
    useOverlay.getState().view(existing, [existing]);
    render(<NoteOverlay />);

    expect(await screen.findByText("1 of 2 done")).toBeTruthy();
    const box = document.querySelector<HTMLInputElement>('input[data-task-line="1"]')!;
    fireEvent.click(box);
    await waitFor(() =>
      expect(patches.at(-1)?.body_md).toBe("## Plan\n- [x] Book room\n  - [x] Find a date"),
    );
  });
});

/** The corner shortcut hints that are showing (components/ShortcutHint). */
function shownHints(): string[] {
  return [...document.querySelectorAll("[data-shortcut-hint][data-shown]")].map((element) => element.textContent ?? "");
}

describe("the Simple form's shortcut hints", () => {
  it("names Add's keys on the paper, and hands over to the checklist's own hint in the checklist", async () => {
    useOverlay.getState().add("#E8C86A", { kind: "simple", title: "Trip" });
    render(<NoteOverlay />);
    const add = await screen.findByLabelText("Add a checklist item");
    act(() => screen.getByLabelText("Note title").focus());
    expect(shownHints()).toEqual(["Ctrl+Enter to save · Esc to close"]);
    act(() => add.focus());
    expect(shownHints()).toEqual(["Enter to add"]);
  });
});
