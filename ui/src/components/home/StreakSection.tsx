import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { px, useStageScale } from "../../lib/stage";
import { platform } from "../../platform";
import type { Note, WritingDay } from "../../types";
import SectionHeading from "./SectionHeading";
import { localDay } from "./reminderView";
import { paperInk, paperVar } from "../../lib/colors";
import {
  currentStreak,
  dayStory,
  heatmap,
  longestStreak,
  monthLabels,
  weeksThatFit,
  type DayStory,
  type HeatCell,
  type StoryNote,
} from "./streak";

/** The whole log: the longest streak is "ever", and the log is one row a day. */
const SINCE = "1970-01-01";

const LEVEL_VAR = [
  "var(--color-home-heat-0)",
  "var(--color-home-heat-1)",
  "var(--color-home-heat-2)",
  "var(--color-home-heat-3)",
  "var(--color-home-heat-4)",
] as const;

/**
 * "Writing streak" on Expanded Home: the current streak large, the
 * longest on the right, and an 18-week heatmap of the writing log, Monday at
 * the top, this week on the right, Less -> More underneath.
 *
 * Drawn to Expanded-home-*.webp (image px x 1.2): 18 x 7 cells on a 22.5 px
 * pitch starting 40 px in and 106 px down, the legend at the bottom right.
 *
 * Stacked (a window narrower than the rows were drawn for), the box is a
 * whole line wide: the heatmap shows as many weeks as fit, up to a year, with
 * the months named over it. Side by side it is
 * as drawn.
 */
export default function StreakSection({ notes, stacked = false }: { notes: Note[] | null; stacked?: boolean }) {
  const [days, setDays] = useState<WritingDay[] | null>(null);
  const [now] = useState(() => Date.now());
  const k = useStageScale();
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!stacked || !box) return;
    const read = () => setBoxWidth(box.getBoundingClientRect().width);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(box);
    return () => observer.disconnect();
  }, [stacked]);

  // In artboard px: 48 in from each side, a 21.6 cell and a 5.4 gap a column.
  const weeks = stacked ? weeksThatFit(boxWidth - 2 * 48 * k + 5.4 * k, (21.6 + 5.4) * k) : weeksThatFit(0, 1);
  // Room above the cells for the months' row, and below them for the legend,
  // which a full-width heatmap now runs over (it sat beside 18 weeks).
  const monthRow = stacked ? 22 : 0;
  const legendRow = stacked ? 20 : 0;

  // Re-read when the notes change: an edit can start today's square.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const log = await (await platform()).listWritingDays(SINCE);
      if (!cancelled) setDays(log);
    })();
    return () => {
      cancelled = true;
    };
  }, [notes]);

  const today = localDay(now);
  const current = useMemo(() => currentStreak(days ?? [], today), [days, today]);
  const longest = useMemo(() => longestStreak(days ?? []), [days]);
  const columns = useMemo(() => heatmap(days ?? [], now, weeks), [days, now, weeks]);
  const months = useMemo(() => (stacked ? monthLabels(columns) : []), [columns, stacked]);
  const active = columns.flat().filter((cell) => cell.edits > 0).length;

  // The day tooltip: one Tab stop on the map, today's
  // square first; arrows move it; hover or focus shows the day's story.
  const [stop, setStop] = useState(today);
  const [shown, setShown] = useState<{ cell: HeatCell; anchor: DOMRect } | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const show = (cell: HeatCell, element: HTMLElement) => setShown({ cell, anchor: element.getBoundingClientRect() });

  useEffect(() => {
    if (!shown) return;
    const hide = () => setShown(null);
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [shown]);

  function onMapKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      if (shown) {
        event.stopPropagation();
        setShown(null);
      }
      return;
    }
    // Columns are weeks, rows are days: left / right a week, up / down a day.
    const moves: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const x = columns.findIndex((column) => column.some((cell) => cell.day === stop));
    if (x < 0) return;
    const y = columns[x]!.findIndex((cell) => cell.day === stop);
    const next = columns[x + move[0]]?.[y + move[1]];
    if (!next || next.future) return;
    setStop(next.day);
    mapRef.current?.querySelector<HTMLElement>(`[data-day="${next.day}"]`)?.focus();
  }

  /** A square's own name: its date and how much was written. */
  const cellLabel = (cell: HeatCell) =>
    `${dayStory(cell.day, [], [], today).date}: ${
      cell.edits > 0 ? `wrote ${cell.edits === 1 ? "once" : `${cell.edits} times`}` : "no writing"
    }`;

  return (
    <section aria-labelledby="home-streak" className="flex flex-col">
      <SectionHeading id="home-streak" title="Writing streak" meta={`Last ${weeks} weeks`} />
      <div
        ref={boxRef}
        data-home-box="streak"
        className="relative border border-[var(--color-home-card-line)] bg-[var(--color-home-card)]"
        style={{ marginTop: px(18), height: px(346.8 + monthRow + legendRow), borderRadius: px(17), fontFamily: "var(--font-body)" }}
      >
        <div className="absolute" style={{ left: px(25.2), top: px(16) }}>
          <p className="flex items-baseline text-[var(--color-home-heading)]" style={{ gap: px(14) }}>
            <span style={{ fontFamily: "var(--font-display)", fontSize: `max(28px, ${px(52.8)})`, lineHeight: px(64) }}>
              {current}
            </span>
            <span className="text-[var(--color-ink-muted)]" style={{ fontFamily: "var(--font-display)", fontSize: `max(14px, ${px(24)})` }}>
              {current === 1 ? "day" : "days"}
            </span>
          </p>
          <p className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(18)})` }}>
            Current streak
          </p>
        </div>
        {/* Only once it says something the big number does not. */}
        {longest > current && (
          <div className="absolute text-right" style={{ right: px(26.4), top: px(55) }}>
            <p className="text-[var(--color-home-heading)]" style={{ fontSize: `max(13px, ${px(21.6)})`, fontWeight: 700 }}>
              {longest} {longest === 1 ? "day" : "days"}
            </p>
            <p className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(18)})` }}>
              Longest
            </p>
          </div>
        )}

        <div
          ref={mapRef}
          role="group"
          aria-label={`Writing on ${active} of the last ${weeks * 7} days`}
          onKeyDown={onMapKeyDown}
          className="absolute flex"
          style={{ left: px(48), top: px(127.2 + monthRow), gap: px(5.4) }}
        >
          {columns.map((column) => (
            <div key={column[0]!.day} className="flex flex-col" style={{ gap: px(5.4) }}>
              {column.map((cell) => (
                <span
                  key={cell.day}
                  data-day={cell.day}
                  data-level={cell.future ? undefined : cell.level}
                  aria-hidden={cell.future || undefined}
                  role={cell.future ? undefined : "img"}
                  aria-label={cell.future ? undefined : cellLabel(cell)}
                  aria-describedby={shown?.cell.day === cell.day ? "home-streak-day" : undefined}
                  tabIndex={cell.future ? undefined : cell.day === stop ? 0 : -1}
                  onMouseEnter={cell.future ? undefined : (event) => show(cell, event.currentTarget)}
                  onMouseLeave={cell.future ? undefined : () => setShown(null)}
                  onFocus={
                    cell.future
                      ? undefined
                      : (event) => {
                          setStop(cell.day);
                          show(cell, event.currentTarget);
                        }
                  }
                  onBlur={cell.future ? undefined : () => setShown(null)}
                  className="outline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--color-home-heading)]"
                  style={{
                    width: px(21.6),
                    height: px(21.6),
                    borderRadius: px(3.6),
                    background: cell.future ? "transparent" : LEVEL_VAR[cell.level],
                  }}
                />
              ))}
            </div>
          ))}
        </div>

        {shown && (
          <DayTooltip
            story={dayStory(shown.cell.day, days ?? [], notes ?? [], today, shown.cell.level)}
            anchor={shown.anchor}
          />
        )}

        {months.map((month) => (
          <span
            key={month.column}
            aria-hidden="true"
            data-testid="heat-month"
            className="absolute text-[var(--color-ink-muted)]"
            style={{ left: px(48 + month.column * 27), top: px(127.2), fontSize: `max(11px, ${px(15)})`, lineHeight: 1 }}
          >
            {month.name}
          </span>
        ))}

        <div
          aria-hidden="true"
          className="absolute flex items-center text-[var(--color-ink-muted)]"
          style={{ right: px(24), bottom: px(9.6), gap: px(5.4), fontSize: `max(11px, ${px(15)})` }}
        >
          Less
          {LEVEL_VAR.map((color) => (
            <span key={color} style={{ width: px(13.2), height: px(13.2), borderRadius: px(2.4), background: color }} />
          ))}
          More
        </div>
      </div>
    </section>
  );
}

/** The day tooltip's width, CSS px. */
const TIP_WIDTH = 270;

/**
 * A day's story by its square:
 * above it, or below when there is no room above, kept inside the window.
 * Shell tokens and each note's own paper only.
 */
function DayTooltip({ story, anchor }: { story: DayStory; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const height = ref.current?.getBoundingClientRect().height ?? 0;
    const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - TIP_WIDTH / 2), window.innerWidth - TIP_WIDTH - 8);
    const above = anchor.top - height - 10;
    setPlace({ left, top: above < 8 ? anchor.bottom + 10 : above });
  }, [anchor, story]);

  const chip = (note: StoryNote) => (
    <span key={note.id} className="flex min-w-0 items-center" style={{ gap: 8 }}>
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center"
        style={{ width: 18, height: 18, borderRadius: 4, background: paperVar(note.color), color: paperInk(note.color), fontSize: 11 }}
      >
        {note.emoji || (note.title.trim()[0] ?? "?").toUpperCase()}
      </span>
      <span className="truncate">{note.title.trim() || "Untitled"}</span>
    </span>
  );
  const list = (label: string, items: StoryNote[]) =>
    items.length === 0 ? null : (
      <div style={{ marginTop: 10 }}>
        <div className="uppercase text-[var(--color-ink-muted)]" style={{ fontSize: 11, letterSpacing: "0.08em" }}>
          {label}
        </div>
        <div className="flex flex-col text-[var(--color-ink)]" style={{ gap: 5, marginTop: 5 }}>
          {items.slice(0, 3).map(chip)}
          {items.length > 3 && (
            <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
              +{items.length - 3} more
            </span>
          )}
        </div>
      </div>
    );

  return createPortal(
    <div
      ref={ref}
      id="home-streak-day"
      role="tooltip"
      className="pointer-events-none fixed z-50 border border-[var(--color-home-card-line)] bg-[var(--color-overlay-panel)] shadow-[var(--shadow-raised)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      style={{
        left: place?.left ?? -9999,
        top: place?.top ?? -9999,
        width: TIP_WIDTH,
        padding: "14px 16px",
        borderRadius: 12,
        fontFamily: "var(--font-body)",
        fontSize: 14,
        lineHeight: 1.35,
      }}
    >
      <div className="flex items-baseline justify-between" style={{ gap: 8 }}>
        <span className="text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)", fontSize: 17 }}>
          {story.date}
        </span>
        {story.relative && (
          <span className="shrink-0 text-[var(--color-ink-muted)]" style={{ fontSize: 12 }}>
            {story.relative}
          </span>
        )}
      </div>
      <div className="text-[var(--color-ink-muted)]" style={{ marginTop: 4 }}>
        {story.amount}
      </div>
      {list("New", story.created)}
      {list("Edited", story.edited)}
      {story.streak && (
        <div
          className="flex items-center border-t border-[var(--color-home-card-rule)] text-[var(--color-ink)]"
          style={{ marginTop: 10, paddingTop: 9, gap: 7 }}
        >
          <span aria-hidden="true">{story.streak.kind === "in" ? "🔥" : story.streak.kind === "today" ? "✏️" : "○"}</span>
          <span>{story.streak.text}</span>
        </div>
      )}
    </div>,
    document.body,
  );
}
