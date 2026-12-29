import { MIN_SHEET_GAP } from "../lib/stage";
import { useHome } from "../store/home";
import { useOnboarding } from "../store/onboarding";
import { useOverlay } from "../store/overlay";
import HomeComposer from "./HomeComposer";
import RecentSheet from "./RecentSheet";
import { useRecent } from "./home/useRecent";


/**
 * Home — the **Minimized** state, and the view the app opens on.
 *
 * A greeting, one sheet of paper to write on, and the recent notes peeking up
 * from the bottom edge. That is the whole screen, deliberately: U2's Home was
 * a capture box, a reminders list and a thumbnail row stacked in a well, and
 * it was not a page anyone wanted to open daily.
 *
 * Three things to know about what moved:
 *
 * 1. **Reminders live one scroll down**, in Expanded Home — a scroll
 *    down here, or the sheet's chevron, slides the sheet up into it.
 * 2. **Enter opens the Add form, not focus mode.** U2's Home handed you to
 *    focus mode; the composer here hands what you typed to the Add form
 *   , where Save writes the note. Focus mode is still a hotkey, a tray
 *    item and the drawer away.
 * 3. **Expanded is a separate layer** (`home/ExpandedHome.tsx`), drawn over
 *    this one rather than replacing it, so a half-written composer note
 *    survives the trip up and back.
 */
/** The greeting's drop under the switcher, at the hero's scale. */
const HERO_DROP = "calc(69.3px * var(--hero, 1))";

export default function Home() {
  const { recent, onPin, onArchive, onTrash } = useRecent();
  const openView = useOverlay((state) => state.view);
  const expand = useHome((state) => state.expand);
  const onboardingDismissed = useOnboarding((state) => state.dismissed);
  const dismissOnboarding = useOnboarding((state) => state.dismiss);

  const px = (n: number) => `calc(${n}px * var(--k, 1))`;

  /*
   * The vertical rhythm is the V2 mockup's, in artboard pixels times `--k`
   * (lib/stage.ts): the greeting's line box starts 69 under the tab bar, the
   * composer 40 under the subtitle, and the sheet takes the last 301 of the
   * window. The one flexible gap is the one between the composer and the
   * sheet — the source's 35, a little less now the switcher above is as wide
   * as the greeting (never under `MIN_SHEET_GAP`); on a taller window it
   * grows, and on a window too small for the artboard even at the smallest
   * scale the whole screen scrolls rather than letting the sheet slide over
   * the composer.
   *
   * The greeting and the composer (the "hero") draw at `--hero`, not `k`:
   *  `k` at the artboard's proportions, but in a window
   * narrower than 16:9 they grow into the height that would otherwise sit
   * empty, keeping the sheet clear (lib/stage.ts, `heroScale`). Where a
   * tall, narrow window still has height to spare once the hero has reached
   * its width cap, the pair sits centred between the switcher and the sheet:
   *  the space above and the gap below grow alike, the
   * one above never under the greeting's drop, so the two are equal once
   * there is room for both to pass it. At full screen there is not, and the
   * drawn layout stands.
   */
  return (
    <div className="flex flex-[1_0_auto] flex-col items-center">
      <div aria-hidden="true" data-hero-spare="" style={{ flex: "1 1 0px", minHeight: HERO_DROP }} />

      <header
        className="flex flex-col items-center text-center"
        style={{ ["--k" as string]: "var(--hero)", paddingInline: 16 }}
      >
        <h1
          className="text-[var(--color-home-greeting)]"
          style={{
            fontFamily: "var(--font-display)",
            fontWeight: 400,
            fontSize: `max(30px, ${px(62.5)})`,
            lineHeight: px(70),
          }}
        >
          Welcome back!
        </h1>
        <p
          className="text-[var(--color-home-subtitle)]"
          style={{
            fontFamily: "var(--font-body)",
            fontSize: `max(16px, ${px(30.75)})`,
            lineHeight: px(36),
            marginTop: px(-4.1),
          }}
        >
          You got something on your mind?
        </p>
      </header>

      <div style={{ ["--k" as string]: "var(--hero)", marginTop: px(40.2) }}>
        <HomeComposer />
      </div>

      <div aria-hidden="true" style={{ flex: "1 1 0px", minHeight: px(MIN_SHEET_GAP) }} />

      <div className="self-stretch">
        <RecentSheet
          notes={recent}
          // A card opens the View overlay, stepping through this row.
          onOpen={(note) => openView(note, recent ?? [])}
          onPin={onPin}
          onArchive={onArchive}
          onTrash={onTrash}
          onExpand={expand}
          empty={
            onboardingDismissed ? (
              <p>Write something above and it will show up here.</p>
            ) : (
              // The hint and its button read as one line of help.
              <div className="flex items-center gap-4">
                <p>
                  <span className="block">This is where your notes live at a glance.</span>
                  <span className="block">Write on the note above to make your first one.</span>
                </p>
                <button
                  type="button"
                  onClick={dismissOnboarding}
                  className="shrink-0 rounded-full border border-[var(--color-sheet-line)] px-3 py-1 text-[var(--color-home-heading)] transition-colors hover:bg-[var(--color-surface-overlay)]"
                >
                  Got it
                </button>
              </div>
            )
          }
        />
      </div>
    </div>
  );
}
