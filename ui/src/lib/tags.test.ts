import { describe, expect, it } from "vitest";

import type { Note, Tag } from "../types";
import { appLabel } from "./notesView";
import { cleanTagName, isAttachmentTag, matchTags, noteApps, orderForPicking, tagAttachment, tagNameTaken, withAttachment } from "./tags";

const normal: Tag = { id: "n", name: "errands", color: "#9AA88A", kind: "manual" };
const code: Tag = {
  id: "c",
  name: "Coding",
  color: "#C9A27A",
  kind: "app",
  attached_platform: "windows",
  attached_target: "code.exe",
  attached_label: "Code",
};

describe("normal and attachment tags", () => {
  it("reads a tag's one attachment, or none", () => {
    expect(tagAttachment(normal)).toBeNull();
    expect(tagAttachment(code)).toEqual({ platform: "windows", target: "code.exe", label: "Code" });
    expect(isAttachmentTag(code)).toBe(true);
    expect(isAttachmentTag({ ...code, attached_target: null })).toBe(false);
  });

  it("converts either way, the kind following the attachment", () => {
    const attached = withAttachment(normal, { platform: "windows", target: "pinlo-desktop.exe", label: "Pinlo" });
    expect(attached.kind).toBe("app");
    expect(attached.attached_label).toBe("Pinlo");
    const back = withAttachment(attached, null);
    expect(back).toEqual({ ...normal, attached_platform: null, attached_target: null, attached_label: null });
    expect(withAttachment(normal, { platform: "windows", target: "  ", label: "" }).kind).toBe("manual");
  });

  it("finds a name clash without regard to case, ignoring the tag itself", () => {
    expect(tagNameTaken([normal, code], null, " CODING ")).toBe(true);
    expect(tagNameTaken([normal, code], "c", "coding")).toBe(false);
    expect(tagNameTaken([normal, code], null, "")).toBe(false);
    expect(cleanTagName("  ##work ")).toBe("work");
  });

  it("lists the apps a note floats with, once each, its own attachment first", () => {
    const note = {
      id: "x",
      attached_platform: "windows",
      attached_target: "code.exe",
      attached_label: "Code",
    } as Note;
    const pinlo: Tag = { ...code, id: "g", attached_target: "pinlo-desktop.exe", attached_label: "" };
    const tags = new Map([code, pinlo, normal].map((tag) => [tag.id, tag]));
    expect(noteApps(note, ["c", "g", "n"], tags, appLabel)).toEqual([
      { target: "code.exe", label: "Code" },
      { target: "pinlo-desktop.exe", label: "Pinlo" },
    ]);
  });
});

describe("picking tags", () => {
  const t = (id: string, name: string, extra: Partial<Tag> = {}): Tag => ({ id, name, color: "#fff", kind: "manual", ...extra });
  const tags = [t("b", "beta"), t("a", "Alpha"), t("c", "gamma"), t("d", "delta", { attached_platform: "windows", attached_target: "code.exe", attached_label: "Code" })];

  it("orders the ticked first, then the rest, each A–Z without regard to case", () => {
    expect(orderForPicking(tags, new Set(["c", "b"])).map((x) => x.name)).toEqual(["beta", "gamma", "Alpha", "delta"]);
    expect(orderForPicking(tags, new Set()).map((x) => x.name)).toEqual(["Alpha", "beta", "delta", "gamma"]);
  });

  it("matches a name or an attachment tag's app, ignoring case and a leading #", () => {
    expect(matchTags(tags, "").map((x) => x.id)).toEqual(["b", "a", "c", "d"]);
    expect(matchTags(tags, "#AL").map((x) => x.id)).toEqual(["a"]);
    expect(matchTags(tags, "code").map((x) => x.id)).toEqual(["d"]);
    expect(matchTags(tags, "ta").map((x) => x.id)).toEqual(["b", "d"]);
  });
});
