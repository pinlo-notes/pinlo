import { useCallback, useEffect, useRef, useState } from "react";

import { useNarrow } from "../../lib/narrow";
import { currentSection, type Jump, type SectionTop } from "../../lib/scrollSpy";
import AboutCard from "./AboutCard";
import AppearanceCard from "./AppearanceCard";
import BackupCard from "./BackupCard";
import ExportCard from "./ExportCard";
import FloatingCard from "./FloatingCard";
import FolderSyncCard from "./FolderSyncCard";
import PinCard from "./PinCard";
import RemindersCard from "./RemindersCard";
import SectionIndex, { NarrowSaveError, type IndexEntry } from "./SectionIndex";
import TagsCard from "./TagsCard";

export const SECTIONS: readonly IndexEntry[] = [
  { id: "settings-appearance", label: "Appearance", glyph: "appearance" },
  { id: "settings-tags", label: "Tags & apps", glyph: "tags" },
  { id: "settings-reminders", label: "Reminders", glyph: "reminders" },
  { id: "settings-sync", label: "Folder sync", glyph: "sync" },
  { id: "settings-export", label: "Export & import", glyph: "export" },
  { id: "settings-backup", label: "Backup", glyph: "backup" },
  { id: "settings-pin", label: "PIN lock", glyph: "pin" },
  { id: "settings-floating", label: "Floating notes", glyph: "floating" },
  { id: "settings-about", label: "About", glyph: "about" },
];

/** `main`'s top padding, wide: a jump leaves the section's heading this far down. */
const MAIN_TOP = 32;

/**
 * Settings (References/Settings): the same settings as before,
 * regrouped into a card per section. Wide (900 and up) it has a section
 * index on the left that follows the scroll and jumps on a click; the
 * content column is capped at 760. Narrow, the index goes, the panel runs
 * edge to edge and every row stacks its control under its label.
 */
export default function Settings() {
  const narrow = useNarrow();
  const scrollRef = useRef<HTMLDivElement>(null);
  const jump = useRef<Jump | null>(null);
  const [current, setCurrent] = useState<string | null>(SECTIONS[0]!.id);

  const spy = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const tops: SectionTop[] = [];
    for (const section of SECTIONS) {
      const el = document.getElementById(section.id);
      if (el) tops.push({ id: section.id, top: el.getBoundingClientRect().top - base });
    }
    setCurrent(
      currentSection(
        tops,
        { scrollTop: scroller.scrollTop, viewHeight: scroller.clientHeight, scrollHeight: scroller.scrollHeight },
        jump.current,
      ),
    );
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    spy();
    scroller.addEventListener("scroll", spy, { passive: true });
    window.addEventListener("resize", spy);
    // Cards change height as they load (tags, the sync folder) and as forms open.
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(spy) : null;
    if (observer && scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    return () => {
      scroller.removeEventListener("scroll", spy);
      window.removeEventListener("resize", spy);
      observer?.disconnect();
    };
  }, [spy]);

  function jumpTo(id: string) {
    const scroller = scrollRef.current;
    const section = document.getElementById(id);
    if (!scroller || !section) return;
    const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - MAIN_TOP;
    if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top });
    else scroller.scrollTop = top;
    jump.current = { id, scrollTop: scroller.scrollTop };
    setCurrent(id);
    document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
  }

  return (
    // The drawing leaves line-height at the browser's normal (the app's base
    // is 1.5); only its multi-line explanations set 1.5, and so do ours.
    <div className="flex min-h-0 flex-1" data-settings-page style={{ lineHeight: "normal" }}>
      {!narrow && <SectionIndex entries={SECTIONS} current={current} onJump={jumpTo} />}
      <div
        ref={scrollRef}
        data-settings-scroll
        className="min-h-0 min-w-0 flex-1 overflow-y-auto"
        style={{ padding: narrow ? "22px 16px 40px" : `${MAIN_TOP}px 40px 56px`, scrollbarWidth: "none" }}
      >
        <div className="flex flex-col" style={{ maxWidth: 760, gap: 44 }} data-settings-column>
          <header className="flex flex-col" style={{ gap: 8 }}>
            <h1
              className="font-[family-name:var(--font-display)] text-[var(--color-settings-label)]"
              style={{ margin: 0, fontSize: 24, fontWeight: 600 }}
            >
              <span className="border-b-2 border-[var(--color-home-underline)]" style={{ paddingBottom: 3 }}>
                Set
              </span>
              tings
            </h1>
            <p className="text-[var(--color-ink-muted)]" style={{ margin: "8px 0 0", fontSize: 14 }}>
              How Pinlo looks, reminds you, syncs and keeps notes private on this device.
            </p>
            {narrow && <NarrowSaveError />}
          </header>
          <AppearanceCard id="settings-appearance" narrow={narrow} />
          <TagsCard id="settings-tags" narrow={narrow} />
          <RemindersCard id="settings-reminders" narrow={narrow} />
          <FolderSyncCard id="settings-sync" />
          <ExportCard id="settings-export" />
          <BackupCard id="settings-backup" />
          <PinCard id="settings-pin" />
          <FloatingCard id="settings-floating" />
          <AboutCard id="settings-about" />
        </div>
      </div>
    </div>
  );
}
