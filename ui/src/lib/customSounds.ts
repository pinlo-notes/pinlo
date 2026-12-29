import { playedSound, soundName } from "../components/home/reminderView";
import { VOICES } from "./voices";

/**
 * The user's own alarm sounds: each chosen file is its own row in
 * the sound list, after the four voices, and a fresh "Choose a file…" row
 * always follows. The list is a device setting, a JSON array of paths into
 * Pinlo's own sounds folder (the shell keeps a copy of every file chosen).
 *
 * Taking a sound off the list never touches its file, so a reminder that
 * still uses it keeps ringing with it.
 */
export const CUSTOM_SOUNDS_KEY = "reminders.custom_sounds";

/** The saved list; anything unreadable is an empty one. */
export function parseCustomSounds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const paths = parsed.filter((item): item is string => typeof item === "string" && isFilePath(item));
    return [...new Set(paths)];
  } catch {
    return [];
  }
}

/** A sound value that names a file rather than a voice. */
export function isFilePath(sound: string): boolean {
  return /[\\/]/.test(sound) && playedSound(sound) === sound;
}

/** `path` at the end of the list, once. */
export function addCustomSound(list: string[], path: string): string[] {
  return list.includes(path) ? list : [...list, path];
}

export function removeCustomSound(list: string[], path: string): string[] {
  return list.filter((item) => item !== path);
}

export interface SoundRow {
  kind: "voice" | "file" | "choose";
  /** The value saved when the row is picked; "" for Choose a file…. */
  sound: string;
  label: string;
  selected: boolean;
}

/**
 * The rows of the sound list: the voices, the user's files (and the sound in
 * use, if it is a file the list no longer has — a reminder set before it was
 * taken off), then Choose a file… when this host can pick one.
 */
export function soundRows(custom: string[], value: string, canChooseFile: boolean): SoundRow[] {
  const played = playedSound(value);
  const rows: SoundRow[] = VOICES.map((voice) => ({
    kind: "voice",
    sound: voice,
    label: soundName(voice),
    selected: played === voice,
  }));
  const files = canChooseFile ? [...custom] : [];
  if (isFilePath(played) && !files.includes(played)) files.push(played);
  for (const file of files) {
    rows.push({ kind: "file", sound: file, label: soundName(file), selected: played === file });
  }
  if (canChooseFile) rows.push({ kind: "choose", sound: "", label: "Choose a file…", selected: false });
  return rows;
}
