import { describe, expect, it } from "vitest";

import { CLASSIC_EMOTICONS, cleanEmoji, graphemeCount } from "./emoji";

describe("a note's emoji: an emoji, a kaomoji or a classic emoticon", () => {
  it("keeps emoji whole", () => {
    expect(cleanEmoji("🛒")).toBe("🛒");
    expect(cleanEmoji(" 👨‍👩‍👧‍👦 ")).toBe("👨‍👩‍👧‍👦");
    expect(cleanEmoji("👍🏽")).toBe("👍🏽");
    expect(graphemeCount("👍🏽")).toBe(1);
  });

  it("keeps a kaomoji and a classic emoticon whole, inner spaces and all", () => {
    expect(cleanEmoji("(╯°□°)╯︵ ┻━┻")).toBe("(╯°□°)╯︵ ┻━┻");
    expect(cleanEmoji(":-)")).toBe(":-)");
    expect(cleanEmoji("<3")).toBe("<3");
    for (const face of CLASSIC_EMOTICONS) expect(cleanEmoji(face)).toBe(face);
  });

  it("is none when blank, and capped without cutting a character", () => {
    expect(cleanEmoji("")).toBeNull();
    expect(cleanEmoji("   ")).toBeNull();
    const long = cleanEmoji("🛒".repeat(40))!;
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(64);
    expect(long).toBe("🛒".repeat(16));
    expect(graphemeCount(cleanEmoji("x".repeat(40))!)).toBe(24);
  });
});
