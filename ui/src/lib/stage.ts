import { useEffect, useState } from "react";

/**
 * Home's stage scale.
 *
 * The Minimized state is drawn on a 1920x1080 artboard
 * (`References/MainApplication-HomePage-UI-V2-MinimizedState-*.png`), and
 * The maintainer asked for its placements, positions and scale to be matched exactly.
 * A window is almost never 1920x1080, so every Home measurement is written in
 * artboard pixels multiplied by one number, `--k`:
 *
 *   k = min(width / 1920, height / 1080)
 *
 * At 1920x1080 k is 1 and every box lands where the artboard puts it; at any
 * other 16:9-ish size the whole screen is the artboard, uniformly scaled, so
 * the proportions stay the reference's rather than drifting as gaps absorb
 * the difference.
 *
 * Two limits keep it usable rather than merely faithful:
 *
 * - A floor. A 466x393 window would give k = 0.24 — a 3px card body. Below
 *   the floor the layout stops shrinking and the page scrolls instead, and
 *   the smallest text sizes carry their own floors in CSS (`max(11px, ...)`)
 *   so a reading size never goes under legible.
 * - A ceiling, so a 4K window does not render a 120px greeting.
 */
export const ARTBOARD_W = 1920;
export const ARTBOARD_H = 1080;
export const K_MIN = 0.62;
export const K_MAX = 1.5;

/** `n` artboard pixels at the current stage scale, as a CSS length. */
export const px = (n: number) => `calc(${n}px * var(--k, 1))`;

export function stageScale(width: number, height: number): number {
  const k = Math.min(width / ARTBOARD_W, height / ARTBOARD_H);
  return Math.min(K_MAX, Math.max(K_MIN, k));
}

/*
 * Minimized Home's vertical stack on the artboard, top to bottom: the title
 * bar (62), the switcher's band (a fixed 62 CSS px, not artboard px), the
 * hero (591.4: the greeting's 69.3 drop, the greeting and subtitle, the 40.2
 * gap and the 380 composer), the flexible gap, and the 301 sheet.
 */
const TITLE_BAR = 62;
/**
 * The page switcher, in plain CSS pixels on every page and at every window
 * size: it used to follow the greeting's width, which
 * made it 314x32 with 13px labels in the default 1000x720 window. 384x42
 * with 16px labels fits the narrowest window (480, with 12px gutters) and
 * holds "Your Notes" (78px in Karla, the wider body face) with room to spare.
 * The band is the bar plus 10 above and 10 below.
 */
export const SWITCHER_W = 384;
export const SWITCHER_H = 42;
export const SWITCHER_BAND = 62;
/**
 * How far in from the bar's edge its cells, and so the pill, sit: the 1px
 * line and a 3px gap. Four CSS pixels is a
 * whole number of device pixels at every Windows display scale (100-350%, in
 * steps of 25), so each edge of the pill rounds the way the bar's edge beside
 * it does and the gap comes out the same on all four sides: 3 CSS px at 100%,
 * 4, 5, 6 and 6 device px at 125, 150, 175 and 200%. The line itself is drawn
 * out of layout (TabBar.tsx): Chromium snaps a 1px border to one device pixel
 * (0.67 CSS px at 150%), which used to start the padding on half a pixel.
 */
export const SWITCHER_INSET = 4;
/** The bar's corner. The pill's is this less the inset, so the gap keeps its width round the curve. */
export const SWITCHER_RADIUS = 11;
/** Where the bar sits in its band: in the middle, 10 above and 10 below. */
export const SWITCHER_ABOVE = (SWITCHER_BAND - SWITCHER_H) / 2;
const HERO = 591.4;
const SHEET = 301;
/**
 * The smallest the gap between the composer and the sheet may get. The
 * mockup's is 35.1; the gap gives some of it up rather than the page
 * scrolling.
 */
export const MIN_SHEET_GAP = 24;

/**
 * The hero's scale: the greeting and the composer on
 * Minimized Home, as one group.
 *
 * In a window narrower than 16:9, `k` is set by the width, and the composer
 * sat small above a band of empty height. The hero now grows into that
 * height — same paper, same proportions, same ink, just bigger — up to:
 *
 * - **the height it has**: everything else in the stack stays at `k`, the
 *   switcher's band is its fixed 62px, and the sheet gap keeps at least
 *   `MIN_SHEET_GAP`;
 * - **78 % of the window's width** for the 880 composer, so the sheet always
 *   keeps a margin either side;
 * - **the height's own scale** (`height / 1080`): what a full-width window
 *   this tall would draw, so a narrower window never gets a bigger sheet —
 *   and, at 16:9 and wider, exactly `k`, so the drawn layout stands;
 * - `K_MAX`.
 *
 * Never smaller than `k`: in a window wider than 16:9 (or too small for the
 * artboard) it is just `k`.
 */
export function heroScale(width: number, height: number): number {
  const k = stageScale(width, height);
  const byHeight = (height - (TITLE_BAR + MIN_SHEET_GAP + SHEET) * k - SWITCHER_BAND) / HERO;
  const byWidth = (0.78 * width) / 880;
  return Math.max(k, Math.min(byHeight, byWidth, height / ARTBOARD_H, K_MAX));
}

function windowSize(): [number, number] {
  return typeof window === "undefined" ? [ARTBOARD_W, ARTBOARD_H] : [window.innerWidth, window.innerHeight];
}

/** The window's size, kept in step with resizes. */
export function useWindowSize(): [number, number] {
  const [size, setSize] = useState(windowSize);
  useEffect(() => {
    const onResize = () => setSize(windowSize());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/** The current stage scale, kept in step with the window. */
export function useStageScale(): number {
  const [width, height] = useWindowSize();
  return stageScale(width, height);
}

/** Home's two scales, kept in step with the window: `k` for the page, `hero` for the greeting and composer. */
export function useHomeScales(): { k: number; hero: number } {
  const [width, height] = useWindowSize();
  return { k: stageScale(width, height), hero: heroScale(width, height) };
}
