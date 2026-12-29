import { describe, expect, it } from "vitest";

import { currentSection, type SectionTop } from "./scrollSpy";

const SECTIONS: SectionTop[] = [
  { id: "appearance", top: 130 },
  { id: "tags", top: 600 },
  { id: "reminders", top: 900 },
  { id: "about", top: 2400 },
];
const view = (scrollTop: number) => ({ scrollTop, viewHeight: 900, scrollHeight: 2600 });

describe("currentSection", () => {
  it("is the first section at the top of the page", () => {
    expect(currentSection(SECTIONS, view(0))).toBe("appearance");
  });

  it("moves on once a section's top passes a third of the way down the view", () => {
    // line = scrollTop + 300
    expect(currentSection(SECTIONS, view(299))).toBe("appearance");
    expect(currentSection(SECTIONS, view(300))).toBe("tags");
    expect(currentSection(SECTIONS, view(650))).toBe("reminders");
  });

  it("is the last section at the very bottom, even when its top never reaches the line", () => {
    expect(currentSection(SECTIONS, view(1698))).toBe("reminders");
    expect(currentSection(SECTIONS, view(1699))).toBe("about");
  });

  it("keeps a clicked section current while the page stays where the jump left it", () => {
    const jump = { id: "tags", scrollTop: 1700 };
    expect(currentSection(SECTIONS, view(1700), jump)).toBe("tags");
    expect(currentSection(SECTIONS, view(1600), jump)).toBe("reminders");
  });

  it("ignores a jump to a section the page no longer has", () => {
    expect(currentSection(SECTIONS, view(0), { id: "gone", scrollTop: 0 })).toBe("appearance");
  });

  it("has nothing to highlight on an empty page", () => {
    expect(currentSection([], view(0))).toBeNull();
  });

  it("is the first section on a page too short to scroll", () => {
    expect(currentSection(SECTIONS, { scrollTop: 0, viewHeight: 900, scrollHeight: 900 })).toBe("appearance");
  });
});
