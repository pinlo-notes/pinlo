import { describe, expect, it } from "vitest";

import { noteKeyAction } from "./noteKeys";

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({ key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...extra });

/** The keys on a focused note in Your Notes' list and cards. */
describe("noteKeyAction", () => {
  it("moves with J / K and the arrows, Home and End", () => {
    expect(noteKeyAction(key("j"))).toBe("next");
    expect(noteKeyAction(key("ArrowDown"))).toBe("next");
    expect(noteKeyAction(key("k"))).toBe("prev");
    expect(noteKeyAction(key("ArrowUp"))).toBe("prev");
    expect(noteKeyAction(key("Home"))).toBe("first");
    expect(noteKeyAction(key("End"))).toBe("last");
  });

  it("ticks with X, a range with Shift+X", () => {
    expect(noteKeyAction(key("x"))).toBe("tick");
    expect(noteKeyAction(key("X", { shiftKey: true }))).toBe("range");
  });

  it("Enter edits, Space views, P pins, A archives, Del trashes", () => {
    expect(noteKeyAction(key("Enter"))).toBe("edit");
    expect(noteKeyAction(key("e"))).toBe("edit");
    expect(noteKeyAction(key("E"))).toBe("edit");
    expect(noteKeyAction(key(" "))).toBe("view");
    expect(noteKeyAction(key("p"))).toBe("pin");
    expect(noteKeyAction(key("a"))).toBe("archive");
    expect(noteKeyAction(key("Delete"))).toBe("trash");
  });

  it("leaves a key with Ctrl, Alt or Win to the app, and anything else alone", () => {
    expect(noteKeyAction(key("a", { ctrlKey: true }))).toBeNull();
    expect(noteKeyAction(key("j", { altKey: true }))).toBeNull();
    expect(noteKeyAction(key("p", { metaKey: true }))).toBeNull();
    expect(noteKeyAction(key("n"))).toBeNull();
    expect(noteKeyAction(key("/"))).toBeNull();
  });

  it("left / right are left to the cards, which move by where each card is", () => {
    expect(noteKeyAction(key("ArrowLeft"))).toBeNull();
    expect(noteKeyAction(key("ArrowRight"))).toBeNull();
  });
});
