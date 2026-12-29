/**
 * A note's emoji: an emoji, a kaomoji such as (｀・ω・´) or
 * a classic ASCII emoticon such as :-).
 */

/** The most a note's emoji keeps: characters, and bytes as the store caps it. */
export const EMOJI_MAX_GRAPHEMES = 24;
export const EMOJI_MAX_BYTES = 64;

function graphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((s) => s.segment);
  }
  return Array.from(text);
}

/** How many characters `text` shows (an emoji with its modifiers is one). */
export function graphemeCount(text: string): number {
  return graphemes(text).length;
}

/**
 * A note's emoji as it is saved: trimmed, blank meaning none (the square
 * shows its two letters), kept to whole characters under the caps — so a
 * kaomoji like (╯°□°)╯︵ ┻━┻ is kept whole and an emoji is never cut in half.
 */
export function cleanEmoji(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const encoder = new TextEncoder();
  let kept = "";
  for (const grapheme of graphemes(trimmed).slice(0, EMOJI_MAX_GRAPHEMES)) {
    if (encoder.encode(kept + grapheme).length > EMOJI_MAX_BYTES) break;
    kept += grapheme;
  }
  return kept === "" ? null : kept;
}

/**
 * Classic ASCII emoticons and a few kaomoji, offered where there is room to
 * tap one (the card menu's emoji page); Windows' emoji panel has its own
 * kaomoji tab, and any of these can be typed.
 */
export const CLASSIC_EMOTICONS = [":-)", ";-)", ":-D", ":-P", ":-(", ":-O", "<3", "^_^", "(^o^)", "(｀・ω・´)", "¯\\_(ツ)_/¯", "(╯°□°)╯︵ ┻━┻"];
