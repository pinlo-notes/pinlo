import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useInstalledApps } from "../../store/installedApps";
import { useNotes } from "../../store/notes";
import { useTags } from "../../store/tags";
import type { InstalledApp } from "../../types";
import AttachList from "./AttachList";

/** Attach to… lists the apps installed here (the Start menu's All apps). */

const ICON = "data:image/bmp;base64,Qk0=";
const installed: InstalledApp[] = [
  { name: "Calculator", exe: "CalculatorApp.exe", icon: ICON },
  { name: "Notepad", exe: "Notepad.exe", icon: ICON },
  { name: "Paint", exe: "mspaint.exe", icon: null },
  { name: "Visual Studio Code", exe: "Code.exe", icon: ICON },
];

function host(apps: InstalledApp[]) {
  const listInstalledApps = vi.fn(async () => apps);
  const impl: Partial<PinloPlatform> = { name: "tauri", listInstalledApps };
  __setPlatform(
    new Proxy(impl, {
      get: (target, key) => (key in target || key === "then" ? target[key as keyof PinloPlatform] : async () => undefined),
    }) as PinloPlatform,
  );
  return listInstalledApps;
}

beforeEach(() => {
  useInstalledApps.setState({ apps: [], loaded: false });
  useForeground.setState({ seen: [{ target: "code.exe", label: "Code" }] });
  useNotes.setState({ notes: [] });
  useTags.setState({ tags: [] });
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

const titles = (list: HTMLElement) => within(list).getAllByRole("menuitemradio").map((row) => row.getAttribute("title"));

describe("Attach to…", () => {
  it("lists the apps in use, then every installed app A–Z, with their icons", async () => {
    const read = host(installed);
    const onAttach = vi.fn();
    render(<AttachList current={null} detachLabel={null} onAttach={onAttach} />);
    const list = screen.getByRole("group", { name: "Attach to" });
    await waitFor(() => expect(titles(list)).toHaveLength(4));
    // code.exe was seen in front: listed once, in use, under the Start menu's name.
    expect(titles(list)).toEqual(["code.exe", "CalculatorApp.exe", "Notepad.exe", "mspaint.exe"]);
    expect(within(list).getByRole("menuitemradio", { name: /^Visual Studio Code/ })).toBeTruthy();
    expect(within(list).getByRole("menuitemradio", { name: /^Notepad/ }).querySelector("img")?.getAttribute("src")).toBe(ICON);
    // No icon read: the window glyph.
    expect(within(list).getByRole("menuitemradio", { name: /^Paint/ }).querySelector("img")).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);

    fireEvent.click(within(list).getByRole("menuitemradio", { name: /^Calculator/ }));
    expect(onAttach).toHaveBeenCalledWith({ platform: "windows", target: "CalculatorApp.exe", label: "Calculator" });
  });

  it("finds by name or .exe; Enter takes the first; a typed .exe that matches nothing is offered", async () => {
    host(installed);
    const onAttach = vi.fn();
    render(<AttachList current={null} detachLabel={null} onAttach={onAttach} />);
    const list = screen.getByRole("group", { name: "Attach to" });
    await waitFor(() => expect(titles(list)).toHaveLength(4));
    const field = screen.getByLabelText("Find an app or type its .exe name");

    fireEvent.change(field, { target: { value: "paint" } });
    expect(titles(list)).toEqual(["mspaint.exe"]);
    fireEvent.change(field, { target: { value: "calc" } });
    expect(titles(list)).toEqual(["CalculatorApp.exe"]);
    fireEvent.submit(field.closest("form")!);
    expect(onAttach).toHaveBeenLastCalledWith({ platform: "windows", target: "CalculatorApp.exe", label: "Calculator" });

    fireEvent.change(field, { target: { value: "figma" } });
    expect(within(list).queryAllByRole("menuitemradio")).toHaveLength(0);
    expect(screen.getByText("No app matches.")).toBeTruthy();
    fireEvent.submit(field.closest("form")!);
    expect(onAttach).toHaveBeenLastCalledWith({ platform: "windows", target: "figma.exe", label: "Figma" });
    // A typed name an app already has is not offered twice.
    fireEvent.change(field, { target: { value: "notepad.exe" } });
    expect(screen.queryByRole("menuitem", { name: /^Attach “/ })).toBeNull();
  });

  it("ticks the current attachment and keeps its saved name", async () => {
    host(installed);
    render(<AttachList current={{ target: "Notepad.exe", label: "My notes app" }} detachLabel="Detach from My notes app" onAttach={() => {}} />);
    const row = await screen.findByRole("menuitemradio", { name: /^My notes app/ });
    expect(row.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Detach from My notes app" })).toBeTruthy();
  });

  it("scrolls a long list rather than growing", async () => {
    host(Array.from({ length: 178 }, (_, i) => ({ name: `App ${String(i).padStart(3, "0")}`, exe: `app${i}.exe`, icon: null })));
    render(<AttachList current={null} detachLabel={null} onAttach={() => {}} />);
    const list = screen.getByRole("group", { name: "Attach to" });
    await waitFor(() => expect(titles(list)).toHaveLength(179));
    const scroller = within(list).getAllByRole("menuitemradio")[0]!.parentElement!;
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.style.maxHeight).toContain("8 *");
  });

  it("says it is reading, then shows only what is in use where nothing is installed (the web)", async () => {
    let finish: (apps: InstalledApp[]) => void = () => {};
    let started = false;
    const impl: Partial<PinloPlatform> = { name: "web", listInstalledApps: () => new Promise((resolve) => {
      started = true;
      finish = resolve;
    }) };
    __setPlatform(new Proxy(impl, { get: (t, k) => (k in t || k === "then" ? t[k as keyof PinloPlatform] : async () => undefined) }) as PinloPlatform);
    render(<AttachList current={null} detachLabel={null} onAttach={() => {}} />);
    expect(screen.getByText("Reading your apps…")).toBeTruthy();
    await waitFor(() => expect(started).toBe(true));
    finish([]);
    await waitFor(() => expect(screen.queryByText("Reading your apps…")).toBeNull());
    expect(titles(screen.getByRole("group", { name: "Attach to" }))).toEqual(["code.exe"]);
  });
});
