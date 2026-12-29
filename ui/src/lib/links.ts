/**
 * Links in notes: web addresses found in plain text, and a
 * title that is nothing but an address shown shorter on cards.
 */

/** http(s)://… or www.…, up to whitespace; trailing punctuation is left out. */
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)\]}'’”]/gi;

export type LinkPart = { text: string; href?: string };

/** `text` cut into plain runs and links (`href` set, `www.` made https). */
export function splitLinks(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let at = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    if (start > at) parts.push({ text: text.slice(at, start) });
    const url = match[0];
    parts.push({ text: url, href: /^www\./i.test(url) ? `https://${url}` : url });
    at = start + url.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/**
 * A note's title as cards show it: a title that is only a web address reads
 * "github.com › …/issues/42" (its site, then the end of its path), anything
 * else as written; a blank title is "Untitled".
 */
export function shownTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed === "") return "Untitled";
  if (!/^(?:https?:\/\/|www\.)\S+$/i.test(trimmed)) return title;
  try {
    const url = new URL(/^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed);
    const host = url.hostname.replace(/^www\./, "");
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return host;
    const tail = segments.slice(-2).join("/");
    return segments.length > 2 ? `${host} › …/${tail}` : `${host} › ${tail}`;
  } catch {
    return title;
  }
}
