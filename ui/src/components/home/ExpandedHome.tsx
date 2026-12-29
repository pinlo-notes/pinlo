import { useEffect, useRef, useState } from "react";

import { px, useStageScale, useWindowSize } from "../../lib/stage";
import { useHome } from "../../store/home";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { RecentCardRow } from "../RecentSheet";
import TabBar from "../TabBar";
import HomeSearch from "./HomeSearch";
import ChecklistSection from "./ChecklistSection";
import DesktopSection from "./DesktopSection";
import { expandedLayout } from "./expandedLayout";
import RediscoverSection from "./RediscoverSection";
import ScrollTrack from "./ScrollTrack";
import SectionHeading from "./SectionHeading";
import StreakSection from "./StreakSection";
import UpcomingSection from "./UpcomingSection";
import { useActiveNotes } from "./useActiveNotes";
import { useRecent } from "./useRecent";
import WeekSection from "./WeekSection";

/** How long the panel takes to slide away before Minimized is back. */
const CLOSE_MS = 260;

/**
 * Expanded Home — what the Recent sheet opens into: it slides up to
 * fill the window under the tab bar, and holds search, Recent, the upcoming
 * reminders, and the rest of the dashboard below them (session 2).
 *
 * Drawn to `References/ExpandedHome/Expanded-home-*.webp`. The image is 1600
 * px wide and the artboard 1920, so every measurement here is the image's
 * times 1.2, times `--k` (`lib/stage.ts`) like the rest of Home.
 *
 * Opens on a scroll down from Minimized or the sheet's chevron (`App.tsx`,
 * `RecentSheet`). Closes on "Back to composer", or on a pull past the top:
 * scrolling up to the top of the panel does not close it on its own — a
 * fresh scroll up once already there does (`usePullToClose`).
 *
 * Minimized stays mounted underneath (inert), so the composer keeps what was
 * being typed.
 */
export default function ExpandedHome() {
  const collapse = useHome((state) => state.collapse);
  const setView = useNotes((state) => state.setView);
  const openView = useOverlay((state) => state.view);
  const { recent, onPin, onArchive, onTrash } = useRecent();
  const { all, readable } = useActiveNotes();
  const panelRef = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const [closing, setClosing] = useState(false);
  const k = useStageScale();
  const [windowWidth] = useWindowSize();
  // Narrower than the rows were drawn for, they stack (expandedLayout.ts).
  const layout = expandedLayout(windowWidth, k);

  const close = () => {
    if (closing) return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      collapse();
      return;
    }
    setClosing(true);
    setTimeout(collapse, CLOSE_MS);
  };
  usePullToClose(panelRef, close);

  return (
    <div
      className={`absolute inset-0 z-10 flex flex-col bg-[var(--color-surface)] ${
        closing ? "pinlo-expanded-out" : "pinlo-expanded-in"
      }`}
    >
      <TabBar />

      <div className="flex shrink-0 items-start justify-center" style={{ height: px(37) }}>
        <button
          type="button"
          onClick={close}
          className="flex items-center text-[var(--color-ink-muted)] transition-colors hover:text-[var(--color-home-heading)]"
          style={{ gap: px(10), fontFamily: "var(--font-body)", fontSize: `max(13px, ${px(17)})` }}
        >
          <svg
            viewBox="0 0 12 8"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ width: px(12), height: px(8) }}
          >
            <path d="M1 1.5l5 5 5-5" />
          </svg>
          Back to composer
        </button>
      </div>

      <div
        ref={panelRef}
        role="region"
        aria-label="Home"
        className={`pinlo-expanded-panel relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto border-t border-[var(--color-home-panel-line)] bg-[var(--color-sheet)] ${
          closing ? "pinlo-panel-sink" : "pinlo-panel-rise"
        }`}
        // No scrollbar down the side: the reference draws none. Wheel, keys and
        // the trackpad still scroll it.
        style={{ borderRadius: `${px(36)} ${px(36)} 0 0`, scrollbarWidth: "none" }}
      >
        <div style={{ padding: `${px(37)} ${px(60)} ${px(110)}` }}>
          <HomeSearch />

          <section aria-labelledby="home-recent" style={{ marginTop: px(32) }}>
            <SectionHeading
              id="home-recent"
              title="Recent notes"
              onSeeAll={() => void setView("notes")}
              seeAllLabel="See all notes"
            />
            {recent && recent.length > 0 ? (
              <>
                <RecentCardRow
                  notes={recent}
                  onOpen={(note) => openView(note, recent)}
                  onPin={onPin}
                  onArchive={onArchive}
                  onTrash={onTrash}
                  rowRef={setRow}
                  roomy
                  id="home-recent-row"
                  className="flex overflow-x-auto overflow-y-hidden"
                  style={{ gap: px(24), marginTop: px(14), paddingTop: px(4), scrollbarWidth: "none" }}
                />
                <div style={{ marginTop: px(21.6) }}>
                  <ScrollTrack row={row} label="Recent notes" />
                </div>
              </>
            ) : (
              <p className="text-[var(--color-ink-muted)]" style={{ marginTop: px(18), fontSize: `max(13px, ${px(17)})` }}>
                {recent === null ? "" : "No notes yet — write one on the composer."}
              </p>
            )}
          </section>

          <UpcomingSection
            onSeeAll={() => {
              // Every reminder is Your Notes' Reminders filter now, not a list in Settings.
              const notes = useNotes.getState();
              notes.clearFilter();
              notes.setLibrary("reminder");
              void setView("notes");
            }}
          />

          <div
            className="grid"
            data-stacked={layout.stacked || undefined}
            style={{
              marginTop: px(53),
              gridTemplateColumns: layout.stacked ? "1fr" : "950fr 520fr",
              columnGap: px(36),
              rowGap: px(53),
            }}
          >
            <ChecklistSection notes={readable} columns={layout.checklistColumns} />
            <WeekSection notes={all} />
          </div>

          <div
            className={layout.stacked ? "grid grid-cols-1" : "grid grid-cols-3"}
            data-stacked={layout.stacked || undefined}
            style={{ marginTop: px(53), columnGap: px(36), rowGap: px(53) }}
          >
            <DesktopSection notes={all} />
            <StreakSection notes={all} stacked={layout.stacked} />
            <RediscoverSection notes={readable} />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Closes Expanded on a pull past the top of its panel:
 * reaching the top is not enough — the wheel has to keep pulling once the
 * panel is already there. A wheel turn that starts a fresh gesture while at
 * the top closes; so does a long continued pull in the gesture that arrived
 * (a deliberate tug, not momentum petering out).
 */
function usePullToClose(ref: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    /** A gap this long between wheel events starts a new gesture. */
    const GESTURE_GAP_MS = 240;
    /** Upward travel past the top, within the arriving gesture, that still counts as a pull. */
    const TUG_PX = 900;

    let lastWheel = 0;
    let atTopBefore = panel.scrollTop <= 0;
    let pulled = 0;

    const onWheel = (event: WheelEvent) => {
      const now = performance.now();
      const freshGesture = now - lastWheel > GESTURE_GAP_MS;
      lastWheel = now;
      if (event.defaultPrevented) return;
      const atTop = panel.scrollTop <= 0;
      if (event.deltaY >= 0 || !atTop) {
        atTopBefore = atTop && event.deltaY < 0;
        pulled = 0;
        return;
      }
      if (atTopBefore && freshGesture) {
        onCloseRef.current();
        return;
      }
      pulled += -event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (pulled >= TUG_PX) onCloseRef.current();
      atTopBefore = true;
    };
    panel.addEventListener("wheel", onWheel, { passive: true });
    return () => panel.removeEventListener("wheel", onWheel);
  }, [ref]);
}
