import { describe, expect, it } from "vitest";

import { isNarrow } from "./narrow";

describe("isNarrow", () => {
  it("is narrow below 900 wide", () => {
    expect(isNarrow(480)).toBe(true);
    expect(isNarrow(880)).toBe(true);
    expect(isNarrow(899)).toBe(true);
  });

  it("keeps the wide page from 900 up", () => {
    expect(isNarrow(900)).toBe(false);
    expect(isNarrow(1000)).toBe(false);
    expect(isNarrow(1440)).toBe(false);
  });
});
