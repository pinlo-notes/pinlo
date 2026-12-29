import { describe, expect, it } from "vitest";

import { chipsThatFit } from "./chipFold";

/** A card's footer shows the chips that fit whole, then "+N". */
describe("chipsThatFit", () => {
  it("keeps every chip when they all fit", () => {
    expect(chipsThatFit([50, 50, 50], 170, 6, 30)).toBe(3);
  });

  it("leaves room for the +N chip when some must go", () => {
    // 50 + 6 + 50 = 106; a third would need 162 + room for "+1" (6 + 30) = 198 > 170.
    expect(chipsThatFit([50, 50, 50, 50], 170, 6, 30)).toBe(2);
  });

  it("never cuts a chip: a first chip wider than the row folds to +N alone", () => {
    expect(chipsThatFit([400, 50], 170, 6, 30)).toBe(0);
  });

  it("with nothing measured yet, shows them all", () => {
    expect(chipsThatFit([], 170, 6, 30)).toBe(0);
    expect(chipsThatFit([0, 0], 0, 6, 30)).toBe(2);
  });
});
