import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The desktop platform, as a marker: the real one needs Tauri's runtime.
const desktop = vi.hoisted(() => ({ name: "tauri" }) as const);
vi.mock("./tauri", () => ({ tauriPlatform: desktop }));

import { __setPlatform, platform, providePlatform, type PinloPlatform } from "./index";

/** A platform a host page would hand in (the website's demo). */
function hostPlatform(): PinloPlatform {
  return { name: "web" } as unknown as PinloPlatform;
}

function enterDesktopApp(): void {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
}

function leaveDesktopApp(): void {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
}

beforeEach(() => {
  __setPlatform(null);
  leaveDesktopApp();
});

afterEach(() => {
  __setPlatform(null);
  leaveDesktopApp();
});

describe("platform() in the desktop app", () => {
  it("is the Tauri platform, as before", async () => {
    enterDesktopApp();
    await expect(platform()).resolves.toBe(desktop);
  });

  it("is resolved once and kept", async () => {
    enterDesktopApp();
    const first = await platform();
    leaveDesktopApp();
    await expect(platform()).resolves.toBe(first);
  });
});

describe("platform() in a browser tab", () => {
  it("still refuses when no host handed one in", async () => {
    await expect(platform()).rejects.toThrow("Pinlo runs in its desktop app only.");
  });

  it("is the platform the host page handed in", async () => {
    const host = hostPlatform();
    providePlatform(host);
    await expect(platform()).resolves.toBe(host);
  });

  it("prefers the handed-in platform even where Tauri is present", async () => {
    enterDesktopApp();
    const host = hostPlatform();
    providePlatform(host);
    await expect(platform()).resolves.toBe(host);
  });

  it("takes the same platform twice without complaint", async () => {
    const host = hostPlatform();
    providePlatform(host);
    expect(() => providePlatform(host)).not.toThrow();
    await expect(platform()).resolves.toBe(host);
  });

  it("refuses a different platform once the screens hold one", async () => {
    const host = hostPlatform();
    providePlatform(host);
    await platform();
    expect(() => providePlatform(hostPlatform())).toThrow(/came too late/);
    await expect(platform()).resolves.toBe(host);
  });

  it("refuses to replace the desktop platform after it resolved", async () => {
    enterDesktopApp();
    await platform();
    expect(() => providePlatform(hostPlatform())).toThrow(/came too late/);
    await expect(platform()).resolves.toBe(desktop);
  });
});
