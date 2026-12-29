import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Section } from "../../lib/notesView";
import type { Note } from "../../types";
import { FIRST_CHUNK, chunkSections, useChunkedSections } from "./useChunkedSections";

const notes = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }) as Note);
const section = (key: string, n: number): Section => ({ key, label: key, notes: notes(key, n) });
const drawn = (sections: Section[]) => sections.reduce((sum, s) => sum + s.notes.length, 0);

describe("chunkSections", () => {
  it("draws at most the budget, keeping each part section's full count for its heading", () => {
    const shown = chunkSections([section("pinned", 10), section("rest", 500), section("later", 5)], [], 60);
    expect(shown.map((s) => [s.key, s.notes.length, s.total])).toEqual([
      ["pinned", 10, undefined],
      ["rest", 50, 500],
    ]);
  });

  it("does not spend the budget on a folded section", () => {
    const shown = chunkSections([section("pinned", 100), section("rest", 30)], ["pinned"], 20);
    expect(shown.map((s) => s.key)).toEqual(["pinned", "rest"]);
    expect(shown[1]!.notes).toHaveLength(20);
  });
});

describe("useChunkedSections", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] }));
  afterEach(() => vi.useRealTimers());

  const big = [section("rest", 871)];
  /** One frame at a time, letting each re-render ask for the next. */
  const drawAll = async () => {
    for (let i = 0; i < 20; i++) await act(async () => void vi.advanceTimersByTime(20));
  };

  it("draws a first screenful, then the rest in doubling chunks", async () => {
    const { result } = renderHook(() => useChunkedSections(big, [], "cards"));
    expect(drawn(result.current)).toBe(FIRST_CHUNK);
    await act(async () => void vi.advanceTimersByTime(20));
    expect(drawn(result.current)).toBe(FIRST_CHUNK * 2);
    await drawAll();
    expect(result.current).toBe(big);
  });

  it("draws a small list whole at once", () => {
    const small = [section("rest", 12)];
    const { result } = renderHook(() => useChunkedSections(small, [], "cards"));
    expect(result.current).toBe(small);
  });

  it("starts over for another layout, and not for an edit", async () => {
    const { result, rerender } = renderHook(({ sections, layout }) => useChunkedSections(sections, [], layout), {
      initialProps: { sections: big, layout: "cards" },
    });
    await drawAll();
    const edited = [section("rest", 871)];
    rerender({ sections: edited, layout: "cards" });
    expect(result.current).toBe(edited);
    rerender({ sections: edited, layout: "list" });
    expect(drawn(result.current)).toBe(FIRST_CHUNK);
  });
});
