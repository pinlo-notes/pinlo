import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import type { Note } from "../../types";
import RediscoverSection from "./RediscoverSection";

const DAY = 86_400_000;

function note(id: string, title: string, over: Partial<Note> = {}): Note {
  return {
    id,
    title,
    body_md: "Soak the **wheat** overnight.",
    checklist: [],
    color: "#E0A878",
    pinned: false,
    created_at: Date.now() - 35 * DAY,
    opened_at: null,
    attached_platform: null,
    attached_target: null,
    attached_label: null,
    ...over,
  } as Note;
}

const haleem = note("h", "Recipe: Ammi's haleem");
const plan = note("p", "Garden plan");

afterEach(cleanup);

describe("RediscoverSection", () => {
  it("shows a forgotten note with its age and the three actions", () => {
    render(<RediscoverSection notes={[haleem]} />);
    expect(screen.getByRole("button", { name: "Open Recipe: Ammi's haleem" })).toBeTruthy();
    expect(screen.getByText("Soak the wheat overnight.")).toBeTruthy();
    expect(screen.getByText(/Written five weeks ago and not opened since\. Still worth keeping\?/)).toBeTruthy();
    expect(screen.getByText(/^From /)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Show another" }) as HTMLButtonElement).disabled).toBe(true);
  });

  // It keeps its box and says what will turn
  // up there, rather than leaving a gap in the row (was: not there at all).
  it("says what will turn up there when no note qualifies yet", () => {
    render(<RediscoverSection notes={[note("n", "New", { created_at: Date.now() })]} />);
    expect(screen.getByText("Rediscover")).toBeTruthy();
    expect(screen.getByText("Nothing to rediscover yet")).toBeTruthy();
    expect(screen.getByText(/haven.t opened for four weeks will turn up here/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is not drawn before the notes are read", () => {
    const { container } = render(<RediscoverSection notes={null} />);
    expect(container.textContent).toBe("");
  });

  it("opens, shows another and archives", () => {
    const view = vi.fn();
    const archiveNote = vi.fn(async () => undefined);
    useOverlay.setState({ view });
    useNotes.setState({ archiveNote });
    render(<RediscoverSection notes={[haleem, plan]} />);
    const first = screen.getByRole("button", { name: /^Open .+/ }).getAttribute("aria-label");
    fireEvent.click(screen.getByRole("button", { name: "Show another" }));
    const second = screen.getByRole("button", { name: /^Open .+/ }).getAttribute("aria-label");
    expect(second).not.toBe(first);

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(view).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Archive it" }));
    expect(archiveNote).toHaveBeenCalledTimes(1);
  });
});
