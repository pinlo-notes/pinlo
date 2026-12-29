import { describe, expect, it } from "vitest";

import { clock, initialSelection, keyMove, MAX_TRIM_SECONDS, moveHandle, nearestHandle, needsTrim, peaks } from "./trim";

describe("the trim limits", () => {
  it("opens the editor only for a file longer than 30 seconds", () => {
    expect(needsTrim(30)).toBe(false);
    expect(needsTrim(12)).toBe(false);
    expect(needsTrim(30.2)).toBe(true);
    expect(initialSelection(75)).toEqual({ start: 0, end: 30 });
  });

  it("keeps a selection to 30 seconds at most, the other handle following", () => {
    const sel = { start: 10, end: 30 };
    expect(moveHandle(sel, "end", 60, 75)).toEqual({ start: 30, end: 60 });
    expect(moveHandle({ start: 40, end: 70 }, "start", 5, 75)).toEqual({ start: 5, end: 35 });
    const moved = moveHandle(sel, "end", 75, 75);
    expect(moved.end - moved.start).toBeLessThanOrEqual(MAX_TRIM_SECONDS);
  });

  it("clamps handles to the file and never lets them cross", () => {
    expect(moveHandle({ start: 10, end: 30 }, "start", -4, 75)).toEqual({ start: 0, end: 30 });
    expect(moveHandle({ start: 50, end: 70 }, "end", 99, 75)).toEqual({ start: 50, end: 75 });
    expect(moveHandle({ start: 10, end: 20 }, "start", 25, 75)).toEqual({ start: 25, end: 25.5 });
    expect(moveHandle({ start: 10, end: 20 }, "end", 3, 75)).toEqual({ start: 2.5, end: 3 });
    expect(moveHandle({ start: 0, end: 30 }, "start", 80, 75)).toEqual({ start: 74.5, end: 75 });
  });

  it("moves a handle with the keyboard", () => {
    const sel = { start: 10, end: 30 };
    expect(keyMove(sel, "start", "ArrowRight", false, 75)).toEqual({ start: 10.5, end: 30 });
    expect(keyMove(sel, "start", "ArrowLeft", true, 75)).toEqual({ start: 5, end: 30 });
    expect(keyMove(sel, "end", "ArrowUp", true, 75)).toEqual({ start: 10, end: 35 });
    expect(keyMove(sel, "end", "End", false, 75)).toEqual({ start: 45, end: 75 });
    expect(keyMove(sel, "start", "Home", false, 75)).toEqual({ start: 0, end: 30 });
    expect(keyMove(sel, "start", "Enter", false, 75)).toBeNull();
  });

  it("picks the nearer handle for a click on the waveform", () => {
    expect(nearestHandle({ start: 10, end: 30 }, 12)).toBe("start");
    expect(nearestHandle({ start: 10, end: 30 }, 50)).toBe("end");
  });

  it("draws the waveform from each slice's loudest sample", () => {
    const channel = new Float32Array(100);
    channel[10] = -0.8;
    channel[60] = 0.4;
    expect(peaks([channel], 4)).toEqual([0.8, 0, 0.4, 0].map((v) => Math.fround(v)));
    expect(peaks([new Float32Array(0)], 3)).toEqual([0, 0, 0]);
  });

  it("says times as minutes and seconds", () => {
    expect(clock(0)).toBe("0:00.0");
    expect(clock(65.54)).toBe("1:05.5");
    expect(clock(12)).toBe("0:12.0");
  });
});
