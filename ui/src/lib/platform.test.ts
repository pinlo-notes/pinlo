import { describe, expect, it } from "vitest";

import { CURRENT_PLATFORM, isOwnApp, platformFromShell } from "./platform";
import { appLabel } from "./notesView";

describe("the platform the shell names", () => {
  it("is Windows' outside the shell, where the UI was written", () => {
    expect(CURRENT_PLATFORM).toBe("windows");
  });

  it("takes the shell's own words and nothing else", () => {
    expect(platformFromShell("linux")).toBe("linux");
    expect(platformFromShell("macos")).toBe("macos");
    expect(platformFromShell("unsupported")).toBe("unsupported");
    expect(platformFromShell("windows")).toBe("windows");
    expect(platformFromShell(undefined)).toBe("windows");
    expect(platformFromShell("Linux")).toBe("windows");
  });
});

describe("Pinlo's own app", () => {
  it("is known by its .exe on Windows and its window class on Linux", () => {
    expect(isOwnApp("pinlo-desktop.exe")).toBe(true);
    expect(isOwnApp("Pinlo-desktop")).toBe(true);
    expect(isOwnApp("pinlo")).toBe(false);
    expect(isOwnApp("PINLO-DESKTOP.EXE")).toBe(true);
    expect(isOwnApp("code.exe")).toBe(false);
  });

  it("is labelled Pinlo either way", () => {
    expect(appLabel("pinlo-desktop.exe")).toBe("Pinlo");
    expect(appLabel("Pinlo-desktop")).toBe("Pinlo");
    expect(appLabel("firefox")).toBe("Firefox");
  });
});
