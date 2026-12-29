import { afterEach, describe, expect, it, vi } from "vitest";

import { __resetImagesFolder } from "./images";
import { keepNewNoteDraft, keptNewNoteDraft, restoreNewNoteDraft } from "./newNoteDraft";
import { blankFields } from "../store/overlay";

const KEY = "pinlo.newNoteDraft";

function draft(overrides: Partial<ReturnType<typeof blankFields>> = {}) {
  return { ...blankFields("#E8C86A"), ...overrides };
}

afterEach(() => {
  localStorage.clear();
  __resetImagesFolder();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("the desktop New note window's kept draft", () => {
  it("keeps a draft with something in it, and clears an empty one", () => {
    keepNewNoteDraft(draft({ title: "Half a thought" }));
    expect(keptNewNoteDraft("#9FB5C4")).toMatchObject({ title: "Half a thought", color: "#E8C86A" });

    keepNewNoteDraft(draft());
    expect(localStorage.getItem(KEY)).toBeNull();
    keepNewNoteDraft(draft({ body_md: "x" }));
    keepNewNoteDraft(null);
    expect(keptNewNoteDraft("#9FB5C4")).toBeNull();
  });

  it("reads anything else stored there as no draft", () => {
    for (const stored of ["not json", "null", "[]", "42", '{"title": 7}', '{"kind": "huge", "title": "x"}', "{}"]) {
      localStorage.setItem(KEY, stored);
      expect(keptNewNoteDraft("#9FB5C4"), stored).toBeNull();
    }
  });

  it("fills what an older draft lacks from a blank one", () => {
    localStorage.setItem(KEY, JSON.stringify({ kind: "simple", title: "Old shape", body_md: "", checklist: [] }));
    expect(keptNewNoteDraft("#9FB5C4")).toMatchObject({ title: "Old shape", images: [], tag_ids: [], color: "#9FB5C4" });
  });

  it("drops a picture that no longer loads, and keeps the rest of the draft", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      convertFileSrc: (path: string) => `http://asset.localhost/${path}`,
    };
    __resetImagesFolder("C:/images");
    const kept = { id: "a", file: "kept.png", width: 10, height: 10 };
    const swept = { id: "b", file: "swept.png", width: 10, height: 10 };
    keepNewNoteDraft(draft({ title: "With pictures", images: [kept, swept] }));
    const loads = vi.fn(async (url: string) => !url.includes("swept"));

    const restored = await restoreNewNoteDraft("#9FB5C4", loads);
    expect(loads).toHaveBeenCalledTimes(2);
    expect(restored?.images).toEqual([kept]);
    expect(restored?.title).toBe("With pictures");
  });

  it("a draft that was only a picture that is gone comes back as none", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      convertFileSrc: (path: string) => `http://asset.localhost/${path}`,
    };
    __resetImagesFolder("C:/images");
    keepNewNoteDraft(draft({ images: [{ id: "b", file: "swept.png", width: 10, height: 10 }] }));
    expect(await restoreNewNoteDraft("#9FB5C4", async () => false)).toBeNull();
  });
});
