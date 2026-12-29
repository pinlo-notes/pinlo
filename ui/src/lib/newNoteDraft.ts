import { blankFields, isEmptyDraft, type NoteFields } from "../store/overlay";
import { imagesFolder, imageUrl } from "./images";

/**
 * The desktop New note window's draft, kept from one window to the next.
 *  Esc or a click outside closes that window,
 * and its page goes with it, while the form's footer says "Esc closes ·
 * draft is kept". So the window writes the draft here as it changes, and the
 * next New note window starts from it. Save and Discard empty the draft,
 * which clears it. The main window's draft lives in its own store
 * (`useOverlay.addDraft`) and is not this one.
 *
 * Kept in the webview's storage, so it outlasts a restart too. A picture in
 * it may not: at start-up the images folder is swept of files no note uses,
 * so a restored draft drops a picture that no longer loads.
 */
const KEY = "pinlo.newNoteDraft";

/** Writes the draft, or clears it when there is nothing in it worth keeping. */
export function keepNewNoteDraft(fields: NoteFields | null): void {
  try {
    if (fields && !isEmptyDraft(fields)) globalThis.localStorage?.setItem(KEY, JSON.stringify(fields));
    else globalThis.localStorage?.removeItem(KEY);
  } catch {
    // Storage off or full: the draft is not kept, as before.
  }
}

/** The kept draft, on `color`'s defaults for anything it lacks; anything else stored reads as none. */
export function keptNewNoteDraft(color: string): NoteFields | null {
  let stored: unknown;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return null;
    stored = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return null;
  const draft: NoteFields = { ...blankFields(color), ...(stored as Partial<NoteFields>) };
  const readable =
    (draft.kind === "simple" || draft.kind === "complex") &&
    typeof draft.title === "string" &&
    typeof draft.body_md === "string" &&
    typeof draft.color === "string" &&
    Array.isArray(draft.checklist) &&
    Array.isArray(draft.images) &&
    Array.isArray(draft.tag_ids);
  return readable && !isEmptyDraft(draft) ? draft : null;
}

/**
 * Whether a picture still loads. A missing file fails at once; one that is
 * slow to say either way is kept, so a large picture is never dropped.
 */
export function pictureLoads(url: string, waitMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(true), waitMs);
    image.onload = () => {
      clearTimeout(timer);
      resolve(true);
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    image.src = url;
  });
}

/** The kept draft without the pictures that no longer load. */
export async function restoreNewNoteDraft(
  color: string,
  loads: (url: string) => Promise<boolean> = pictureLoads,
): Promise<NoteFields | null> {
  const draft = keptNewNoteDraft(color);
  if (!draft || draft.images.length === 0) return draft;
  const dir = await imagesFolder();
  const present = await Promise.all(
    draft.images.map((image) => {
      const url = imageUrl(dir, image.file);
      return url ? loads(url) : Promise.resolve(true);
    }),
  );
  const restored = { ...draft, images: draft.images.filter((_, index) => present[index]) };
  return isEmptyDraft(restored) ? null : restored;
}
