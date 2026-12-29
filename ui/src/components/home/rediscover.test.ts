import { describe, expect, it } from "vitest";

import type { Note } from "../../types";
import { ageWords, choose, fromLabel, rediscoverable, rediscoverLine, skip, UNOPENED_FOR } from "./rediscover";

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 1, 12).getTime();

function note(id: string, over: Partial<Note> = {}): Note {
  return { id, title: id, pinned: false, created_at: NOW - 60 * DAY, opened_at: null, ...over } as Note;
}

describe("rediscoverable", () => {
  it("takes unpinned notes not opened for four weeks; never opened counts from when written", () => {
    const notes = [
      note("old"),
      note("pinned", { pinned: true }),
      note("opened lately", { opened_at: NOW - 3 * DAY }),
      note("opened long ago", { opened_at: NOW - UNOPENED_FOR }),
      note("new", { created_at: NOW - 10 * DAY }),
    ];
    expect(rediscoverable(notes, NOW).map((n) => n.id)).toEqual(["old", "opened long ago"]);
  });
});

describe("choose and skip", () => {
  const a = note("a");
  const b = note("b");
  const c = note("c");

  it("lands on a candidate by the seed, leaving out the skipped", () => {
    expect(choose([a, b, c], new Set(), 0)!.id).toBe("a");
    expect(choose([a, b, c], new Set(), 0.99)!.id).toBe("c");
    expect(choose([a, b, c], new Set(["a"]), 0)!.id).toBe("b");
    expect(choose([], new Set(), 0.5)).toBeNull();
  });

  it("starts a new round once all were skipped, without the one just shown", () => {
    let skipped = skip([a, b], new Set(), "a");
    expect([...skipped]).toEqual(["a"]);
    skipped = skip([a, b], skipped, "b");
    expect([...skipped]).toEqual(["b"]);
    expect(choose([a, b], skipped, 0.99)!.id).toBe("a");
  });
});

describe("the words", () => {
  it("says how long ago, in words", () => {
    expect(ageWords(NOW - 35 * DAY, NOW)).toBe("five weeks ago");
    expect(ageWords(NOW - 1 * DAY, NOW)).toBe("one day ago");
    expect(ageWords(NOW - 100 * DAY, NOW)).toBe("three months ago");
    expect(ageWords(NOW - 800 * DAY, NOW)).toBe("two years ago");
  });

  it("reads like the reference", () => {
    const written = note("r", { created_at: new Date(2026, 7, 24).getTime() });
    expect(fromLabel(written, NOW, "en-GB")).toBe("From 24 Aug");
    expect(fromLabel(written, NOW, "en-US")).toBe("From Aug 24");
    expect(rediscoverLine(note("r", { created_at: NOW - 35 * DAY }), NOW)).toBe(
      "Written five weeks ago and not opened since.",
    );
    expect(rediscoverLine(note("r", { opened_at: NOW - 30 * DAY }), NOW)).toBe(
      "Written eight weeks ago; last opened or edited four weeks ago.",
    );
    expect(fromLabel(note("y", { created_at: new Date(2025, 0, 5).getTime() }), NOW, "en-GB")).toBe("From 5 Jan 2025");
    expect(fromLabel(note("y", { created_at: new Date(2025, 0, 5).getTime() }), NOW, "en-US")).toBe("From Jan 5, 2025");
  });
});
