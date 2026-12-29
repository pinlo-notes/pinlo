import { appLabel } from "../../lib/notesView";
import type { LeftDesktop, Note, NoteTag, Tag } from "../../types";

/** How many recently-taken-off notes are offered back ("a couple"). */
export const RECENTLY_OFF_SHOWN = 2;

export interface DesktopRow {
  note: Note;
  /** What the row says under the title. */
  status: string;
  /** On screen now (the dot). */
  live: boolean;
}

export interface DesktopView {
  /** Kept on the desktop: always drawn while the overlay is on. */
  desktop: DesktopRow[];
  /** Attached to an app and not kept: drawn only while that app is in front. */
  apps: DesktopRow[];
  /** A couple recently taken off, to put back. */
  off: DesktopRow[];
  /** The heading's count. */
  meta: string;
}

/**
 * The two letters a square shows when it has no emoji: the title's first two
 * (the first upper cased), or the body's when there is no title. The same
 * rule as the overlay's `paint::note::initials`.
 */
export function squareLetters(title: string, body: string): string {
  const source = [title, body].map((text) => text.trim()).find((text) => /[\p{L}\p{N}]/u.test(text)) ?? "Untitled";
  const word = source.match(/[\p{L}\p{N}]+/u)?.[0] ?? "";
  const [first = "", second = ""] = [...word];
  return first.toUpperCase() + second;
}

/**
 * What "On the desktop" shows (the note as it looks, its
 * true status, actions instead of switches). It follows the overlay's own
 * rule (`filter_clause`): a note is drawn when it is
 * kept on the desktop, or when it is attached to the app in front, directly
 * or by an attachment tag. So a kept note shows whatever app is in front, and
 * only the attached, unkept ones come and go.
 */
export function desktopView({
  notes,
  left,
  tags,
  noteTags,
  foreground,
  overlayVisible,
}: {
  notes: Note[];
  left: LeftDesktop[];
  tags: Tag[];
  noteTags: NoteTag[];
  /** The app in front's executable, or `null` when unknown. */
  foreground: string | null;
  overlayVisible: boolean;
}): DesktopView {
  const front = (foreground ?? "").toLowerCase();
  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  const appsOf = (note: Note): { target: string; label: string }[] => {
    const found: { target: string; label: string }[] = [];
    if (note.attached_target) {
      found.push({ target: note.attached_target, label: note.attached_label || appLabel(note.attached_target) });
    }
    for (const link of noteTags) {
      if (link.note_id !== note.id) continue;
      const tag = tagById.get(link.tag_id);
      if (!tag || tag.kind === "manual" || !tag.attached_target) continue;
      found.push({ target: tag.attached_target, label: tag.attached_label || tag.name });
    }
    const seen = new Set<string>();
    return found.filter((app) => !seen.has(app.target.toLowerCase()) && seen.add(app.target.toLowerCase()));
  };

  const desktop = notes
    .filter((note) => note.on_desktop)
    .sort((a, b) => a.created_at - b.created_at)
    .map((note) => ({
      note,
      status: overlayVisible ? (note.overlay_open ? "Open card" : "Square") : "Hidden with the rest",
      live: overlayVisible,
    }));

  const apps = notes
    .filter((note) => !note.on_desktop)
    .map((note) => ({ note, apps: appsOf(note) }))
    .filter((entry) => entry.apps.length > 0)
    .sort((a, b) => a.note.created_at - b.note.created_at)
    .map(({ note, apps }) => {
      const inFront = apps.find((app) => app.target.toLowerCase() === front);
      const live = overlayVisible && inFront !== undefined;
      const status = !overlayVisible
        ? "Hidden with the rest"
        : inFront
          ? `Showing, ${inFront.label} is in front`
          : `Comes up with ${apps.map((app) => app.label).join(" or ")}`;
      return { note, status, live };
    });

  const listed = new Set([...desktop, ...apps].map((row) => row.note.id));
  const byId = new Map(notes.map((note) => [note.id, note]));
  const off = left
    .map((entry) => byId.get(entry.note_id))
    .filter((note): note is Note => note !== undefined && !note.on_desktop && !listed.has(note.id))
    .slice(0, RECENTLY_OFF_SHOWN)
    .map((note) => ({ note, status: "Taken off", live: false }));

  const live = [...desktop, ...apps].filter((row) => row.live).length;
  const waiting = apps.filter((row) => !row.live).length;
  const meta = !overlayVisible
    ? "All hidden"
    : `${live} showing${waiting > 0 ? ` · ${waiting} ${waiting === 1 ? "comes" : "come"} up with ${waiting === 1 ? "an app" : "apps"}` : ""}`;

  return { desktop, apps, off, meta };
}
