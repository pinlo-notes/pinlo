import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "../types";

/** The runner's `localStorage` is a partial stub; this one is real enough to round-trip. */
function mockStorage() {
  const bag = new Map<string, string>();
  const storage = {
    getItem: (key: string) => bag.get(key) ?? null,
    setItem: (key: string, value: string) => void bag.set(key, value),
    removeItem: (key: string) => void bag.delete(key),
  };
  vi.stubGlobal("localStorage", storage);
  return storage;
}

describe("onboarding dismissal", () => {
  beforeEach(() => {
    mockStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("starts undismissed with nothing stored", async () => {
    const { useOnboarding } = await import("./onboarding");
    expect(useOnboarding.getState().dismissed).toBe(false);
  });

  it("dismiss() persists across a fresh module load", async () => {
    const { useOnboarding } = await import("./onboarding");
    useOnboarding.getState().dismiss();
    expect(useOnboarding.getState().dismissed).toBe(true);

    vi.resetModules();
    const { useOnboarding: reloaded } = await import("./onboarding");
    expect(reloaded.getState().dismissed).toBe(true);
  });

  it("a private window or missing localStorage never throws, and just starts undismissed", async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", undefined);
    const { useOnboarding } = await import("./onboarding");
    expect(useOnboarding.getState().dismissed).toBe(false);
    expect(() => useOnboarding.getState().dismiss()).not.toThrow();
  });
});

/**
 * A brand-new profile gets one sample
 * note that teaches what nobody finds alone. Once, ever, on this device.
 */
describe("the first-run sample note", () => {
  beforeEach(() => {
    mockStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function host(existing: number) {
    return {
      countNotes: vi.fn(async () => existing),
      createNote: vi.fn(async (draft: { title?: string }) => ({ id: "sample", title: draft.title ?? "" }) as unknown as Note),
    };
  }

  it("is written once on an empty profile, as a checklist that teaches the keys", async () => {
    const { ensureSampleNote } = await import("./onboarding");
    const fresh = host(0);
    const [first, again] = await Promise.all([ensureSampleNote(fresh), ensureSampleNote(fresh)]);
    expect(fresh.createNote).toHaveBeenCalledTimes(1);
    expect(fresh.countNotes).toHaveBeenCalledWith({ state: "all" });
    expect(first?.id ?? again?.id).toBe("sample");

    const draft = fresh.createNote.mock.calls[0]![0] as unknown as {
      title: string;
      checklist: { text: string }[];
      on_desktop: boolean;
    };
    expect(draft.title).toBe("Welcome to Pinlo");
    // It starts on the desktop, so a new
    // install shows its first square and the overlay can be found.
    expect(draft.on_desktop).toBe(true);
    const lines = draft.checklist.map((item) => item.text).join("\n");
    expect(lines).toMatch(/Enter/);
    expect(lines).toMatch(/Ctrl\+Enter/);
    expect(lines).toMatch(/Right-click/);
    expect(lines).toMatch(/on your desktop too/);

    vi.resetModules();
    const { ensureSampleNote: reloaded } = await import("./onboarding");
    const later = host(0);
    expect(await reloaded(later)).toBeNull();
    expect(later.createNote).not.toHaveBeenCalled();
  });

  it("stays off the desktop, and says nothing of it, where there is no desktop", async () => {
    const { sampleNote } = await import("./onboarding");
    const web = sampleNote(false);
    expect(web.on_desktop).toBe(false);
    const lines = (web.checklist ?? []).map((item) => item.text).join("\n");
    expect(lines).toMatch(/Enter/);
    expect(lines).not.toMatch(/desktop/i);
  });

  it("teaches the composer's keys: Ctrl+Enter saves, Shift+Enter opens the full form", async () => {
    const { sampleNote } = await import("./onboarding");
    const lines = (sampleNote(true).checklist ?? []).map((item) => item.text);
    expect(lines[0]).toMatch(/Ctrl\+Enter: it’s saved/);
    expect(lines[1]).toMatch(/^Shift\+Enter opens the full form/);
    expect(lines.join("\n")).not.toMatch(/press Enter|Ctrl\+Enter opens/);
  });

  it("is not written where notes already exist, in any state", async () => {
    const { ensureSampleNote } = await import("./onboarding");
    const used = host(3);
    expect(await ensureSampleNote(used)).toBeNull();
    expect(used.createNote).not.toHaveBeenCalled();
  });

  it("is not written for someone who already finished onboarding (an upgrade)", async () => {
    const { ensureSampleNote, useOnboarding } = await import("./onboarding");
    useOnboarding.getState().dismiss();
    const upgraded = host(0);
    expect(await ensureSampleNote(upgraded)).toBeNull();
    expect(upgraded.createNote).not.toHaveBeenCalled();
  });
});
