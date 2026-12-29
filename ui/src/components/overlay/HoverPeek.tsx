import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { complexBody, depthOf } from "../../lib/checklist";
import { markdownInkVars, paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { renderMarkdown } from "../../lib/markdown";
import { useStageScale } from "../../lib/stage";
import { now } from "../../lib/time";
import { reminderTime } from "../../lib/when";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import type { Note } from "../../types";
import { PEEK_CHARS, textHead } from "../../lib/textHead";
import { Kbd, px } from "./formParts";

/** How long the pointer rests on a card before its peek appears. */
export const PEEK_DELAY_MS = 450;

/**
 * How long a peek stays once the pointer leaves its card: long enough
 * to cross the gap onto the peek, where a click opens the note's Edit.
 */
export const PEEK_GRACE_MS = 220;

/** Where the tail sits, from the peek's left edge (artboard px). */
const TAIL_X = 144;

/**
 * The hover peek over a Recent card — the whole note, larger, without
 * opening it: a strip with "Pinned • next reminder", the title, the body, the
 * checklist, and a footer saying what the keys do ("Click to open", E edit,
 * P pin). Measured off `Hover peek + right-click menu@2x.png` (display px ×
 * 0.8, as the overlays are): 425 wide, a 40px strip, 13px corners, a 44px
 * footer, and a tail pointing down at the card's centre.
 *
 * It sits beside the card, never over it, so taking the pointer does not steal
 * the card's hover: leaving the card gives a moment's grace (PEEK_GRACE_MS) to
 * reach the peek, which then stays while the pointer is on it, and a single
 * or double click on it opens the note's Edit. It
 * names the note's pictures ("3 pictures") with the strip's other facts.
 * The card owns the timing and the keys (RecentSheet). The wheel over the
 * card is the page's (over a page full of cards
 * the page would not scroll, which retires F1.2's card-reads-the-note rule);
 * the wheel over the peek itself scrolls a long note. A Complex note is
 * rendered as the View overlay renders it.
 */
/**
 * Which side of the card the peek opens on: above,
 * as drawn, when a readable peek fits there; below when it does not and
 * there is more room below (a card near the top of a scrolled or small
 * window used to push the peek off the window's top). `bodyMax` is the
 * body's height, kept inside the window on that side. In window px; `k` is
 * the stage scale; `titleLines` is 2 for a title long enough to wrap
 * (the peek shows the whole title, up to two lines).
 */
/** The title's line, artboard px: Comfortaa 25.6 on its normal line. */
const TITLE_LINE = 32;
/** Longer than this, a title is reckoned to wrap to a second line (425 wide, 20 a side). */
const ONE_LINE_TITLE = 26;
/** How tall the strip is with nothing to say: a glue strip, not an empty band. */
const BARE_STRIP = 12;

export function peekPlacement(
  anchor: { top: number; bottom: number },
  windowHeight: number,
  k: number,
  titleLines: 1 | 2 = 1,
): { side: "above" | "below"; bodyMax: number } {
  const gap = 18 * k;
  const margin = 8;
  // The strip, title, footer and padding around the body.
  const chrome = (200 + (titleLines - 1) * TITLE_LINE) * k;
  const above = anchor.top - gap - margin - chrome;
  const below = windowHeight - anchor.bottom - gap - margin - chrome;
  const readable = 160 * k;
  const side = above >= readable || above >= below ? "above" : "below";
  const room = side === "above" ? above : below;
  return { side, bodyMax: Math.min(380 * k, room) };
}

export default function HoverPeek({
  note,
  anchor,
  onHold,
  onLeave,
  onEdit,
}: {
  note: Note;
  anchor: DOMRect;
  /** The pointer reached the peek: keep it up. */
  onHold?: () => void;
  /** The pointer left the peek. */
  onLeave?: () => void;
  /** A single or double click on the peek: the note's Edit. */
  onEdit?: () => void;
}) {
  const k = useStageScale();
  const upcoming = useReminders((state) => state.upcoming);
  const paper = note.color;
  const ink = {
    title: paperInk(paper),
    body: paperInkAt(paper, "body"),
    label: paperInkAt(paper, "label"),
    rule: paperInkAt(paper, "underline"),
  };
  const due = remindersForNote(upcoming, note.id)
    .map(effectiveDueAt)
    .sort((a, b) => a - b)[0];
  const locked = note.locked;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState(false);
  const [atEnd, setAtEnd] = useState(false);

  function measure() {
    const box = scrollRef.current;
    if (!box) return;
    setOverflow(box.scrollHeight > box.clientHeight + 1);
    setAtEnd(box.scrollTop + box.clientHeight >= box.scrollHeight - 1);
  }
  useLayoutEffect(measure, [note]);
  // The wheel over the peek reads the note; one with nothing more
  // to show lets the page have it, which drops the peek with the scroll.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const listener = (event: WheelEvent) => {
      const box = scrollRef.current;
      if (!box || box.scrollHeight <= box.clientHeight + 1) return;
      event.preventDefault();
      box.scrollTop += event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    };
    root.addEventListener("wheel", listener, { passive: false });
    return () => root.removeEventListener("wheel", listener);
  }, []);


  const width = 425 * k;
  const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - TAIL_X * k), window.innerWidth - width - 8);
  const tail = anchor.left + anchor.width / 2 - left;
  // Tall enough to read a note, never taller than the room on its side.
  const { side, bodyMax: room } = peekPlacement(
    anchor,
    window.innerHeight,
    k,
    (note.title || "Untitled").length > ONE_LINE_TITLE ? 2 : 1,
  );
  const bodyMax = Math.max(40 * k, room);
  // How many pictures the note has; nothing of a locked note's.
  const pictureCount = note.locked ? 0 : (note.images?.length ?? 0);
  const pictures = pictureCount === 0 ? null : pictureCount === 1 ? "1 picture" : `${pictureCount} pictures`;
  const meta = [note.pinned ? "Pinned" : null, due !== undefined ? reminderTime(due, now()) : null, pictures].filter(
    (part): part is string => part !== null,
  );

  return createPortal(
    <div
      ref={rootRef}
      role="tooltip"
      aria-label={`Peek: ${note.title || "Untitled"}`}
      className={`${onEdit ? "cursor-pointer" : "pointer-events-none"} fixed z-40 motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]`}
      onPointerEnter={onHold}
      onPointerLeave={onLeave}
      onClick={onEdit}
      onDoubleClick={onEdit}
      style={{
        ["--k" as string]: k,
        left,
        ...(side === "above"
          ? { bottom: window.innerHeight - anchor.top + 18 * k }
          : { top: anchor.bottom + 18 * k }),
        width,
        filter: "drop-shadow(0 18px 30px rgb(0 0 0 / 0.35))",
      }}
    >
      <div className="overflow-hidden" style={{ borderRadius: px(13), background: paperVar(paper) }}>
        <div
          className="flex items-center"
          style={{
            height: px(meta.length > 0 ? 40 : BARE_STRIP),
            padding: `0 ${px(17)}`,
            gap: px(10),
            background: paperStrip(paper),
            color: ink.label,
            fontFamily: "var(--font-body)",
            fontSize: `max(11px, ${px(13.6)})`,
          }}
          data-contrast-accepted="label step 58% by design"
        >
          {meta.map((part, index) => (
            <span key={part} className="flex items-center" style={{ gap: px(10) }}>
              {index > 0 && <span aria-hidden="true">•</span>}
              {part}
            </span>
          ))}
        </div>

        <div style={{ padding: `${px(16)} ${px(20)} ${px(18)}` }}>
          <h3
            className="line-clamp-2 break-words"
            style={{ color: ink.title, fontFamily: "var(--font-display)", fontSize: `max(17px, ${px(25.6)})` }}
          >
            {note.title || "Untitled"}
          </h3>
          {locked ? (
            <p style={{ marginTop: px(8), color: ink.label, fontSize: `max(12px, ${px(15)})` }}>Locked</p>
          ) : (
            <div className="relative" style={{ marginTop: px(8) }}>
              <div
                ref={scrollRef}
                onScroll={measure}
                className="overflow-hidden"
                style={{ maxHeight: bodyMax }}
              >
                {note.kind === "complex" ? (
                  <div
                    className="pinlo-prose"
                    style={{
                      ...markdownInkVars(paper),
                      color: ink.body,
                      fontFamily: "var(--font-body)",
                      fontSize: `max(12px, ${px(16)})`,
                      lineHeight: 1.6,
                    }}
                    // renderMarkdown never emits raw HTML from the note (lib/markdown.ts).
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(complexBody(note)) }}
                  />
                ) : (
                  <>
                    {note.body_md.trim() !== "" && (
                      <p
                        className="whitespace-pre-wrap"
                        style={{
                          color: ink.body,
                          fontFamily: "var(--font-body)",
                          fontSize: `max(12px, ${px(16)})`,
                          lineHeight: px(25),
                        }}
                      >
                        {/* A huge paste is shown to a point, then "…". */}
                        {note.body_md.length > PEEK_CHARS ? `${textHead(note.body_md, PEEK_CHARS)}…` : note.body_md}
                      </p>
                    )}
                    {note.checklist.length > 0 && (
                      <>
                        <div
                          aria-hidden="true"
                          style={{ margin: `${px(14)} 0 ${px(8)}`, borderTop: `1px dashed ${ink.rule}` }}
                        />
                        <ul style={{ fontFamily: "var(--font-body)", fontSize: `max(12px, ${px(15.2)})` }}>
                          {note.checklist.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center"
                              style={{
                                gap: px(10),
                                minHeight: px(25),
                                paddingLeft: px(22 * depthOf(item)),
                                color: item.done ? ink.label : ink.body,
                              }}
                            >
                              <span
                                aria-hidden="true"
                                className="shrink-0"
                                style={{
                                  width: px(14),
                                  height: px(14),
                                  borderRadius: px(3),
                                  border: `1.4px solid ${ink.title}`,
                                  background: item.done ? ink.title : "transparent",
                                  opacity: item.done ? 0.55 : 1,
                                }}
                              />
                              <span className={item.done ? "line-through" : ""}>{item.text}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                )}
              </div>
              {/* More below: the paper fades out over the last lines until the end is reached. */}
              {overflow && !atEnd && (
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0"
                  style={{ height: px(48), background: `linear-gradient(to bottom, transparent, ${paperVar(paper)})` }}
                />
              )}
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-between bg-[var(--color-overlay-panel)] text-[var(--color-ink-muted)]"
          style={{
            height: px(44),
            padding: `0 ${px(17)}`,
            fontFamily: "var(--font-body)",
            fontSize: `max(11px, ${px(13.6)})`,
          }}
        >
          <span>{overflow ? "Scroll to read · click to edit" : "Click to edit"}</span>
          <span className="flex items-center" style={{ gap: px(8) }}>
            <Kbd>E</Kbd> edit
            <span style={{ width: px(6) }} />
            <Kbd>P</Kbd> {note.pinned ? "unpin" : "pin"}
          </span>
        </div>
      </div>
      {/* The tail, pointing at the card: from the footer (its colour) when
          the peek is above, from the strip when it is below. */}
      <span
        aria-hidden="true"
        data-peek-side={side}
        className={`absolute ${side === "above" ? "bg-[var(--color-overlay-panel)]" : ""}`}
        style={{
          left: tail - 9 * k,
          ...(side === "above" ? { bottom: -8 * k } : { top: -8 * k, background: paperStrip(paper) }),
          width: 18 * k,
          height: 18 * k,
          transform: "rotate(45deg)",
          borderRadius: 2,
          zIndex: -1,
        }}
      />
    </div>,
    document.body,
  );
}
