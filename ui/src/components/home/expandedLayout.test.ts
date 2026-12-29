import { describe, expect, it } from "vitest";

import { stageScale } from "../../lib/stage";
import { expandedLayout } from "./expandedLayout";

const at = (w: number, h: number) => expandedLayout(w, stageScale(w, h));

describe("expandedLayout", () => {
  it("keeps the drawn rows at full screen and in any 16:9 or wider window", () => {
    for (const [w, h] of [
      [1920, 1032],
      [1920, 1080],
      [1280, 720],
      [2560, 1080],
      [1264, 1023],
    ] as const) {
      expect(at(w, h)).toMatchObject({ stacked: false, checklistColumns: 2 });
    }
  });

  it("stacks the rows once the window is narrower than they were drawn for", () => {
    expect(at(944, 1023).stacked).toBe(true);
    expect(at(464, 1023).stacked).toBe(true);
  });

  it("keeps two checklist cards a line while stacked if they fit, else one", () => {
    expect(at(944, 1023).checklistColumns).toBe(2);
    expect(at(464, 1023).checklistColumns).toBe(1);
  });
});
