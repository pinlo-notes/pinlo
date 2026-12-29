import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DAY, isNewer, newerVersion, setUpdateCheck } from "../lib/update";
import { __setPlatform, type PinloPlatform } from "../platform";
import AppNotices from "./AppNotices";

vi.mock("../platform", async (original) => ({ ...(await original<typeof import("../platform")>()), isTauri: () => true }));

const answer = (version: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => ({ version }) }) as Response);

const host = (overrides: Partial<PinloPlatform> = {}) =>
  ({
    coreVersion: async () => "0.1.0",
    crashReport: async () => null,
    dismissCrashReport: vi.fn(async () => {}),
    showInFolder: vi.fn(async () => {}),
    openUrl: vi.fn(async () => {}),
    ...overrides,
  }) as unknown as PinloPlatform;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", answer("0.1.0"));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("newer version", () => {
  it("compares versions as numbers, and nothing else is newer", () => {
    expect(isNewer("0.10.0", "0.9.1")).toBe(true);
    expect(isNewer("1.0.0", "0.9.9")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.0.9", "0.1.0")).toBe(false);
    expect(isNewer("2.0.0-beta", "0.1.0")).toBe(false);
    expect(isNewer("<b>9.9.9</b>", "0.1.0")).toBe(false);
  });

  it("asks the website once a day and remembers the answer", async () => {
    const get = answer("0.2.0");
    const start = 1_000_000_000_000;
    expect(await newerVersion("0.1.0", start, get)).toBe("0.2.0");
    expect(await newerVersion("0.1.0", start + DAY - 1, get)).toBe("0.2.0");
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("https://pinlonotes.com/version.json", expect.objectContaining({ credentials: "omit" }));
    await newerVersion("0.1.0", start + DAY, get);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failure, and a clock set back does not stop it", async () => {
    const down = vi.fn(async () => Promise.reject(new TypeError("offline")));
    expect(await newerVersion("0.1.0", 5 * DAY, down)).toBeNull();
    expect(await newerVersion("0.1.0", 5 * DAY, answer("0.2.0", false))).toBeNull();
    expect(await newerVersion("0.1.0", 5 * DAY, answer("0.2.0"))).toBe("0.2.0");
    const get = answer("0.3.0");
    expect(await newerVersion("0.1.0", DAY, get)).toBe("0.3.0");
  });

  it("sends nothing when turned off", async () => {
    setUpdateCheck(false);
    const get = answer("9.0.0");
    expect(await newerVersion("0.1.0", DAY, get)).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("opens Pinlo's own download page, and a closed notice stays closed for that version", async () => {
    vi.stubGlobal("fetch", answer("0.2.0"));
    const openUrl = vi.fn(async () => {});
    __setPlatform(host({ openUrl }));
    const first = render(<AppNotices />);

    await screen.findByText("Pinlo 0.2.0 is out.");
    fireEvent.click(screen.getByRole("button", { name: "Get it" }));
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://pinlonotes.com/download"));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("status")).toBeNull();
    first.unmount();

    expect(await newerVersion("0.1.0")).toBeNull();
  });
});

describe("crash report notice", () => {
  const report = { path: "C:/p/crashes/crash-1.txt", text: "Pinlo crash report" };

  it("offers the report, copies it into an email, and is put away once dismissed", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("fetch", answer("0.2.0"));
    const openUrl = vi.fn<(url: string) => Promise<void>>(async () => {});
    const showInFolder = vi.fn(async () => {});
    const dismissCrashReport = vi.fn(async () => {});
    __setPlatform(host({ crashReport: async () => report, openUrl, showInFolder, dismissCrashReport }));
    render(<AppNotices />);

    await screen.findByText("Pinlo closed unexpectedly last time.");
    // One notice at a time: the newer version waits.
    expect(screen.queryByText(/is out/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the report" }));
    await waitFor(() => expect(showInFolder).toHaveBeenCalledWith(report.path));
    fireEvent.click(screen.getByRole("button", { name: "Copy into an email" }));
    await screen.findByText("Report copied. Paste it into the email.");
    expect(writeText).toHaveBeenCalledWith(report.text);
    await waitFor(() => expect(openUrl.mock.calls[0]![0]).toContain("mailto:hello@pinlonotes.com?subject=Pinlo%20crash%20report"));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(dismissCrashReport).toHaveBeenCalled());
    await screen.findByText("Pinlo 0.2.0 is out.");
  });

  it("shows nothing when there is nothing to say", async () => {
    __setPlatform(host());
    render(<AppNotices />);
    await waitFor(() => expect(localStorage.getItem("pinlo.update")).toContain("checkedAt"));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
