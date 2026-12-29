import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DecodedSound } from "../../lib/decodeSound";
import { __setPlatform, type PinloPlatform } from "../../platform";
import type { AlertSettings } from "../../types";
import AlertFields, { CANNOT_TRIM } from "./AlertFields";

/** How long the next file "decodes" to; `null` = a file the webview cannot read. */
let nextDuration: number | null = 10;

vi.mock("../../lib/decodeSound", () => ({
  decodeSound: async (): Promise<DecodedSound | null> => {
    if (nextDuration === null) return null;
    const sampleRate = 100;
    const length = Math.round(nextDuration * sampleRate);
    return { duration: nextDuration, sampleRate, channels: [new Float32Array(length).fill(0.25)] };
  },
  playPart: () => () => {},
}));

const SOUNDS = "C:/Pinlo/sounds";
let settings: Record<string, string>;
let picked: string[];

function host() {
  return {
    canChooseSoundFile: true,
    getSetting: vi.fn(async (key: string) => settings[key] ?? null),
    setSetting: vi.fn(async (key: string, value: string) => {
      settings[key] = value;
    }),
    previewSound: vi.fn(async () => undefined),
    stopSound: vi.fn(async () => undefined),
    pickOpenFile: vi.fn(async () => picked.shift() ?? null),
    importSound: vi.fn(async (path: string) => `${SOUNDS}/${path.split("/").pop() ?? ""}`),
    soundBytes: vi.fn(async () => new ArrayBuffer(8)),
    saveSound: vi.fn<(name: string, data: string) => Promise<string>>(async (name) => `${SOUNDS}/${name}.wav`),
    discardSound: vi.fn(async () => undefined),
  };
}

let fake: ReturnType<typeof host>;

function Harness({ initial = "chime" }: { initial?: string }) {
  const [value, setValue] = useState<AlertSettings>({ alert: "alarm", sound: initial, snooze_minutes: 10 });
  return (
    <>
      <AlertFields value={value} onChange={setValue} idPrefix="t" />
      <output data-testid="sound">{value.sound}</output>
    </>
  );
}

// After the two alert kinds and the four voices.
const radios = () => screen.getAllByRole("radio").map((radio) => radio.textContent);
const chosen = () => screen.getByTestId("sound").textContent;

async function choose() {
  fireEvent.click(await screen.findByRole("radio", { name: "Choose a file…" }));
}

beforeEach(() => {
  settings = {};
  picked = [];
  nextDuration = 10;
  fake = host();
  __setPlatform(fake as unknown as PinloPlatform);
});

afterEach(() => {
  cleanup();
  __setPlatform(null);
});

describe("custom alarm sounds", () => {
  it("gives every chosen file its own row, a fresh Choose a file… after them, and keeps the list", async () => {
    render(<Harness />);
    picked = ["D:/Music/Rain.mp3", "D:/Music/Birds.wav"];

    await choose();
    await waitFor(() => expect(chosen()).toBe(`${SOUNDS}/Rain.mp3`));
    await choose();
    await waitFor(() => expect(chosen()).toBe(`${SOUNDS}/Birds.wav`));

    expect(radios().slice(6)).toEqual(["Rain", "Birds", "Choose a file…"]);
    expect(screen.getByRole("radio", { name: "Birds" }).getAttribute("aria-checked")).toBe("true");
    expect(JSON.parse(settings["reminders.custom_sounds"] ?? "[]")).toEqual([`${SOUNDS}/Rain.mp3`, `${SOUNDS}/Birds.wav`]);
    expect(fake.importSound).toHaveBeenCalledWith("D:/Music/Rain.mp3");

    // Picking a row picks its sound; ▶ previews Pinlo's copy.
    fireEvent.click(screen.getByRole("radio", { name: "Rain" }));
    expect(chosen()).toBe(`${SOUNDS}/Rain.mp3`);
    fireEvent.click(screen.getByRole("button", { name: "Play Rain" }));
    await waitFor(() => expect(fake.previewSound).toHaveBeenCalledWith(`${SOUNDS}/Rain.mp3`));

    // A second visit reads the saved list back.
    cleanup();
    render(<Harness />);
    expect(await screen.findByRole("radio", { name: "Rain" })).toBeTruthy();
    expect(radios().slice(6)).toEqual(["Rain", "Birds", "Choose a file…"]);
  });

  it("takes a row off the list without deleting its file, and falls back to Chime if it was picked", async () => {
    settings["reminders.custom_sounds"] = JSON.stringify([`${SOUNDS}/Rain.mp3`, `${SOUNDS}/Birds.wav`]);
    render(<Harness initial={`${SOUNDS}/Birds.wav`} />);
    await screen.findByRole("radio", { name: "Birds" });

    fireEvent.click(screen.getByRole("button", { name: "Remove Rain from the list" }));
    await waitFor(() => expect(radios().slice(6)).toEqual(["Birds", "Choose a file…"]));
    expect(chosen()).toBe(`${SOUNDS}/Birds.wav`);

    fireEvent.click(screen.getByRole("button", { name: "Remove Birds from the list" }));
    await waitFor(() => expect(chosen()).toBe("chime"));
    expect(radios().slice(6)).toEqual(["Choose a file…"]);
    expect(JSON.parse(settings["reminders.custom_sounds"] ?? "")).toEqual([]);
    expect(fake.discardSound).not.toHaveBeenCalled();
  });

  it("opens the trim editor for a file over 30 seconds and saves the part kept as a WAV", async () => {
    render(<Harness />);
    picked = ["D:/Music/Long song.mp3"];
    nextDuration = 75;
    await choose();

    const editor = within(await screen.findByRole("dialog", { name: "Trim the sound" }));
    const start = editor.getByRole("slider", { name: "Start" });
    const end = editor.getByRole("slider", { name: "End" });
    expect(start.getAttribute("aria-valuenow")).toBe("0");
    expect(end.getAttribute("aria-valuenow")).toBe("30");
    expect(document.activeElement).toBe(start);

    // Keyboard: Shift+→ twice moves Start 10 s; End stays.
    fireEvent.keyDown(start, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(start, { key: "ArrowRight", shiftKey: true });
    expect(start.getAttribute("aria-valuenow")).toBe("10");
    // End pulled to the file's end takes Start along: never over 30 s.
    fireEvent.keyDown(end, { key: "End" });
    expect(end.getAttribute("aria-valuenow")).toBe("75");
    expect(start.getAttribute("aria-valuenow")).toBe("45");
    fireEvent.keyDown(end, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(end, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(end, { key: "ArrowLeft", shiftKey: true });
    expect(end.getAttribute("aria-valuenow")).toBe("60");
    expect(start.getAttribute("aria-valuenow")).toBe("45");
    expect(editor.getByText("15.0 seconds")).toBeTruthy();
    // Nothing is in the list until Save.
    expect(screen.queryByRole("radio", { name: "Long song" })).toBeNull();

    fireEvent.click(editor.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(chosen()).toBe(`${SOUNDS}/Long song.wav`));
    expect(screen.queryByRole("dialog", { name: "Trim the sound" })).toBeNull();

    const [name, data] = fake.saveSound.mock.calls[0] ?? [];
    expect(name).toBe("Long song");
    const wav = Uint8Array.from(atob(data ?? ""), (c) => c.charCodeAt(0));
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
    // 15 s at the fake's 100 Hz, mono, 16-bit.
    expect(wav.length).toBe(44 + 15 * 100 * 2);
    // The full-length copy is thrown away; the user's original never is.
    expect(fake.discardSound).toHaveBeenCalledWith(`${SOUNDS}/Long song.mp3`);
    expect(radios().slice(6)).toEqual(["Long song", "Choose a file…"]);
  });

  it("Cancel in the trim editor adds nothing and throws the copy away", async () => {
    render(<Harness />);
    picked = ["D:/Music/Long song.mp3"];
    nextDuration = 40;
    await choose();
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(fake.discardSound).toHaveBeenCalledWith(`${SOUNDS}/Long song.mp3`));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(radios().slice(6)).toEqual(["Choose a file…"]);
    expect(chosen()).toBe("chime");
    expect(fake.saveSound).not.toHaveBeenCalled();
  });

  it("keeps a short M4A as a WAV, since the Windows player could not open one", async () => {
    render(<Harness />);
    picked = ["D:/Music/Gentle tone.m4a"];
    nextDuration = 20;
    await choose();

    await waitFor(() => expect(chosen()).toBe(`${SOUNDS}/Gentle tone.wav`));
    expect(screen.queryByRole("dialog")).toBeNull();
    const [name, data] = fake.saveSound.mock.calls[0] ?? [];
    expect(name).toBe("Gentle tone");
    // The whole 20 s, mono 16-bit at the fake's 100 Hz.
    expect(atob(data ?? "").length).toBe(44 + 20 * 100 * 2);
    expect(fake.discardSound).toHaveBeenCalledWith(`${SOUNDS}/Gentle tone.m4a`);
    expect(radios().slice(6)).toEqual(["Gentle tone", "Choose a file…"]);
  });

  it("skips the editor for 30 seconds or less, and keeps a file it cannot read whole, saying so", async () => {
    render(<Harness />);
    picked = ["D:/Music/Short.wav", "D:/Music/Old.wma"];
    nextDuration = 30;
    await choose();
    await waitFor(() => expect(chosen()).toBe(`${SOUNDS}/Short.wav`));
    expect(screen.queryByRole("dialog")).toBeNull();

    nextDuration = null;
    await choose();
    await waitFor(() => expect(chosen()).toBe(`${SOUNDS}/Old.wma`));
    expect(screen.getByText(CANNOT_TRIM)).toBeTruthy();
    expect(radios().slice(6)).toEqual(["Short", "Old", "Choose a file…"]);
  });
});
