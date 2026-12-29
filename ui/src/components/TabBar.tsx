import {
  SWITCHER_ABOVE,
  SWITCHER_BAND,
  SWITCHER_H,
  SWITCHER_INSET,
  SWITCHER_RADIUS,
  SWITCHER_W,
} from "../lib/stage";
import { useNotes } from "../store/notes";
import type { View } from "../store/notes";

/** Each tab's key is App's Ctrl+1/2/3, named in its tooltip. */
const TABS: { view: View; label: string; key: string }[] = [
  { view: "notes", label: "Your Notes", key: "1" },
  { view: "home", label: "Home", key: "2" },
  { view: "settings", label: "Settings", key: "3" },
];

/**
 * The top segmented control. Drawn first to the V2 Minimized mockup (F1.1
 * review: 727x68, 25px labels); resized after F1.2 at the maintainer's request — at
 * the mockup's size it outweighed the greeting and the composer under it.
 * Three equal cells; the active cell a clay 200 -> clay 300 pill. Labels are
 * the body face, clay 950 on the pill and clay 300 / clay 800 off it.
 *
 * **One size everywhere.** It used to follow the
 * greeting's width, which made it 314x32 with 13px labels in the
 * default window. Now plain CSS pixels on every page, in every window, in
 * both typefaces: 384x42, 16px labels, in a 62px band (`SWITCHER_*`,
 * lib/stage.ts). Narrower than 408 it takes the width it has.
 *
 * **The same gap all round, at every display scale.
 * ** On a 150% screen the pill sat 5 device pixels under the
 * line and only 4 above it, on every page. Chromium draws the bar's 1px
 * border as one device pixel (0.67 CSS px there), so the 3px padding inside
 * it started on half a pixel and the pill rounded down. Now:
 * - the line is a layer of its own over the bar, out of layout and out of
 *   the pointer's way, and the cells sit `SWITCHER_INSET` in from the bar's
 *   edge: a whole number of device pixels at every Windows scale, so the
 *   pill's edges round with the bar's and the four gaps match;
 * - the pill's corner is the bar's less the inset, so the gap follows the
 *   curve;
 * - the pill's gradient runs top to bottom, so it reads the same in every
 *   cell (left to right, its dark end weighed on whichever side it was);
 * - each label's box is trimmed to its capitals and baseline (`text-box`),
 *   so centring the box centres the capitals; a browser without `text-box`
 *   centres the line box instead, within a pixel;
 * - the bar sits in the middle of its band.
 *
 * Still a `<nav aria-label="Views">` of buttons with `aria-current="page"`,
 * which is the contract `App.test.tsx` already queries by.
 */
export default function TabBar() {
  const view = useNotes((state) => state.view);
  const setView = useNotes((state) => state.setView);

  return (
    <nav
      aria-label="Views"
      className="flex shrink-0 justify-center px-3"
      style={{ paddingTop: SWITCHER_ABOVE, paddingBottom: SWITCHER_BAND - SWITCHER_H - SWITCHER_ABOVE }}
    >
      <div
        // `isolate`: the line can sit under the tabs (and a focus ring) the way a border does.
        className="relative isolate grid grid-cols-3"
        style={{
          width: `min(${SWITCHER_W}px, 100%)`,
          height: SWITCHER_H,
          borderRadius: SWITCHER_RADIUS,
          padding: SWITCHER_INSET,
          background:
            "linear-gradient(180deg, var(--color-tab-track-top), var(--color-tab-track-bottom))",
        }}
      >
        <span
          aria-hidden="true"
          data-switcher-line=""
          className="pointer-events-none absolute inset-0 -z-10 border border-[var(--color-tab-track-line)]"
          style={{ borderRadius: SWITCHER_RADIUS }}
        />
        {TABS.map((tab) => {
          const active = view === tab.view;
          return (
            <button
              key={tab.view}
              type="button"
              onClick={() => void setView(tab.view)}
              aria-current={active ? "page" : undefined}
              aria-keyshortcuts={`Control+${tab.key}`}
              title={`${tab.label} (Ctrl+${tab.key})`}
              className={`min-w-0 truncate transition-colors duration-[var(--duration-fast)] ${
                active
                  ? "text-[var(--color-tab-active-ink)]"
                  : "text-[var(--color-tab-ink)] hover:text-[var(--color-home-greeting)]"
              }`}
              style={{
                fontFamily: "var(--font-body)",
                fontSize: 16,
                textBox: "trim-both cap alphabetic",
                borderRadius: SWITCHER_RADIUS - SWITCHER_INSET,
                background: active
                  ? "linear-gradient(180deg, var(--color-tab-active-from), var(--color-tab-active-to))"
                  : "transparent",
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
