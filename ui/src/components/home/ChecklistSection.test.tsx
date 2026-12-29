import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import type { Note } from "../../types";
import ChecklistSection from "./ChecklistSection";

const groceries = {
  id: "g",
  kind: "simple",
  title: "Groceries",
  body_md: "",
  color: "#E8C86A",
  updated_at: 1,
  locked: false,
  checklist: [
    { id: "a", text: "Chicken", done: false },
    { id: "b", text: "Cooking oil", done: false },
  ],
} as unknown as Note;

afterEach(cleanup);

describe("ChecklistSection", () => {
  it("shows the note's open items under its paper head, with the meta", () => {
    render(<ChecklistSection notes={[groceries]} />);
    expect(screen.getByText("2 left across 1 note")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Groceries, 2 left" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Chicken" })).toBeTruthy();
  });

  it("writes a tick back to the note and keeps the item, ticked", () => {
    const updateNote = vi.fn(async () => null);
    useNotes.setState({ updateNote });
    render(<ChecklistSection notes={[groceries]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Chicken" }));
    expect(updateNote).toHaveBeenCalledWith({
      id: "g",
      checklist: [
        { id: "a", text: "Chicken", done: true },
        { id: "b", text: "Cooking oil", done: false },
      ],
    });
  });

  it("opens the note from its head", () => {
    const view = vi.fn();
    useOverlay.setState({ view });
    render(<ChecklistSection notes={[groceries]} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Groceries" }));
    expect(view).toHaveBeenCalledWith(groceries);
  });

  it("says so when nothing is left", () => {
    render(<ChecklistSection notes={[]} />);
    expect(screen.getByText(/every box is ticked/)).toBeTruthy();
  });
});
