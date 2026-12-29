import { describe, expect, it } from "vitest";

import type { LeftDesktop, Note, NoteTag, Tag } from "../../types";
import { desktopView, squareLetters } from "./desktopView";

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    title: id,
    body_md: "",
    on_desktop: false,
    overlay_open: false,
    created_at: 0,
    attached_target: null,
    attached_label: null,
    ...over,
  } as unknown as Note;
}

const krita: Tag = { id: "t-krita", name: "Krita", color: "#C9A0B8", kind: "app", attached_target: "krita.exe", attached_label: "Krita" } as Tag;

describe("squareLetters (the overlay's two letters)", () => {
  it("is the title's first two, the first upper cased; else the body's", () => {
    expect(squareLetters("groceries", "")).toBe("Gr");
    expect(squareLetters("  ", "  - milk")).toBe("Mi");
    expect(squareLetters("", "")).toBe("Un");
  });
});

describe("desktopView (On the desktop)", () => {
  const base = {
    left: [] as LeftDesktop[],
    tags: [krita],
    noteTags: [] as NoteTag[],
    foreground: "explorer.exe",
    overlayVisible: true,
  };

  it("kept on the desktop: always showing, a square or an open card, oldest first", () => {
    const view = desktopView({
      ...base,
      notes: [note("b", { on_desktop: true, created_at: 2, overlay_open: true }), note("a", { on_desktop: true, created_at: 1 })],
    });
    expect(view.desktop.map((row) => [row.note.id, row.status, row.live])).toEqual([
      ["a", "Square", true],
      ["b", "Open card", true],
    ]);
    expect(view.meta).toBe("2 showing");
  });

  it("kept on the desktop and attached to an app still shows all the time (the overlay's rule)", () => {
    const view = desktopView({
      ...base,
      notes: [note("brush", { on_desktop: true, attached_target: "krita.exe", attached_label: "Krita" })],
    });
    expect(view.desktop[0]!.live).toBe(true);
    expect(view.apps).toHaveLength(0);
  });

  it("attached to an app and not kept: comes up with that app, directly or by an attachment tag", () => {
    const view = desktopView({
      ...base,
      notes: [note("direct", { attached_target: "Paint.exe", attached_label: "Paint" }), note("tagged")],
      noteTags: [{ note_id: "tagged", tag_id: "t-krita" }],
    });
    expect(view.apps.map((row) => [row.note.id, row.status, row.live])).toEqual([
      ["direct", "Comes up with Paint", false],
      ["tagged", "Comes up with Krita", false],
    ]);
    expect(view.meta).toBe("0 showing · 2 come up with apps");
  });

  it("with its app in front it is showing, in any capitals", () => {
    const view = desktopView({
      ...base,
      foreground: "KRITA.EXE",
      notes: [note("tagged")],
      noteTags: [{ note_id: "tagged", tag_id: "t-krita" }],
    });
    expect(view.apps[0]).toMatchObject({ status: "Showing, Krita is in front", live: true });
    expect(view.meta).toBe("1 showing");
  });

  it("a couple recently taken off, newest first, not counted", () => {
    const view = desktopView({
      ...base,
      notes: [note("x"), note("y"), note("z"), note("back", { on_desktop: true })],
      left: [
        { note_id: "y", at: 30 },
        { note_id: "back", at: 25 },
        { note_id: "x", at: 20 },
        { note_id: "z", at: 10 },
      ],
    });
    expect(view.off.map((row) => [row.note.id, row.status])).toEqual([
      ["y", "Taken off"],
      ["x", "Taken off"],
    ]);
    expect(view.meta).toBe("1 showing");
  });

  it("with the overlay hidden, nothing is showing", () => {
    const view = desktopView({ ...base, overlayVisible: false, notes: [note("a", { on_desktop: true })] });
    expect(view.desktop[0]).toMatchObject({ status: "Hidden with the rest", live: false });
    expect(view.meta).toBe("All hidden");
  });
});
