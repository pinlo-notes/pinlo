/**
 * Colour codes in a note's text (the mood board): `#E8924A` or
 * `#FFF` is shown with a small swatch of the colour beside it, so a palette
 * written as words reads as a palette. A code must stand alone — not inside a
 * word, a URL fragment or an HTML entity.
 */

/** One piece of text: plain, or a colour code. */
export interface ColorPart {
  text: string;
  /** The colour, as written (`#E8924A`), when this part is one. */
  hex?: string;
}

const HEX = /(^|[^\w&#/])(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))(?![\w-])/g;

/** Splits `text` into plain parts and colour codes. */
export function splitColors(text: string): ColorPart[] {
  const parts: ColorPart[] = [];
  let last = 0;
  for (const match of text.matchAll(HEX)) {
    const start = (match.index ?? 0) + match[1]!.length;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: match[2]!, hex: match[2]! });
    last = start + match[2]!.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.length > 0 ? parts : [{ text }];
}

/** Whether `text` is exactly one colour code. */
export function isColorCode(text: string): boolean {
  return /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(text);
}
