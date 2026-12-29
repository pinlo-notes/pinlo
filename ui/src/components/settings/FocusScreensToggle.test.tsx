import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform } from "../../platform";
import type { PinloPlatform } from "../../platform";
import FocusScreensToggle, { FOCUS_ALL_SCREENS_KEY } from "./FocusScreensToggle";

function host(stored: string | null) {
  const fake = {
    getSetting: vi.fn(async () => stored),
    setSetting: vi.fn(async () => undefined),
  };
  __setPlatform(fake as unknown as PinloPlatform);
  return fake;
}

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("FocusScreensToggle", () => {
  it("is off by default: focus mode on the pointer's screen only", async () => {
    const fake = host(null);
    render(<FocusScreensToggle />);
    await waitFor(() => expect(fake.getSetting).toHaveBeenCalledWith(FOCUS_ALL_SCREENS_KEY));
    expect(screen.getByRole("switch", { name: "Focus mode on every screen" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/covers the screen your pointer is on/)).toBeTruthy();
  });

  it("reads a stored choice, and writes the new one when flipped", async () => {
    const fake = host("true");
    render(<FocusScreensToggle />);
    const toggle = screen.getByRole("switch", { name: "Focus mode on every screen" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(toggle);
    await waitFor(() => expect(fake.setSetting).toHaveBeenCalledWith(FOCUS_ALL_SCREENS_KEY, "false"));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
});
