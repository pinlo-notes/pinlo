import { useEffect, useState } from "react";

import { platform } from "../platform";
import type { NoteImage } from "../types";
import { picturePath } from "./paths";

/**
 * Images in notes: the files live in Pinlo's images folder and
 * reach the webview through Tauri's asset protocol, which is opened to that
 * folder alone. The web build has no folder yet (desktop first): no URL, and
 * the picture shows as a placeholder.
 */

let folder: Promise<string | null> | null = null;
let known: string | null | undefined;

/** The images folder, read once. */
export function imagesFolder(): Promise<string | null> {
  folder ??= platform()
    .then((host) => host.imagesFolder())
    .catch(() => null)
    .then((dir) => {
      known = dir;
      return dir;
    });
  return folder;
}

/** Test seam: forget the folder. */
export function __resetImagesFolder(dir?: string | null): void {
  folder = dir === undefined ? null : Promise.resolve(dir);
  known = dir;
}

/** A picture's URL in this webview, or null where there is none. */
export function imageUrl(dir: string | null | undefined, file: string): string | null {
  if (!dir) return null;
  const internals = (window as { __TAURI_INTERNALS__?: { convertFileSrc?: (path: string, protocol?: string) => string } })
    .__TAURI_INTERNALS__;
  const path = picturePath(dir, file);
  return internals?.convertFileSrc ? internals.convertFileSrc(path, "asset") : null;
}

/** The images folder, for components: undefined until it is read. */
export function useImagesFolder(): string | null | undefined {
  const [dir, setDir] = useState<string | null | undefined>(known);
  useEffect(() => {
    let live = true;
    void imagesFolder().then((value) => {
      if (live) setDir(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return dir;
}

/** A note's images, an absent list read as none. */
export function imagesOf(note: { images?: NoteImage[] } | null | undefined): NoteImage[] {
  return note?.images ?? [];
}

/** The most images one note holds (core's MAX_NOTE_IMAGES). */
export const MAX_NOTE_IMAGES = 24;

/** Picture files by name, as the Rust side takes them. */
export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(path);
}

/** A pasted picture (a clipboard File) as base64 for `importImageBytes`. */
export async function fileToBase64(file: Blob): Promise<string> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < buffer.length; i += chunk) {
    binary += String.fromCharCode(...buffer.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * The form's word for pictures that couldn't be added: the
 * failures' reasons, as the desktop gives them, and how many didn't fit the
 * note. Null when every picture was added.
 *
 *   "1 picture couldn't be added (over 40 MB)"
 */
export function picturesNotAdded(failures: unknown[], overLimit = 0): string | null {
  const count = failures.length + overLimit;
  if (count === 0) return null;
  const why = failures.map(pictureFailure);
  if (overLimit > 0) why.push(`a note holds ${MAX_NOTE_IMAGES} at most`);
  return `${count === 1 ? "1 picture" : `${count} pictures`} couldn't be added (${[...new Set(why)].join("; ")})`;
}

/** Why one picture wasn't taken, short: `images.rs`'s messages, read. */
function pictureFailure(failure: unknown): string {
  const text = failure instanceof Error ? failure.message : String(failure);
  const over = /over (\d+) MB/.exec(text);
  if (over) return `over ${over[1]} MB`;
  if (/not a PNG/.test(text)) return "not a PNG, JPEG, GIF, WebP or BMP";
  if (/desktop app/.test(text)) return "pictures need the desktop app";
  return "it couldn't be read";
}

/** Adds `added` after `images`, each once, up to the limit. */
export function withImages(images: NoteImage[], added: NoteImage[]): NoteImage[] {
  const seen = new Set(images.map((image) => image.id));
  return [...images, ...added.filter((image) => !seen.has(image.id))].slice(0, MAX_NOTE_IMAGES);
}
