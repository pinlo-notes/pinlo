import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type GuideMessage, type PinloPlatform } from "../../platform";
import type { ForegroundStatus, Note } from "../../types";
import { useHome } from "../../store/home";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import GuideLight, { SCENES } from "./GuideLight";
import { GuideCard } from "./GuideWindow";
import { EXAMPLE_DRAG, STEPS } from "./steps";
import { TIPS, tipAt } from "./tips";
import { lineFor } from "./voice";

const at = (id: string) => STEPS.findIndex((step) => step.id === id);
const note = (id: string, more: Partial<Note> = {}) =>
  ({ id, title: id, created_at: Date.now() + 1000, attached_target: null, on_desktop: false, ...more }) as Note;

function fake() {
  const hearing = new Set<(m: GuideMessage) => void>();
  const front = new Set<(s: ForegroundStatus) => void>();
  const exits = new Set<() => void>();
  const notes: Note[] = [note("mine", { created_at: 1 })];
  const on = <T,>(set: Set<T>) => (handler: T) => {
    set.add(handler);
    return Promise.resolve(() => void set.delete(handler));
  };
  const guide = {
    open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    tell: vi.fn(async () => undefined),
    now: vi.fn(async () => ({ kind: "", value: "", note: null })),
    place: vi.fn(async () => undefined),
    openNotepad: vi.fn(async () => undefined),
    fit: vi.fn(async () => undefined),
    keepClear: vi.fn(async () => undefined),
    onMessage: on(hearing),
  };
  const host = {
    guide,
    exitFocus: vi.fn(async () => undefined),
    enterFocus: vi.fn(async () => undefined),
    listNotes: vi.fn(async () => notes),
    getNote: vi.fn(async () => notes.at(-1) ?? null),
    updateNote: vi.fn(async () => notes[0]!),
    trashNote: vi.fn(async () => notes[0]!),
    foregroundStatus: vi.fn(async () => ({ supported: true, identifier: "", window_title: "" })),
    onForegroundChanged: on(front),
    onDesktopFormClosed: on(new Set<() => void>()),
    onFocusExited: on(exits),
  };
  return {
    guide,
    host: host as unknown as PinloPlatform & typeof host,
    notes,
    hear: (kind: string, value: string) => act(() => hearing.forEach((h) => h({ kind, value, note: null }))),
    inFront: (identifier: string) => act(() => front.forEach((h) => h({ supported: true, identifier, window_title: "" }))),
    leaveFocus: () => act(() => exits.forEach((h) => h())),
  };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
/** Walks to a step by skipping, whatever the button says on the way. */
const walkTo = async (id: string) => {
  for (let i = 0; i < at(id); i++) {
    const buttons = screen.getAllByRole("button");
    await act(async () => void fireEvent.click(buttons[buttons.length - 1]!));
  }
  expect(screen.getByRole("heading").textContent).toBe(STEPS[at(id)]!.title);
};

let play: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  play = vi.fn(async () => undefined);
  vi.stubGlobal("Audio", class { play = play; pause() {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  __setPlatform(null);
});

describe("the guide's card", () => {
  it("never moves on by itself, and lights Next once the step is done", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("write");
    expect(screen.getByRole("button", { name: "Skip step" })).toBeTruthy();
    // Another step's news is not this one's.
    f.hear("did", "body");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    f.hear("did", "write");
    expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(screen.getByRole("heading").textContent).toBe("Write a note");
    expect(screen.queryByRole("button", { name: /auto/i })).toBeNull();
  });

  it("is silent until the voice is turned on", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("write");
    expect(play).not.toHaveBeenCalled();
    const voice = screen.getByRole("button", { name: "Voice" });
    const muted = voice.innerHTML;
    expect(voice.getAttribute("aria-pressed")).toBe("false");
    click("Voice");
    expect(play).toHaveBeenCalledTimes(1);
    expect(voice.getAttribute("aria-pressed")).toBe("true");
    expect(voice.innerHTML).not.toBe(muted);
    click("Voice");
    expect(voice.innerHTML).toBe(muted);
    await act(async () => click("Skip step"));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("quits straight away when it made nothing", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    click("Quit");
    expect(f.guide.close).toHaveBeenCalled();
  });

  it("asks about its own notes on Quit, and trashes only those", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("save");
    f.notes.push(note("practice"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).toBeTruthy(), { timeout: 3000 });
    click("Quit");
    expect(f.guide.close).not.toHaveBeenCalled();
    expect(screen.getByText(/You made 1 practice note/)).toBeTruthy();
    await act(async () => click("Move to trash"));
    expect(f.host.trashNote.mock.calls).toEqual([["practice"]]);
    expect(f.guide.close).toHaveBeenCalled();
  });

  it("keeps the practice notes when asked to", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("save");
    f.notes.push(note("practice"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).toBeTruthy(), { timeout: 3000 });
    click("Quit");
    await act(async () => click("Keep it"));
    expect(f.host.trashNote).not.toHaveBeenCalled();
    expect(f.guide.close).toHaveBeenCalled();
  });

  it("knows Notepad, a note left in it, and its coming back", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("notepad");
    click("Open Notepad");
    expect(f.guide.openNotepad).toHaveBeenCalled();
    f.inFront("Notepad.exe");
    await act(async () => click("Next"));

    f.notes.push(note("elsewhere"));
    await act(() => new Promise((r) => setTimeout(r, 700)));
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    f.notes.push(note("in notepad", { attached_target: "Notepad.exe" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).toBeTruthy(), { timeout: 3000 });
    await act(async () => click("Next"));

    f.inFront("Notepad.exe");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    f.inFront("explorer.exe");
    f.inFront("Notepad.exe");
    expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
  });

  it("says what the page shows, and how much of it was looked at", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("open");
    const news = (step: string, phase: string) => f.hear("page", JSON.stringify({ step, phase, seen: 2, of: 9 }));
    news("edit", "view");
    expect(screen.getByRole("heading").textContent).toBe("Open your note");
    news("open", "view");
    expect(screen.getByRole("heading").textContent).toBe("Your note’s quick actions");
    expect(screen.getByText("2 of 9 looked at")).toBeTruthy();
  });

  it("lists the board’s keys, and counts a note made while trying things as practice", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("board");
    expect(screen.getByText("Ctrl + wheel")).toBeTruthy();
    f.notes.push(note("made on the board"));
    await act(() => new Promise((r) => setTimeout(r, 700)));
    // Making one is not what finishes this step.
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    click("Quit");
    expect(screen.getByText(/You made 1 practice note/)).toBeTruthy();
  });

  it("opens the board for someone who skipped opening it, and ends after leaving", async () => {
    const f = fake();
    render(<GuideCard host={f.host} guide={f.guide} />);
    await walkTo("board");
    expect(f.host.enterFocus).toHaveBeenCalled();
    await act(async () => click("Skip step"));
    f.leaveFocus();
    await act(async () => click("Next"));
    expect(screen.getByRole("heading").textContent).toBe("Your turn");
    click("Close");
    expect(f.guide.close).toHaveBeenCalled();
  });
});

describe("the guide's steps", () => {
  it("each page step has something to light and a way to be done", () => {
    for (const step of STEPS) {
      if (step.done.by === "page") expect(SCENES[step.id]?.done, step.id).toBeTypeOf("function");
      if (step.place === "app") expect(SCENES[step.id], step.id).toBeTruthy();
    }
    expect(new Set(STEPS.map((step) => step.id)).size).toBe(STEPS.length);
  });

  it("every step has a voice line", () => {
    expect(STEPS.filter((step) => !lineFor(step.id)).map((step) => step.id)).toEqual([]);
    expect(lineFor("end")).toBeTruthy();
  });
});

describe("the guide's light", () => {
  it("rings the step's control, says when it is used, and goes out at the end", async () => {
    const f = fake();
    f.guide.now.mockResolvedValue({ kind: "step", value: "notes", note: null });
    __setPlatform(f.host);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20, 80, 30));
    useNotes.setState({ view: "home" });
    const { container } = render(
      <>
        <nav aria-label="Views">
          <button type="button">Your Notes</button>
        </nav>
        <GuideLight own />
      </>,
    );
    const light = () => container.querySelector<HTMLElement>("[data-guide-light]");
    await waitFor(() => expect(container.querySelectorAll("[data-guide-light] .is-line").length).toBe(1));
    expect(f.guide.tell).not.toHaveBeenCalledWith("did", expect.anything());
    act(() => useNotes.setState({ view: "notes" }));
    await waitFor(() => expect(f.guide.tell).toHaveBeenCalledWith("did", "notes"));
    f.hear("step", "");
    expect(light()).toBeNull();
    vi.restoreAllMocks();
  });

  it("takes the card's picture when it is dragged in, on its own step only", async () => {
    const f = fake();
    f.guide.now.mockResolvedValue({ kind: "step", value: "picture", note: null });
    __setPlatform(f.host);
    const notes = vi.fn();
    render(
      <div data-testid="note">
        <GuideLight own />
      </div>,
    );
    window.addEventListener("dragover", notes);
    const drag = (types: string[]) => {
      const event = new Event("dragover", { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer: { types, dropEffect: "none" } });
      screen.getByTestId("note").dispatchEvent(event);
      return event.defaultPrevented;
    };
    await waitFor(() => expect(drag([EXAMPLE_DRAG])).toBe(true));
    notes.mockClear();
    expect(drag([EXAMPLE_DRAG])).toBe(true);
    expect(notes).not.toHaveBeenCalled();
    expect(drag(["Files"])).toBe(false);
    f.hear("step", "notes");
    expect(drag([EXAMPLE_DRAG])).toBe(false);
    window.removeEventListener("dragover", notes);
  });

  const dock = (onClick: () => void) => (
    <>
      <nav aria-label="Note actions">
        <button type="button" aria-label="Pin" onClick={onClick} />
        <button type="button" aria-label="Archive" onClick={onClick} />
      </nav>
      <GuideLight own />
    </>
  );

  it("names what is under the mouse, and holds back only what would end the step", async () => {
    const f = fake();
    f.guide.now.mockResolvedValue({ kind: "step", value: "open", note: null });
    __setPlatform(f.host);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 200, 40, 40));
    useNotes.setState({ view: "home" });
    const clicked = vi.fn();
    const { container } = render(dock(clicked));
    await waitFor(() => expect(f.guide.tell).toHaveBeenCalledWith("page", expect.stringContaining('"step":"open"')));
    act(() => useOverlay.setState({ mode: "view", note: note("mine") }));
    await waitFor(() => expect(f.guide.tell).toHaveBeenCalledWith("page", JSON.stringify({ step: "open", phase: "view", seen: 0, of: 2 })));
    expect(f.guide.keepClear).toHaveBeenCalled();

    const pin = screen.getByRole("button", { name: "Pin" });
    document.elementFromPoint = () => pin;
    fireEvent.pointerMove(pin, { clientX: 110, clientY: 210 });
    await waitFor(() => expect(container.querySelector('[data-guide-tip="Pin"]')).toBeTruthy());
    expect(f.guide.tell).toHaveBeenCalledWith("page", JSON.stringify({ step: "open", phase: "view", seen: 1, of: 2 }));
    fireEvent.click(pin);
    expect(clicked).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(clicked).toHaveBeenCalledTimes(1);

    // And nothing is held once the guide is over.
    f.hear("step", "");
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(clicked).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
    act(() => useOverlay.getState().close());
  });

  it("Settings: points at its tab, then tries everything there, guide button held", async () => {
    const f = fake();
    f.guide.now.mockResolvedValue({ kind: "step", value: "settings", note: null });
    __setPlatform(f.host);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20, 80, 30));
    useNotes.setState({ view: "notes" });
    const pressed = vi.fn();
    render(
      <>
        <nav aria-label="Views">
          <button type="button">Settings</button>
        </nav>
        <div data-settings-scroll>
          <section id="settings-about">
            <div data-settings-row>
              Take the guide
              <button type="button" onClick={pressed}>
                Start
              </button>
            </div>
          </section>
        </div>
        <GuideLight own />
      </>,
    );
    const said = (phase: string) =>
      expect(f.guide.tell).toHaveBeenCalledWith("page", expect.stringContaining(`"step":"settings","phase":"${phase}"`));
    await waitFor(() => said(""));
    act(() => useNotes.setState({ view: "settings" }));
    await waitFor(() => said("here"));
    expect(f.guide.tell).not.toHaveBeenCalledWith("did", "settings");
    document.elementFromPoint = () => screen.getByText("Start");
    fireEvent.pointerMove(window, { clientX: 110, clientY: 30 });
    await waitFor(() => expect(document.querySelector('[data-guide-tip="Take the guide"]')).toBeTruthy());
    expect(f.guide.tell).toHaveBeenCalledWith("did", "settings");
    fireEvent.click(screen.getByText("Start"));
    expect(pressed).not.toHaveBeenCalled();
    Reflect.deleteProperty(document, "elementFromPoint");
    vi.restoreAllMocks();
  });

  it("Home: is done once the rest of it was opened and looked at", () => {
    useNotes.setState({ view: "home" });
    const { done, here } = SCENES.home!;
    useHome.setState({ expanded: false });
    expect([done!(3), here!()]).toEqual([false, false]);
    useHome.setState({ expanded: true });
    expect([done!(0), done!(1), here!()]).toEqual([false, true, true]);
    useHome.setState({ expanded: false });
  });

  it("leaves the board's steps to the board, and the rest to Pinlo's window", async () => {
    const f = fake();
    f.guide.now.mockResolvedValue({ kind: "step", value: "board", note: null });
    __setPlatform(f.host);
    render(<GuideLight own />);
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(f.guide.tell).not.toHaveBeenCalled();
    cleanup();
    render(<GuideLight />);
    await waitFor(() => expect(f.guide.tell).toHaveBeenCalledWith("page", expect.stringContaining('"step":"board"')));
  });

  it("the smallest control under the mouse is the one described", () => {
    render(
      <>
        <div data-note-id="a" />
        <div data-note-id="b">
          <button type="button" data-tick="" />
          <p>words</p>
        </div>
      </>,
    );
    expect(tipAt(TIPS.notes, document.querySelector("[data-tick]"))?.tip.name).toBe("Select");
    expect(tipAt(TIPS.notes, screen.getByText("words"))?.tip.name).toBe("A note");
    expect(tipAt(TIPS.notes, document.body)).toBeNull();
  });
});
