import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import NotesGrid from "./notes/NotesGrid";
import { __setPlatform } from "../platform";
import { useReminders } from "../store/reminders";
import type { Note } from "../types";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "note-1",
    kind: "simple",
    title: "Take the bins out",
    body_md: "before 8am",
    checklist: [],
    color: "#fff4b8",
    opacity: 1,
    pinned: false,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: 0,
    archived_at: null,
    trashed_at: null,
    device_id: "test",
    version_vector: { test: 1 },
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

beforeEach(() => {
  useReminders.setState({ upcoming: [], loading: false, error: null });
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("the Your Notes card's reminder chip", () => {
  const noOp = () => {};

  it("shows nothing when the note has no reminder", async () => {
    useReminders.setState({ upcoming: [], loading: false, error: null });
    render(
      <NotesGrid
        sections={[{ key: "rest", label: "Everything else", notes: [note()] }]}
        tagsOf={() => []}
        snippets={null}
        folded={[]}
        onToggleFold={() => {}}
        reorderable={false}
        selected={[]}
        onActivate={noOp}
        onEdit={() => {}}
        onView={() => {}}
        onTick={() => {}}
        onPin={noOp}
        onArchive={noOp}
        onTrash={noOp}
        onRestore={noOp}
        onDelete={noOp}
        onReorder={noOp}
      />,
    );

    expect(screen.queryByLabelText(/Reminder/)).toBeNull();
  });

  it("flags an overdue reminder distinctly from an upcoming one", () => {
    const now = Date.now();
    useReminders.setState({
      upcoming: [
        {
          id: "r1",
          note_id: "note-1",
          kind: "clock",
          fire_at: now - 60_000,
          dtstart: now - 60_000,
          rrule: null,
          snooze_until: null,
          state: "pending",
          alert: "notification",
          sound: "chime",
          snooze_minutes: 15,
          ringing_since: null,
          missed_at: null,
        },
      ],
      loading: false,
      error: null,
    });

    render(
      <NotesGrid
        sections={[{ key: "rest", label: "Everything else", notes: [note()] }]}
        tagsOf={() => []}
        snippets={null}
        folded={[]}
        onToggleFold={() => {}}
        reorderable={false}
        selected={[]}
        onActivate={noOp}
        onEdit={() => {}}
        onView={() => {}}
        onTick={() => {}}
        onPin={noOp}
        onArchive={noOp}
        onTrash={noOp}
        onRestore={noOp}
        onDelete={noOp}
        onReorder={noOp}
      />,
    );

    expect(screen.getByLabelText("Reminder overdue")).toBeTruthy();
  });
});
