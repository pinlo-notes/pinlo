import { describe, expect, it } from "vitest";

import { FLOAT_K_MIN, FORM_SIZE, floatScale, floatWindowSize } from "./floatingNote";
import { K_MAX } from "./stage";

describe("the floating New note window's scale", () => {
  it("a window sized for a scale draws the form at that scale", () => {
    for (const kind of ["simple", "complex"] as const) {
      const size = floatWindowSize(kind, 0.9);
      expect(floatScale(kind, size.width, size.height)).toBeCloseTo(0.9, 2);
    }
  });

  it("the shorter side sets it: a wide window grows the paper, not the text", () => {
    const k = floatScale("simple", 2000, FORM_SIZE.simple.height * 0.8);
    expect(k).toBeCloseTo(0.8, 5);
  });

  it("stays between the floor and Home's ceiling", () => {
    expect(floatScale("complex", 200, 200)).toBe(FLOAT_K_MIN.complex);
    expect(floatScale("simple", 200, 200)).toBe(FLOAT_K_MIN.simple);
    expect(floatScale("simple", 8000, 8000)).toBe(K_MAX);
  });

  it("the window can't be made smaller than the form at the floor", () => {
    const size = floatWindowSize("simple", 1);
    expect(size.minWidth).toBe(Math.round(FORM_SIZE.simple.width * FLOAT_K_MIN.simple));
    expect(size.minHeight).toBe(Math.round(FORM_SIZE.simple.height * FLOAT_K_MIN.simple));
  });
});
