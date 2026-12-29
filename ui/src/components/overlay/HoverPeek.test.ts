import { describe, expect, it } from "vitest";

import { peekPlacement } from "./HoverPeek";

/** The hover peek opens below a card when it does not fit above. */
describe("where the hover peek opens", () => {
  it("above the card when a readable peek fits there, as drawn", () => {
    expect(peekPlacement({ top: 700, bottom: 900 }, 1000, 1)).toEqual({ side: "above", bodyMax: 380 });
    // Less than a full peek above, but still readable: still above.
    expect(peekPlacement({ top: 400, bottom: 600 }, 1000, 1)).toEqual({ side: "above", bodyMax: 174 });
  });

  it("below the card when it is near the top of the window (scrolled, or a small window)", () => {
    const placed = peekPlacement({ top: 60, bottom: 260 }, 720, 1);
    expect(placed.side).toBe("below");
    expect(placed.bodyMax).toBe(234);
    // Its body never reaches past the window's bottom.
    expect(260 + 18 + 200 + placed.bodyMax).toBeLessThanOrEqual(720 - 8);
  });

  it("on the roomier side when neither fits well", () => {
    expect(peekPlacement({ top: 300, bottom: 450 }, 720, 1).side).toBe("above");
    expect(peekPlacement({ top: 230, bottom: 300 }, 720, 1).side).toBe("below");
  });

  it("scales with the stage", () => {
    expect(peekPlacement({ top: 700, bottom: 900 }, 1000, 0.5)).toEqual({ side: "above", bodyMax: 190 });
  });

  it("leaves room for a title on two lines", () => {
    const one = peekPlacement({ top: 400, bottom: 600 }, 1000, 1);
    const two = peekPlacement({ top: 400, bottom: 600 }, 1000, 1, 2);
    expect(one.bodyMax - two.bodyMax).toBe(32);
  });
});
