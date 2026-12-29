/**
 * What a note is called where it is listed (the maintainer's option D).
 * Its own title if it has one; otherwise a name made from what it holds —
 * the text's first line, else its first checklist item, else its pictures —
 * so a row says something better than "Untitled". `derived` marks a name the
 * user did not give, so a view can draw it lighter than a real title.
 */

import type { Note } from "../types";
import { shownTitle } from "./links";
import { plainLine, plainText } from "./plainText";
import { textHead } from "./textHead";

export interface NoteName {
  text: string;
  derived: boolean;
}

/** About how long a made-up name runs before it is cut. */
const NAME_LIMIT = 40;

/**
 * A long line cut at a word near the limit, with "…". Also the name a Home
 * card and its buttons give an untitled note.
 */
export function cut(line: string): string {
  if (line.length <= NAME_LIMIT) return line;
  const head = line.slice(0, NAME_LIMIT);
  const space = head.lastIndexOf(" ");
  return `${(space > NAME_LIMIT / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** A note's name; a locked note's contents never make one. */
export function noteName(note: Note): NoteName {
  if (note.title.trim()) return { text: shownTitle(note.title), derived: false };
  if (note.locked) return { text: "Locked note", derived: true };
  // The first line with words, from the start a name can use.
  const line = textHead(note.body_md).split("\n").map(plainLine).find((words) => words !== "");
  if (line) return { text: cut(line), derived: true };
  const items = note.checklist.map((item) => plainText(item.text)).filter((text) => text !== "");
  const [first] = items;
  if (first !== undefined) {
    const more = items.length - 1;
    return { text: more > 0 ? `${cut(first)} +${more} more` : cut(first), derived: true };
  }
  const pictures = note.images?.length ?? 0;
  if (pictures > 0) return { text: pictures === 1 ? "1 picture" : `${pictures} pictures`, derived: true };
  return { text: "Empty note", derived: true };
}

/** A Simple note's text without the line that names it, for a card that shows the rest. */
export function textAfterName(body: string): string {
  return body.replace(/^\s*[^\n]*\n?/, "").replace(/^\s*\n/, "").trimEnd();
}
