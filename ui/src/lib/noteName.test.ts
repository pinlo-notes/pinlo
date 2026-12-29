import { describe, expect, it } from "vitest";

import type { Note } from "../types";
import { noteName, textAfterName } from "./noteName";

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: "n",
    kind: "simple",
    title: "",
    body_md: "",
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
    device_id: "t",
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

const item = (text: string, done = false) => ({ id: text, text, done });

/** The maintainer's option D: what a note with no title is called, and that it is not a title it was given. */
describe("noteName", () => {
  it("a note's own title is its name", () => {
    expect(noteName(note({ title: "Groceries" }))).toEqual({ text: "Groceries", derived: false });
  });

  it("a title that is only a web address reads shorter, as before", () => {
    expect(noteName(note({ title: "https://example.com/a/b/c" })).text).toBe("example.com › …/b/c");
  });

  it("no title: the text's first line", () => {
    expect(noteName(note({ body_md: "\n  This is a message\nmididuck is awesome!!!" }))).toEqual({ text: "This is a message", derived: true });
  });

  it("a Complex note's first line without its Markdown marks", () => {
    expect(noteName(note({ kind: "complex", body_md: "## **Plan** for _Friday_\n\n- one" })).text).toBe("Plan for Friday");
  });

  it("a long first line is cut at a word, about 40 characters, with …", () => {
    const text = noteName(note({ body_md: "The quick brown fox jumps over the lazy dog and keeps on running far away" })).text;
    expect(text).toBe("The quick brown fox jumps over the lazy…");
    expect(text.length).toBeLessThanOrEqual(41);
  });

  it("no text: the first checklist item, and how many more", () => {
    expect(noteName(note({ checklist: [item(""), item("Oat milk"), item("Eggs"), item("Bread", true)] }))).toEqual({ text: "Oat milk +2 more", derived: true });
    expect(noteName(note({ checklist: [item("Oat milk")] })).text).toBe("Oat milk");
  });

  it("no text or checklist: the pictures", () => {
    const image = { id: "i", file: "f.png", width: 1, height: 1 };
    expect(noteName(note({ images: [image] }))).toEqual({ text: "1 picture", derived: true });
    expect(noteName(note({ images: [image, image, image] })).text).toBe("3 pictures");
  });

  it("nothing at all: Empty note", () => {
    expect(noteName(note())).toEqual({ text: "Empty note", derived: true });
  });

  it("a locked note gives nothing away", () => {
    const locked = note({ locked: true, body_md: "PIN 4821" });
    expect(noteName(locked)).toEqual({ text: "Locked note", derived: true });
    // A title it was given is not a secret.
    expect(noteName(note({ locked: true, title: "Bank" })).text).toBe("Bank");
  });
});

describe("textAfterName", () => {
  it("leaves out the first written line, keeps the rest as typed", () => {
    expect(textAfterName("\n  Call Sam\n\nabout the hall\n  by Friday\n")).toBe("about the hall\n  by Friday");
    expect(textAfterName("Call Sam")).toBe("");
  });
});

describe("a huge note", () => {
  it("is named from its first line without reading the rest", () => {
    const body = "Server log\n" + "x".repeat(5_000_000);
    expect(noteName(note({ body_md: body }))).toEqual({ text: "Server log", derived: true });
  });

  it("cuts one enormous first line like any long one", () => {
    expect(noteName(note({ body_md: "word ".repeat(1_000_000) })).text.length).toBeLessThanOrEqual(41);
  });
});
