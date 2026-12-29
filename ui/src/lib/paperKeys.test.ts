import { describe, expect, it } from "vitest";

import { paperKeyAction, type PaperKey } from "./paperKeys";

const key = (k: string, mods: Partial<PaperKey> = {}): PaperKey => ({
  key: k,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe("paperKeyAction", () => {
  it("Ctrl+Enter (or Cmd+Enter) saves from either line; Shift+Enter opens the full form", () => {
    expect(paperKeyAction(key("Enter", { ctrlKey: true }), "title")).toBe("save");
    expect(paperKeyAction(key("Enter", { metaKey: true }), "body")).toBe("save");
    expect(paperKeyAction(key("Enter", { shiftKey: true }), "title")).toBe("expand");
    expect(paperKeyAction(key("Enter", { shiftKey: true }), "body")).toBe("expand");
  });

  it("Enter moves title → body, and is the body's own new line", () => {
    expect(paperKeyAction(key("Enter"), "title")).toBe("to-body");
    expect(paperKeyAction(key("Enter"), "body")).toBeNull();
  });

  it("Tab goes title → body, Shift+Tab body → title; the other ways are left alone", () => {
    expect(paperKeyAction(key("Tab"), "title")).toBe("to-body");
    expect(paperKeyAction(key("Tab", { shiftKey: true }), "body")).toBe("to-title");
    expect(paperKeyAction(key("Tab"), "body")).toBeNull();
    expect(paperKeyAction(key("Tab", { shiftKey: true }), "title")).toBeNull();
  });

  it("leaves typing and Alt chords to the field", () => {
    expect(paperKeyAction(key("a"), "title")).toBeNull();
    expect(paperKeyAction(key("Enter", { altKey: true }), "body")).toBeNull();
  });
});
