import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../platform";
import type { Note } from "../types";
import { useOverlay } from "./overlay";
import { usePinSession } from "./pin";

const note = (id: string) => ({ id, title: id }) as Note;

afterEach(() => {
  __setPlatform(null);
  useOverlay.getState().close();
  usePinSession.setState({ unlockedNote: null });
});

describe("a locked note", () => {
  const locked = { ...note("l"), locked: true } as Note;

  it("opens on its View, not the form, while the session is locked", () => {
    __setPlatform({ markNoteOpened: async () => undefined } as unknown as PinloPlatform);
    useOverlay.getState().edit(locked);
    expect(useOverlay.getState().mode).toBe("view");
    expect(useOverlay.getState().note?.id).toBe("l");
  });

  const open = () => {
    __setPlatform({ markNoteOpened: async () => undefined } as unknown as PinloPlatform);
    useOverlay.getState().view(locked, [locked, note("next")]);
    usePinSession.setState({ unlockedNote: "l" });
  };

  it("opens the form once the PIN is entered on it", () => {
    open();
    useOverlay.getState().edit(locked);
    expect(useOverlay.getState().mode).toBe("edit");
  });

  it("locks again when it closes, from View or from the form", () => {
    open();
    useOverlay.getState().close();
    expect(usePinSession.getState().unlockedNote).toBeNull();

    open();
    useOverlay.getState().edit(locked);
    useOverlay.getState().close();
    expect(usePinSession.getState().unlockedNote).toBeNull();
    useOverlay.getState().edit(locked);
    expect(useOverlay.getState().mode).toBe("view");
  });

  it("locks again when View steps past it", () => {
    open();
    useOverlay.getState().step(1);
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });

  it("the PIN for one note opens no other", () => {
    open();
    const other = { ...note("other"), locked: true } as Note;
    useOverlay.getState().edit(other);
    expect(useOverlay.getState().mode).toBe("view");
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });

  it("a PIN that lands after the note closed does not open it next time", () => {
    __setPlatform({ markNoteOpened: async () => undefined } as unknown as PinloPlatform);
    usePinSession.setState({ unlockedNote: "l" });
    useOverlay.getState().edit(locked);
    expect(useOverlay.getState().mode).toBe("view");
    expect(usePinSession.getState().unlockedNote).toBeNull();
  });
});

describe("opening a note in an overlay", () => {
  it("records it as opened for Rediscover — on View, Edit and stepping", async () => {
    const markNoteOpened = vi.fn(async () => undefined);
    __setPlatform({ markNoteOpened } as unknown as PinloPlatform);

    useOverlay.getState().view(note("a"), [note("a"), note("b")]);
    useOverlay.getState().step(1);
    useOverlay.getState().edit(note("c"));

    await vi.waitFor(() => expect(markNoteOpened).toHaveBeenCalledTimes(3));
    expect(markNoteOpened.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["a", "b", "c"]);
  });
});
