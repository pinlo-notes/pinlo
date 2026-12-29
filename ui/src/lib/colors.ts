/**
 * The note palette — F1.1's nine-colour **paper** ramp.
 *
 * Hex literals rather than the `--color-paper-*` custom properties, because a
 * note's colour is persisted in SQLite and read back by shells that have no
 * stylesheet — the overlay renderer (native per ADR 0001) and the mobile
 * builds. A CSS variable name would be meaningless to any of them. This file
 * is the one sanctioned home for a colour literal in the UI.
 *
 * Two things changed here in F1.1, both from the redesign notes:
 *
 * 1. **The six M1 pastels are gone.** They are not on the new ramp, and the
 *    V7 migration (`core/src/sqlite/schema.rs`) rewrites every stored note
 *    onto its nearest paper colour. `LEGACY_PAPER` below is that same map,
 *    kept in the UI so an *imported* note carrying an old hex — a file
 *    exported before the migration — still lands on the ramp rather than
 *    rendering as a seventh palette.
 * 2. **Ink is per paper.** One ink cannot clear AA on nine papers, so each
 *    paper carries its own, and `PaperNote` sets it per card. Five inks were
 *    given in the spec. The other four were first fitted from those five in
 *    F1.1; on 2026-09-30 the maintainer sent a full ink-step table for eight papers,
 *    and the four marked "the maintainer's table" are the inks its values imply
 *    (back-solved from its 78/58/45/20% hexes; they reproduce all of them to
 *    within one channel step, which is its rounding — its Sage values carry
 *    the same ±1 against Sage's given ink). `colors.test.ts` holds the table
 *    verbatim. Every ratio in the comments was measured.
 */

export interface NoteColor {
  name: string;
  /** Persisted on the note. Identical in both themes — paper does not re-tint. */
  value: string;
  /** The `--color-paper-<token>` custom property that paints it. */
  token: string;
  /** Title ink for this paper, measured at AAA (7:1) or better except Ink's own. */
  ink: string;
}

export const NOTE_COLORS: readonly NoteColor[] = [
  { name: "Saffron", value: "#E8C86A", token: "saffron", ink: "#2B2109" }, // 9.74:1
  { name: "Amber", value: "#E0A878", token: "amber", ink: "#2E1D0E" }, // 7.73:1, the maintainer's table
  { name: "Terracotta", value: "#DFA08C", token: "terracotta", ink: "#301A12" }, // 7.44:1, the maintainer's table
  { name: "Mauve", value: "#C9A0B8", token: "mauve", ink: "#2B1A24" }, // 7.21:1
  { name: "Dusty Blue", value: "#9FB5C4", token: "dusty-blue", ink: "#16212A" }, // 7.69:1
  { name: "Sage", value: "#B5BE8C", token: "sage", ink: "#21260F" }, // 7.94:1
  { name: "Olive", value: "#BDB884", token: "olive", ink: "#24220D" }, // 7.91:1, the maintainer's table
  { name: "Stone", value: "#C3B7AC", token: "stone", ink: "#26201B" }, // 8.19:1, the maintainer's table
  { name: "Ink", value: "#6D5B57", token: "ink-paper", ink: "#F1E1CC" }, // 4.99:1 — see BODY_INK_MIX
] as const;

/**
 * The ink steps. Every piece of writing on paper is the
 * paper's own ink mixed back toward the paper by one of these amounts, so a
 * note's hierarchy has the same shape on all nine papers:
 *
 *   title        100%  card and composer titles, typed title text
 *   body          78%  typed body text; the floor for real reading text
 *   preview       71%  card preview text, and icons on a card or a header
 *   label         58%  "New note", section labels
 *   underline     50%  the short decorative line under the composer title
 *   placeholder   45%  "Jot something down…", "then keep writing…"
 *   rule          20%  the tear rule under the composer head, dividers
 *
 * **Measured — and two steps are below AA by the maintainer's explicit choice.**
 * `preview` clears 4.5:1 only on Saffron (4.74:1; 4.01–4.43:1 elsewhere) and
 * `label` is 3.01–3.38:1 on every paper; the real 4.5:1 floor is 70–77%
 * depending on the paper. He was offered the per-paper AA floors and chose
 * this table as written. The elements that carry those steps are
 * tagged `data-contrast-accepted`, so `desktop/spike/contrast-audit.mjs`
 * lists them as accepted-by-design rather than failing the gate or passing
 * them quietly.
 *
 * One exception, kept from F1.1: on **Ink** paper the polarity is reversed
 * (light ink on dark paper) and 78% measures 3.76:1, so body copy there keeps
 * its ink at full strength (4.99:1).
 */
export const INK_STEPS = {
  title: 1,
  body: 0.78,
  preview: 0.71,
  label: 0.58,
  underline: 0.5,
  placeholder: 0.45,
  rule: 0.2,
} as const;

export type InkStep = keyof typeof INK_STEPS;

/** Body copy's step, for callers that only ever wanted that one. */
export const BODY_INK_MIX = INK_STEPS.body;

/** Matches `pinlo_core::model::DEFAULT_NOTE_COLOR`. */
export const DEFAULT_NOTE_COLOR = "#E8C86A";

/**
 * The six M1 pastels, mapped to the paper they migrate to. Ranked by hue
 * rather than by CIE76 distance: the new ramp is uniformly darker than the
 * old pastels, which makes dE lightness-dominated and ranks a washed-out
 * olive above the obvious yellow for Butter. The two judgement calls, made
 * with the maintainer on 2026-09-28: Lilac goes to Mauve (the only purple on the
 * ramp, not the hue-nearest Dusty Blue) and Sand goes to Stone (the neutral,
 * not the warmer Amber). Kept in step with V7 by a test.
 */
export const LEGACY_PAPER: Readonly<Record<string, string>> = {
  "#FFF4B8": "#E8C86A", // Butter     -> Saffron
  "#C7F9CC": "#B5BE8C", // Mint       -> Sage
  "#BFE3FF": "#9FB5C4", // Sky        -> Dusty Blue
  "#FFD6E0": "#C9A0B8", // Blush      -> Mauve
  "#E0D4FF": "#C9A0B8", // Lilac      -> Mauve
  "#F3E5D0": "#C3B7AC", // Sand       -> Stone
};

/** Opacity stops offered by the picker. Below 0.3 a note stops being legible. */
export const OPACITY_STOPS = [0.3, 0.5, 0.7, 0.85, 1] as const;

function lookup(value: string): NoteColor | undefined {
  const canonical = LEGACY_PAPER[value.toUpperCase()] ?? value;
  return NOTE_COLORS.find((color) => color.value.toLowerCase() === canonical.toLowerCase());
}

export function colorName(value: string): string {
  return lookup(value)?.name ?? value;
}

/**
 * The CSS colour to paint a note with.
 *
 * A known palette hex becomes `var(--color-paper-<token>, <hex>)` so the
 * stylesheet stays the single source of the painted value; an old pastel is
 * resolved through `LEGACY_PAPER` first. An unknown hex (an imported note
 * from somewhere else entirely) is painted as-is.
 */
export function paperVar(value: string): string {
  const color = lookup(value);
  return color ? `var(--color-paper-${color.token}, ${color.value})` : value;
}

/**
 * Title ink for a paper. An unknown hex has no measured ink, so it falls back
 * to `readableInk`'s black-or-white — the same guarantee a tag swatch gets.
 */
export function paperInk(value: string): string {
  return lookup(value)?.ink ?? readableInk(value);
}

/**
 * The ink for `step` on `value`'s paper, as a hex. Same arithmetic as the maintainer's
 * table — the ink at p% over the paper, each channel rounded — so the values
 * match it exactly (Saffron body #55461E, label #7A6732, placeholder #937D3E).
 */
export function paperInkAt(value: string, step: InkStep): string {
  const paper = lookup(value)?.value ?? value;
  const ink = paperInk(value);
  const reversed = relativeLuminance(ink) > relativeLuminance(paper);
  const amount = step === "body" && reversed ? 1 : INK_STEPS[step];
  return mixHex(ink, paper, amount);
}

/** Body ink for a paper: `paperInkAt(value, "body")`. */
export function paperInkMuted(value: string): string {
  return paperInkAt(value, "body");
}

/**
 * The glue-strip colour of a card on Home's Recent sheet: the paper with 26
 * taken off every channel. Not a percentage mix — the Affinity source's
 * strips are exactly that subtraction on every paper (Saffron 232,200,106 ->
 * 205,173,79; Sage 181,190,140 -> 155,164,115), which keeps the strip the
 * same visible step darker on a light paper and a mid-tone one alike.
 */
export function paperStrip(value: string): string {
  const paper = lookup(value)?.value ?? value;
  const channels = parseHex(paper);
  return channels ? toHex(channels.map((c) => Math.max(0, c - 26))) : paper;
}

function parseHex(hex: string): number[] | null {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return match ? match.slice(1, 4).map((part) => parseInt(part, 16)) : null;
}

function toHex(channels: number[]): string {
  const parts = channels.map((c) => Math.round(c).toString(16).padStart(2, "0"));
  return `#${parts.join("").toUpperCase()}`;
}

/** `amount` of `top` over `bottom`, per channel. Unparseable input returns `top`. */
function mixHex(top: string, bottom: string, amount: number): string {
  const a = parseHex(top);
  const b = parseHex(bottom);
  if (!a || !b) return top;
  return toHex(a.map((c, i) => c * amount + (b[i] ?? 0) * (1 - amount)));
}

/**
 * WCAG relative luminance of a `#rrggbb` hex colour (the sRGB formula from
 * the 1.4.3 contrast-ratio spec). Falls back to 0 (treated as dark) for
 * anything that doesn't parse — this only feeds the two functions below,
 * where a wrong guess just picks the more-common "use light text" branch.
 */
function relativeLuminance(hex: string): number {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!match) return 0;
  const channels = match.slice(1, 4).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Black or white, whichever reads on `background` — for the two places a
 * colour reaches the page unconstrained: a tag's user-picked swatch
 * (`TagManager`'s native colour input) and a note imported with a hex that is
 * on no palette this app has ever shipped. Every *palette* colour instead
 * goes through `paperInk` above, where the ink was measured against that
 * exact paper.
 *
 * Whichever of the two contrasts more (WCAG ratio). The crossover is near
 * luminance 0.2, not 0.5: until F1.7 it sat at 0.42, which put white on
 * mid-tone hexes such as #9AA88A at 2.5:1 (measured on the tag selector's
 * chips), where the dark ink reads at over 7:1.
 */
export function readableInk(background: string): "#1c1b1a" | "#ffffff" {
  const bg = relativeLuminance(background);
  const dark = relativeLuminance("#1c1b1a");
  return (bg + 0.05) / (dark + 0.05) >= 1.05 / (bg + 0.05) ? "#1c1b1a" : "#ffffff";
}

/**
 * The paper's ink steps as the CSS variables the Obsidian-style Markdown look
 * reads (`--lp-*`, index.css) — the Live Preview editor and the View
 * overlay's rendered body both set these on their container.
 */
/**
 * What a tint on a paper is made of: the paper's ink on
 * a light paper; on a dark one (Ink) a shade of clay 1000, as a film of its
 * light ink lifts the ground and washes the text out.
 */
export function paperShade(paper: string): string {
  const ink = paperInk(paper);
  const base = lookup(paper)?.value ?? paper;
  return relativeLuminance(ink) > relativeLuminance(base) ? "#191416" : ink;
}

export function markdownInkVars(paper: string): Record<string, string> {
  const ink = paperInk(paper);
  return {
    "--lp-title": ink,
    // Highlight, tag and code tints.
    "--lp-shade": paperShade(paper),
    "--lp-body": paperInkAt(paper, "body"),
    "--lp-label": paperInkAt(paper, "label"),
    "--lp-placeholder": paperInkAt(paper, "placeholder"),
    "--lp-rule": paperInkAt(paper, "underline"),
    "--check-ink": paperInk(paper),
    "--paper": paper,
  };
}
