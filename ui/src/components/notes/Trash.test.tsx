import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNotes } from "../../store/notes";
import { useReminders } from "../../store/reminders";
import type { Note } from "../../types";
import ConfirmDialog from "./ConfirmDialog";
import NotesGrid from "./NotesGrid";
import TrashBanner from "./TrashBanner";

const NOW = new Date(2026, 9, 5, 12, 0).getTime();
const DAY = 86_400_000;

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n1",
    kind: "simple",
    title: "Buy stamps",
    body_md: "The big ones.",
    checklist: [],
    color: "#E8C86A",
    opacity: 1,
    pinned: false,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: 0,
    archived_at: null,
    trashed_at: NOW - 1000,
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

describe("Trash", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    useReminders.setState({ upcoming: [], loading: false, error: null });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("the banner says how long Trash keeps notes; Empty trash asks the page", () => {
    const onEmpty = vi.fn();
    const { rerender } = render(<TrashBanner count={3} onEmpty={onEmpty} />);
    expect(screen.getByText("Notes in Trash are deleted for good 30 days after you trash them.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(onEmpty).toHaveBeenCalledTimes(1);
    rerender(<TrashBanner count={0} onEmpty={onEmpty} />);
    expect((screen.getByRole("button", { name: "Empty trash" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a trashed card is headed with its countdown and offers Restore and Delete forever, no menu", () => {
    const onRestore = vi.fn();
    const onDelete = vi.fn();
    const notes = [
      note(),
      note({ id: "n2", title: "Untitled", body_md: "", trashed_at: NOW - 4 * DAY }),
      note({ id: "n3", title: "Old shopping list", trashed_at: NOW - 27 * DAY }),
    ];
    useNotes.setState({ notes });
    render(
      <NotesGrid
        sections={[{ key: "trash", label: "In trash", notes }]}
        tagsOf={() => []}
        snippets={null}
        folded={[]}
        onToggleFold={() => {}}
        reorderable={false}
        selected={[]}
        onActivate={() => {}}
        onEdit={() => {}}
        onView={() => {}}
        onTick={() => {}}
        onPin={() => {}}
        onArchive={() => {}}
        onTrash={() => {}}
        onRestore={onRestore}
        onDelete={onDelete}
        onReorder={() => {}}
      />,
    );
    const first = screen.getByRole("article", { name: "Buy stamps" });
    expect(within(first).getByText("Deletes in 30 days")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Untitled" })).getByText("Deletes in 26 days")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Untitled" })).getByText("Empty note")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Old shopping list" })).getByText("Deletes in 3 days")).toBeTruthy();

    expect(within(first).queryByRole("button", { name: /More actions/ })).toBeNull();
    expect(within(first).queryByRole("button", { name: /Pin/ })).toBeNull();
    fireEvent.contextMenu(first, { clientX: 20, clientY: 20 });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(within(first).getByRole("button", { name: "Restore Buy stamps" }));
    fireEvent.click(within(first).getByRole("button", { name: "Delete Buy stamps forever" }));
    expect(onRestore).toHaveBeenCalledWith(notes[0]);
    expect(onDelete).toHaveBeenCalledWith(notes[0]);
  });

  it("the confirm: Cancel (focused) and Esc do nothing; the danger button does it", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    const request = { title: "Empty the trash?", body: "Gone for good.", confirm: "Empty trash", onConfirm };
    const { rerender } = render(<ConfirmDialog request={request} onClose={onClose} />);
    const dialog = screen.getByRole("alertdialog", { name: "Empty the trash?" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rerender(<ConfirmDialog request={null} onClose={onClose} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
