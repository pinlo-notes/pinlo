import { describe, expect, it } from "vitest";

import { addCustomSound, parseCustomSounds, removeCustomSound, soundRows } from "./customSounds";

const A = "C:\\Users\\me\\AppData\\Roaming\\pinlo\\sounds\\Rain.wav";
const B = "C:\\Users\\me\\AppData\\Roaming\\pinlo\\sounds\\Morning song.mp3";

describe("the custom sound list", () => {
  it("reads a saved list and shrugs off anything else", () => {
    expect(parseCustomSounds(JSON.stringify([A, B]))).toEqual([A, B]);
    expect(parseCustomSounds(JSON.stringify([A, A, "bell", 3]))).toEqual([A]);
    expect(parseCustomSounds("not json")).toEqual([]);
    expect(parseCustomSounds('{"a":1}')).toEqual([]);
    expect(parseCustomSounds(null)).toEqual([]);
  });

  it("adds each file once, at the end, and removes one without the others", () => {
    const one = addCustomSound([], A);
    const two = addCustomSound(one, B);
    expect(two).toEqual([A, B]);
    expect(addCustomSound(two, A)).toEqual([A, B]);
    expect(removeCustomSound(two, A)).toEqual([B]);
  });

  it("shows a row per file and a fresh Choose a file… after them every time", () => {
    const labels = (rows: ReturnType<typeof soundRows>) => rows.map((row) => `${row.kind}:${row.label}`);
    expect(labels(soundRows([], "chime", true))).toEqual([
      "voice:Chime",
      "voice:Bell",
      "voice:Soft rise",
      "voice:Birdsong",
      "choose:Choose a file…",
    ]);
    expect(labels(soundRows([A], "chime", true)).slice(4)).toEqual(["file:Rain", "choose:Choose a file…"]);
    expect(labels(soundRows([A, B], "chime", true)).slice(4)).toEqual([
      "file:Rain",
      "file:Morning song",
      "choose:Choose a file…",
    ]);
  });

  it("selects exactly the sound in use", () => {
    const rows = soundRows([A, B], B, true);
    expect(rows.filter((row) => row.selected).map((row) => row.sound)).toEqual([B]);
    expect(soundRows([A], "bell", true).filter((row) => row.selected).map((row) => row.sound)).toEqual(["bell"]);
    // An old value nobody plays is Chime, as the shell plays it.
    expect(soundRows([], "none", true).find((row) => row.selected)?.sound).toBe("chime");
  });

  it("still shows a file in use that the list no longer has, so the choice stays visible", () => {
    const rows = soundRows([A], B, true);
    expect(rows.map((row) => row.sound)).toEqual(["chime", "bell", "soft_rise", "birdsong", A, B, ""]);
    expect(rows.find((row) => row.sound === B)?.selected).toBe(true);
  });

  it("offers no files to choose where the host cannot pick one (the web build)", () => {
    expect(soundRows([A], "bell", false).map((row) => row.kind)).toEqual(["voice", "voice", "voice", "voice"]);
  });
});
