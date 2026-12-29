import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PinloPlatform } from "../platform";
import { __setPlatform } from "../platform";
import { installTheme, resolveTheme, useTheme } from "./theme";

function mockMatchMedia(light: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const list = {
    matches: light,
    addEventListener: (_: "change", handler: (event: MediaQueryListEvent) => void) =>
      listeners.add(handler),
    removeEventListener: (_: "change", handler: (event: MediaQueryListEvent) => void) =>
      listeners.delete(handler),
  };
  vi.stubGlobal("matchMedia", () => list);
  return {
    flip: (nowLight: boolean) => {
      list.matches = nowLight;
      listeners.forEach((handler) => handler({ matches: nowLight } as MediaQueryListEvent));
    },
  };
}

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

describe("theme preference", () => {
  let storage: ReturnType<typeof mockStorage>;
  // Every install is taken down after its test, so no window listener leaks into the next one.
  let installed: (() => void)[] = [];
  const install = () => {
    const stop = installTheme();
    installed.push(stop);
    return stop;
  };

  beforeEach(() => {
    storage = mockStorage();
    // A host that takes the appearance.* mirror, so no test reaches for the
    // real one (its async import would land in a later test's seam).
    __setPlatform({ setSetting: async () => {} } as unknown as PinloPlatform);
    document.documentElement.removeAttribute("data-theme");
    useTheme.setState({ preference: "system", resolved: "dark" });
  });

  afterEach(() => {
    installed.forEach((stop) => stop());
    installed = [];
    vi.unstubAllGlobals();
    __setPlatform(null);
  });

  it("resolves 'system' from the OS and an explicit choice from itself", () => {
    expect(resolveTheme("system", true)).toBe("light");
    expect(resolveTheme("system", false)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", true)).toBe("dark");
  });

  it("writes the resolved theme to <html> and persists the preference", () => {
    mockMatchMedia(false);
    install();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    useTheme.getState().setPreference("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(storage.getItem("pinlo.theme")).toBe("light");

    // Back to "system" clears the stored value rather than storing the word.
    useTheme.getState().setPreference("system");
    expect(storage.getItem("pinlo.theme")).toBeNull();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("follows an OS change only while the preference is 'system'", () => {
    const media = mockMatchMedia(false);
    const stop = install();

    media.flip(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    useTheme.getState().setPreference("dark");
    media.flip(false);
    media.flip(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    stop();
  });

  it("takes a look another open window chose, without a reopen", () => {
    mockMatchMedia(false);
    useTheme.setState({ typeface: "comfortaa" });
    const stop = install();
    // What the browser tells this window when another one writes the shared storage.
    const fromElsewhere = (key: string, value: string | null) => {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
    };

    fromElsewhere("pinlo.theme", "light");
    expect(useTheme.getState().preference).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    fromElsewhere("pinlo.typeface", "outfit");
    expect(useTheme.getState().typeface).toBe("outfit");
    expect(document.documentElement.getAttribute("data-typeface")).toBe("outfit");

    // Back to "system" over there removes the key; here that is "system", not the shell's word.
    window.__PINLO_APPEARANCE__ = { theme: "light" };
    fromElsewhere("pinlo.theme", null);
    expect(useTheme.getState().preference).toBe("system");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    delete window.__PINLO_APPEARANCE__;

    stop();
    fromElsewhere("pinlo.theme", "light");
    expect(useTheme.getState().preference).toBe("system");
  });

  it("keeps a look that came from the settings in this window's storage, so a later change is heard", () => {
    mockMatchMedia(false);
    useTheme.setState({ preference: "light", resolved: "light", typeface: "outfit" });
    const stop = install();
    expect(storage.getItem("pinlo.theme")).toBe("light");
    expect(storage.getItem("pinlo.typeface")).toBe("outfit");
    stop();
  });

  it("mirrors the theme and typeface into the settings table for the native surfaces", async () => {
    mockMatchMedia(false);
    const writes: [string, string][] = [];
    __setPlatform({
      setSetting: async (key: string, value: string) => void writes.push([key, value]),
    } as unknown as PinloPlatform);
    try {
      useTheme.setState({ preference: "dark", resolved: "dark", typeface: "outfit" });
      install();
      await vi.waitFor(() => expect(writes).toHaveLength(2));
      // Once at startup, as stored: the shell resolves "system" itself.
      expect(writes).toEqual([
        ["appearance.theme", "dark"],
        ["appearance.typeface", "outfit"],
      ]);

      useTheme.getState().setPreference("system");
      useTheme.getState().setTypeface("comfortaa");
      await vi.waitFor(() => expect(writes).toHaveLength(4));
      expect(writes.slice(2)).toEqual([
        ["appearance.theme", "system"],
        ["appearance.typeface", "comfortaa"],
      ]);
    } finally {
      __setPlatform(null);
    }
  });
});

describe("a profile whose webview storage is new", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.__PINLO_APPEARANCE__;
    vi.resetModules();
  });

  it("starts in the look its settings hold when this webview's storage has none", async () => {
    mockStorage();
    window.__PINLO_APPEARANCE__ = { theme: "light", typeface: "outfit" };
    vi.resetModules();
    const { useTheme: fresh } = await import("./theme");
    expect(fresh.getState().preference).toBe("light");
    expect(fresh.getState().typeface).toBe("outfit");
  });

  it("keeps this webview's own choice over the settings", async () => {
    const storage = mockStorage();
    storage.setItem("pinlo.theme", "dark");
    window.__PINLO_APPEARANCE__ = { theme: "light", typeface: "outfit" };
    vi.resetModules();
    const { useTheme: fresh } = await import("./theme");
    expect(fresh.getState().preference).toBe("dark");
    expect(fresh.getState().typeface).toBe("outfit");
  });

  it("takes only words it knows from the shell", async () => {
    mockStorage();
    window.__PINLO_APPEARANCE__ = { theme: "purple", typeface: "papyrus" };
    vi.resetModules();
    const { useTheme: fresh } = await import("./theme");
    expect(fresh.getState().preference).toBe("system");
    expect(fresh.getState().typeface).toBe("comfortaa");
  });
});
