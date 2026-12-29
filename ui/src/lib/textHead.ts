/**
 * The start of a note's text that a view can show. A preview, a
 * made-up name or a card's few lines never need more, and a 5 MB paste read
 * whole froze Your Notes for seconds. Cut on a whole character, so an emoji
 * is never split.
 */
export const SHOWN_CHARS = 4000;

/**
 * A peek scrolls, so it reads further: far more than a peek is for, while a
 * 5 MB paste still never lands in it whole.
 */
export const PEEK_CHARS = 20_000;

export function textHead(text: string, max: number = SHOWN_CHARS): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  // Never end on the first half of a surrogate pair.
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}
