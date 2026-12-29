import { describe, expect, it } from "vitest";

import { wellFormed } from "./wellFormed";

describe("wellFormed", () => {
  it("replaces a lone surrogate anywhere in the arguments with U+FFFD", () => {
    const args = {
      patch: { id: "n1", title: "a\ud800b", checklist: [{ id: "c", text: "x\udc00", done: false }] },
      tagIds: ["t\ud83d"],
    };
    expect(wellFormed(args)).toEqual({
      patch: { id: "n1", title: "a�b", checklist: [{ id: "c", text: "x�", done: false }] },
      tagIds: ["t�"],
    });
  });

  it("keeps whole emoji, numbers, booleans and null as they are", () => {
    const args = { title: "🏳️‍🌈 👩🏽‍💻", n: 3, on: true, none: null, missing: undefined };
    expect(wellFormed(args)).toEqual(args);
  });

  it("returns the very same object when nothing needed changing", () => {
    const args = { draft: { title: "fine", body_md: "also fine" }, ids: ["a", "b"] };
    expect(wellFormed(args)).toBe(args);
  });

  it("leaves binary data alone", () => {
    const bytes = new Uint8Array([0xd8, 0x00]);
    expect(wellFormed({ data: bytes }).data).toBe(bytes);
  });
});
