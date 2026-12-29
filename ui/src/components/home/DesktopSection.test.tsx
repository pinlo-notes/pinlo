import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { useTags } from "../../store/tags";
import type { Note } from "../../types";
import DesktopSection from "./DesktopSection";

function note(id: string, title: string, over: Partial<Note> = {}): Note {
  return {
    id,
    title,
    on_desktop: false,
    overlay_open: false,
    created_at: 0,
    color: "#E8C86A",
    body_md: "",
    checklist: [],
    locked: false,
    emoji: null,
    attached_target: null,
    attached_label: null,
    ...over,
  } as unknown as Note;
}

const flat = note("f", "Flat viewing", { on_desktop: true, created_at: 1 });
const garden = note("g", "Garden plan", { on_desktop: true, created_at: 2, emoji: "🌷", overlay_open: true });
const brush = note("b", "Brush settings", { created_at: 3, attached_target: "krita.exe", attached_label: "Krita" });
const reading = note("r", "Reading list", { created_at: 4 });

const host = {
  hasDesktopSurfaces: true,
  recentlyLeftDesktop: vi.fn(async () => [{ note_id: "r", at: 30 }]),
  overlayVisible: vi.fn(async () => true),
  onOverlayVisibility: vi.fn(async () => () => {}),
  setOverlayVisible: vi.fn(async (visible: boolean) => visible),
};

const updateNote = vi.fn(async () => null);

beforeEach(() => {
  __setPlatform(host as unknown as PinloPlatform);
  host.setOverlayVisible.mockClear();
  updateNote.mockClear();
  useNotes.setState({ updateNote, noteTags: [] });
  useTags.setState({ tags: [] });
  useForeground.setState({ status: { supported: true, identifier: "explorer.exe", window_title: "" } });
  useOverlay.getState().close();
});
afterEach(cleanup);

const all = [flat, garden, brush, reading];
const rowOf = (name: string) => screen.getByRole("button", { name: new RegExp(`^Open ${name}`) }).closest("li")!;

describe("On the desktop", () => {
  it("draws each note as its square: the two letters, or its emoji; an open card as a card", async () => {
    render(<DesktopSection notes={all} />);
    await screen.findByText("2 showing · 1 comes up with an app");
    expect(within(rowOf("Flat viewing")).getByText("Fl")).toBeTruthy();
    expect(within(rowOf("Garden plan")).getByText("🌷")).toBeTruthy();
    expect(rowOf("Garden plan").querySelector("[data-face='card']")).toBeTruthy();
    expect(rowOf("Flat viewing").querySelector("[data-face='square']")).toBeTruthy();
  });

  it("says each note's true status", async () => {
    render(<DesktopSection notes={all} />);
    await screen.findByText("Taken off");
    expect(within(rowOf("Flat viewing")).getByText("Square")).toBeTruthy();
    expect(within(rowOf("Garden plan")).getByText("Open card")).toBeTruthy();
    expect(within(rowOf("Brush settings")).getByText("Comes up with Krita")).toBeTruthy();
    expect(within(rowOf("Reading list")).getByText("Taken off")).toBeTruthy();
    expect(screen.getByText("Recently taken off")).toBeTruthy();
  });

  it("a click on a row opens the note", async () => {
    render(<DesktopSection notes={all} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open Flat viewing/ }));
    expect(useOverlay.getState().mode).toBe("view");
  });

  it("its actions: open as card or shrink, take off, keep on the desktop, put back", async () => {
    render(<DesktopSection notes={all} />);
    await screen.findByText("Taken off");
    fireEvent.click(within(rowOf("Flat viewing")).getByRole("button", { name: "Open as card" }));
    expect(updateNote).toHaveBeenLastCalledWith({ id: "f", overlay_open: true });
    fireEvent.click(within(rowOf("Garden plan")).getByRole("button", { name: "Shrink to square" }));
    expect(updateNote).toHaveBeenLastCalledWith({ id: "g", overlay_open: false });
    fireEvent.click(within(rowOf("Flat viewing")).getByRole("button", { name: "Take off" }));
    expect(updateNote).toHaveBeenLastCalledWith({ id: "f", on_desktop: false });
    fireEvent.click(within(rowOf("Brush settings")).getByRole("button", { name: "Keep on desktop" }));
    expect(updateNote).toHaveBeenLastCalledWith({ id: "b", on_desktop: true });
    fireEvent.click(within(rowOf("Reading list")).getByRole("button", { name: "Put back" }));
    expect(updateNote).toHaveBeenLastCalledWith({ id: "r", on_desktop: true });
  });

  it("offers only the action that changes something, and says when all is hidden", async () => {
    render(<DesktopSection notes={[flat]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Hide all" }));
    await waitFor(() => expect(host.setOverlayVisible).toHaveBeenCalledWith(false));
    expect(await screen.findByText("All hidden")).toBeTruthy();
    expect(within(rowOf("Flat viewing")).getByText("Hidden with the rest")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(host.setOverlayVisible).toHaveBeenCalledWith(true));
    expect(updateNote).not.toHaveBeenCalled();
  });

  it("keeps the drawn height; the list scrolls inside it", async () => {
    render(<DesktopSection notes={all} />);
    await screen.findByText("Taken off");
    const box = document.querySelector<HTMLElement>("[data-home-box='desktop']")!;
    expect(box.style.height).toBe("calc(346.8px * var(--k, 1))");
    expect(box.querySelector<HTMLElement>("[data-desktop-list]")!.className).toContain("overflow-y-auto");
  });

  it("the list owns the room a row's hover band reaches into, so nothing is clipped", async () => {
    render(<DesktopSection notes={all} />);
    await screen.findByText("Taken off");
    const list = document.querySelector<HTMLElement>("[data-desktop-list]")!;
    const row = rowOf("Flat viewing");
    expect(list.style.margin).toBe("0 calc(-12px * var(--k, 1))");
    expect(list.style.padding).toBe("0 calc(12px * var(--k, 1))");
    expect(row.style.margin).toBe(list.style.margin);
    expect(list.className).toContain("overflow-x-hidden");
  });

  it("in a narrow box its actions become icons, each still named (every window size)", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
    render(<DesktopSection notes={all} />);
    await screen.findByText("Taken off");
    const take = await within(rowOf("Flat viewing")).findByRole("button", { name: "Take off" });
    await waitFor(() => expect(take.textContent).toBe(""));
    expect(take.getAttribute("title")).toBe("Take off");
    expect(take.querySelector("svg")).toBeTruthy();
    width.mockRestore();
  });

  it("with room, its actions are words", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(560);
    render(<DesktopSection notes={all} />);
    await screen.findByText("Taken off");
    expect(within(rowOf("Flat viewing")).getByRole("button", { name: "Take off" }).textContent).toBe("Take off");
    width.mockRestore();
  });

  it("is not drawn where there is no desktop: the web build", async () => {
    __setPlatform({ ...host, hasDesktopSurfaces: false } as unknown as PinloPlatform);
    const { container } = render(<DesktopSection notes={[flat]} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.innerHTML).toBe("");
  });
});
