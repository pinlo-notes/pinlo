import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

// Tauri resolves a command that returns `()` to `null`, not `undefined`: the
// mock does exactly what the real `invoke` did in the running app.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { useSettingsSave } from "../store/settingsSave";
import { tauriPlatform } from "./tauri";

/** Every method of `tauri.ts` that wraps an `invoke<void>`. */
function voidMethods(): string[] {
  const source = readFileSync(resolve("src/platform/tauri.ts"), "utf8");
  const pattern = /(\w+):\s*\([^)]*\)\s*=>\s*invoke<void>/g;
  return [...source.matchAll(pattern)].map((match) => match[1] ?? "");
}

describe("the Tauri platform's void commands", () => {
  it("finds them at all", () => {
    expect(voidMethods()).toContain("setSetting");
    expect(voidMethods().length).toBeGreaterThan(20);
  });

  it("resolve to undefined, never Tauri's null", async () => {
    // The guide's are a group of their own.
    const methods = { ...tauriPlatform, ...tauriPlatform.guide } as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of voidMethods()) {
      await expect(methods[name]?.(), name).resolves.toBeUndefined();
    }
  });

  it("a saved setting is not read as a failed save", async () => {
    // `track` returns null only when the write threw; the focus-screens switch
    // flipped itself back on null, so it stuck on whatever was stored.
    const saved = await useSettingsSave.getState().track(() => tauriPlatform.setSetting("focus.all_screens", "true"));
    expect(saved).not.toBeNull();
    expect(useSettingsSave.getState().error).toBeNull();
  });
});

// A Word export is set in the typeface picked in Appearance, and
// Export everything sends how to split it.
describe("the Tauri platform's exports", () => {
  it("send the picked typeface, and the grouping when there is one", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const { useTheme } = await import("../store/theme");
    const mock = vi.mocked(invoke);
    useTheme.setState({ typeface: "outfit" });

    await tauriPlatform.exportAll("word", "/out", undefined, "per_tag");
    expect(mock).toHaveBeenLastCalledWith("export_all", { format: "word", folder: "/out", pin: null, grouping: "per_tag", typeface: "outfit" });
    await tauriPlatform.exportAll("markdown", "/out");
    expect(mock).toHaveBeenLastCalledWith("export_all", { format: "markdown", folder: "/out", pin: null, grouping: null, typeface: "outfit" });

    useTheme.setState({ typeface: "comfortaa" });
    await tauriPlatform.exportNote("n1", "google_docs", "/out/a.docx");
    expect(mock).toHaveBeenLastCalledWith("export_note", { id: "n1", format: "google_docs", path: "/out/a.docx", typeface: "comfortaa" });
    await tauriPlatform.exportNotes(["n1"], "word", "/out");
    expect(mock).toHaveBeenLastCalledWith("export_notes", { ids: ["n1"], format: "word", folder: "/out", typeface: "comfortaa" });
  });
});

describe("a sound's bytes", () => {
  it("are an ArrayBuffer whether the IPC sent one or a plain array of numbers", async () => {
    const { asArrayBuffer } = await import("./tauri");
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    expect(asArrayBuffer(buffer)).toBe(buffer);
    expect(Array.from(new Uint8Array(asArrayBuffer([82, 73, 70, 70])))).toEqual([82, 73, 70, 70]);
    expect(Array.from(new Uint8Array(asArrayBuffer(new Uint8Array([9, 8, 7]).subarray(1))))).toEqual([8, 7]);
    expect(asArrayBuffer(null).byteLength).toBe(0);
  });
});
