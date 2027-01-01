import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { shownTitle } from "../../lib/links";
import { CLOSED, type BoardRect, type OpenSides } from "../../lib/board";
import { reminderTime } from "../../lib/when";
import { effectiveDueAt } from "../../store/reminders";
import type { FocusNote, Reminder, SnoozePreset, Tag } from "../../types";
import { checklistLabel } from "../notes/NotesGrid";
import { BoardPictures } from "../NoteImages";
import Linkified, { ColorText } from "../Linkified";
import MarkdownThumb from "../MarkdownThumb";
import {
  BellIcon,
  ChecklistIcon,
  CodeIcon,
  DotsIcon,
  LockIcon,
  PinFilledIcon,
} from "../overlay/icons";

/** Resizing clamps to this floor and ceiling (O3's), in CSS px. */
const MIN_CARD_SIZE = { width: 160, height: 110 };
const MAX_CARD_SIZE = { width: 520, height: 440 };

/** The quick actions under a card with a reminder, as drawn (focused-filter). */
const QUICK_SNOOZES: { preset: SnoozePreset; label: string }[] = [
  { preset: "fifteen_minutes", label: "15m" },
  { preset: "one_hour", label: "1h" },
  { preset: "tomorrow", label: "Tomorrow" },
];

/** A card that doesn't match the search, as drawn ("the rest dim to 22%"). */
export const DIMMED_OPACITY = 0.22;

/** The band's height: 45 drawn, ÷ 1.5625. */
const BAND_HEIGHT = 29;

/** The arrow keys move a card this far, board px; with Shift, `MOVE_STEP_FAR`. */
const MOVE_STEP = 8;
const MOVE_STEP_FAR = 40;
/** Room kept for the "+N" chip when a card's tags don't all fit. */
const MORE_CHIP_WIDTH = 36;
/** The footer row's gap between chips. */
const CHIP_GAP = 5;

export interface CardBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * The slight angle a card sits at on the free board, as drawn (cards at
 * slight angles): steady per note, within ±1.5°, and none while it is held.
 */
export function cardTilt(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return ((Math.abs(hash) % 31) - 15) / 10;
}

interface BoardCardProps {
  note: FocusNote;
  tags: Tag[];
  /** What the screen shows of the board, board px: a drag or a resize stays inside it. */
  bounds: BoardRect;
  /** The board's zoom: the pointer moves in screen px, the card in board px. */
  zoom?: number;
  /** Searching, and this card does not match: it dims to 22 %. */
  dimmed?: boolean;
  /** Tidy's columns stand: the card sits straight, as drawn. */
  upright?: boolean;
  reminder: Reminder | null;
  now: number;
  /** Held mid drag with the pointer here, window px; `null` once let go. Near an edge the board moves along. */
  onHold?: ((point: { x: number; y: number; open: OpenSides } | null) => void) | undefined;
  /** The sides that lead on to another screen, for a pointer here: the card passes them as it is dragged. */
  sidesAt?: ((clientX: number, clientY: number) => OpenSides) | undefined;
  /** Drawn for a card another screen is dragging: lifted, and nothing on it answers. */
  carried?: boolean;
  onOpen: () => void;
  onMove: (left: number, top: number) => void;
  onResize: (width: number, height: number) => void;
  onSnooze: (preset: SnoozePreset) => void;
  onComplete: () => void;
  /**
   * Focus mode on every screen: part of the card is past the window's edge
   * mid drag, held by the pointer `at` (`null`: none of it is any more).
   */
  onDragOutside?: ((at: Grip | null) => void) | undefined;
  /** Let go outside the window: resolves true if another screen took the card. */
  onDropOutside?: ((at: Grip) => Promise<boolean>) | undefined;
}

/** A held card: the pointer in the window's px, and where on the card it is, board px from its corner. */
export interface Grip {
  x: number;
  y: number;
  grabX: number;
  grabY: number;
}

/** The pointer is over another screen: the card follows it anywhere. */
const OPEN: OpenSides = { left: true, top: true, right: true, bottom: true };

/** If the other screen has not taken a card by now, it stays here. */
const TAKEN_MS = 2000;

/** Whether a pointer at this client point is outside the window. */
function outsideWindow(clientX: number, clientY: number): boolean {
  return clientX < 0 || clientY < 0 || clientX >= window.innerWidth || clientY >= window.innerHeight;
}

/**
 * One card on the Focused board: Home's card family (the paper, its
 * strip, the display face, the footer chips), dragged anywhere and kept where
 * it is left on this board. With a reminder it offers the quick actions (15m,
 * 1h, Tomorrow, Done) while the pointer or the keyboard is on it; a locked
 * note stays locked ("Locked · enter PIN to open"); a note attached to an app
 * carries "Also in <app>".
 */
export default function BoardCard({
  note,
  tags,
  bounds,
  zoom = 1,
  dimmed = false,
  upright = false,
  reminder,
  now,
  carried = false,
  sidesAt,
  onHold,
  onOpen,
  onMove,
  onResize,
  onSnooze,
  onComplete,
  onDragOutside,
  onDropOutside,
}: BoardCardProps) {
  // Dragged off the window toward another screen, and taken.
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  const [pos, setPos] = useState({ left: note.card.x, top: note.card.y });
  const [size, setSize] = useState({ width: note.card.width, height: note.card.height });
  const [held, setHeld] = useState(carried);
  const [hot, setHot] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    /** The board point under the pointer at the press: the card moves by the board, which may itself be moving. */
    from: { x: number; y: number };
    lastX: number;
    lastY: number;
    moved: boolean;
    outside: boolean;
    /** Part of the card is on its way to another screen. */
    across: boolean;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originWidth: number;
    originHeight: number;
  } | null>(null);

  useEffect(() => {
    if (!dragRef.current) setPos({ left: note.card.x, top: note.card.y });
  }, [note.card.x, note.card.y]);
  useEffect(() => {
    if (!resizeRef.current) setSize({ width: note.card.width, height: note.card.height });
  }, [note.card.width, note.card.height]);

  // A title that is only a web address reads shorter.
  const label = shownTitle(note.title);
  const showLocked = note.locked;
  const preview = paperInkAt(note.color, "preview");
  const checklist = showLocked ? null : checklistLabel(note);
  // Pictures: whole, in the card's spare height, text under them.
  const pictures = showLocked ? [] : (note.images ?? []);
  const due = reminder ? effectiveDueAt(reminder) : null;

  /** The board point under a window point, in this view. */
  function boardPoint(clientX: number, clientY: number) {
    return { x: bounds.left + clientX / zoom, y: bounds.top + clientY / zoom };
  }

  /** The card under the pointer that holds it, kept on the screen. */
  function follow(drag: NonNullable<typeof dragRef.current>) {
    const at = boardPoint(drag.lastX, drag.lastY);
    const left = drag.originLeft + at.x - drag.from.x;
    const top = drag.originTop + at.y - drag.from.y;
    // Past a side with another screen the card goes on, its rest drawn there.
    const open = onDragOutside ? (drag.outside ? OPEN : (sidesAt?.(drag.lastX, drag.lastY) ?? CLOSED)) : CLOSED;
    const next = {
      left: clamp(left, open.left ? -Infinity : bounds.left, open.right ? Infinity : bounds.right - size.width),
      top: clamp(top, open.top ? -Infinity : bounds.top, open.bottom ? Infinity : bounds.bottom - size.height),
    };
    setPos(next);
    if (!onDragOutside) return;
    const across =
      drag.outside ||
      next.left < bounds.left ||
      next.top < bounds.top ||
      next.left + size.width > bounds.right ||
      next.top + size.height > bounds.bottom;
    if (across) onDragOutside(gripOf(drag));
    else if (drag.across) onDragOutside(null);
    drag.across = across;
    setLeaving(across);
  }

  function gripOf(drag: NonNullable<typeof dragRef.current>): Grip {
    return { x: drag.lastX, y: drag.lastY, grabX: drag.from.x - drag.originLeft, grabY: drag.from.y - drag.originTop };
  }

  // The board moved under a held card (the edge, a two-finger scroll, a
  // pinch): the card stays with the pointer.
  const followRef = useRef(follow);
  useLayoutEffect(() => {
    followRef.current = follow;
  });
  useLayoutEffect(() => {
    if (dragRef.current?.moved) followRef.current(dragRef.current);
  }, [bounds.left, bounds.top, zoom]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // Only the primary button drags a card; the middle one pans the board.
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: pos.left,
      originTop: pos.top,
      from: boardPoint(event.clientX, event.clientY),
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
      outside: false,
      across: false,
    };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
    drag.moved = true;
    setHeld(true);
    drag.outside = onDragOutside !== undefined && outsideWindow(event.clientX, event.clientY);
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    follow(drag);
    // Off this window it is on its way to another screen: this board stays.
    onHold?.(drag.outside ? null : { x: event.clientX, y: event.clientY, open: sidesAt?.(event.clientX, event.clientY) ?? CLOSED });
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    setHeld(false);
    onHold?.(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (!drag) return;
    if (drag.outside && onDropOutside) {
      // Another screen takes it, or it goes back where it was picked up.
      const back = () => {
        setGone(false);
        setPos({ left: drag.originLeft, top: drag.originTop });
      };
      void onDropOutside(gripOf(drag)).then(
        (taken) => {
          setLeaving(false);
          if (!taken) return back();
          setGone(true);
          // The board reloads without it; if the other screen couldn't save
          // it, it is still this one's.
          setTimeout(back, TAKEN_MS);
        },
        () => {
          setLeaving(false);
          back();
        },
      );
      return;
    }
    if (drag.across) onDragOutside?.(null);
    setLeaving(false);
    if (drag.moved) {
      // Whole on this screen, where the pointer is.
      const left = Math.round(clamp(pos.left, bounds.left, bounds.right - size.width));
      const top = Math.round(clamp(pos.top, bounds.top, bounds.bottom - size.height));
      setPos({ left, top });
      onMove(left, top);
    } else onOpen();
  }

  /** Windows took the pointer away mid drag: the card goes back where it was picked up. */
  function onPointerCancel() {
    const drag = dragRef.current;
    dragRef.current = null;
    setHeld(false);
    onHold?.(null);
    if (!drag?.moved) return;
    if (drag.across) onDragOutside?.(null);
    setLeaving(false);
    setPos({ left: drag.originLeft, top: drag.originTop });
  }

  function onResizeDown(event: ReactPointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originWidth: size.width,
      originHeight: size.height,
    };
  }

  function resized(width: number, height: number) {
    return {
      width: clamp(width, MIN_CARD_SIZE.width, Math.min(MAX_CARD_SIZE.width, bounds.right - pos.left)),
      height: clamp(height, MIN_CARD_SIZE.height, Math.min(MAX_CARD_SIZE.height, bounds.bottom - pos.top)),
    };
  }

  function onResizeMove(event: ReactPointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    setSize(
      resized(
        resize.originWidth + (event.clientX - resize.startX) / zoom,
        resize.originHeight + (event.clientY - resize.startY) / zoom,
      ),
    );
  }

  function onResizeUp(event: ReactPointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!resizeRef.current) return;
    resizeRef.current = null;
    onResize(Math.round(size.width), Math.round(size.height));
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  /** The keyboard's resize: each arrow applies and saves (no release on a keyboard). */
  function onResizeKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? 32 : 8;
    const deltas: Record<string, [number, number]> = {
      ArrowRight: [step, 0],
      ArrowLeft: [-step, 0],
      ArrowDown: [0, step],
      ArrowUp: [0, -step],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = resized(size.width + delta[0], size.height + delta[1]);
    setSize(next);
    onResize(Math.round(next.width), Math.round(next.height));
  }

  /**
   * The keyboard's move: on the card's Open button the arrow keys
   * move the card, kept on the screen as a drag is, and save it as a drag does.
   */
  function onMoveKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? MOVE_STEP_FAR : MOVE_STEP;
    const deltas: Record<string, [number, number]> = {
      ArrowRight: [step, 0],
      ArrowLeft: [-step, 0],
      ArrowDown: [0, step],
      ArrowUp: [0, -step],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = {
      left: Math.round(clamp(pos.left + delta[0], bounds.left, bounds.right - size.width)),
      top: Math.round(clamp(pos.top + delta[1], bounds.top, bounds.bottom - size.height)),
    };
    setPos(next);
    onMove(next.left, next.top);
  }

  // The footer shows whole tag chips, then "+N" for the rest. While
  // what the row holds (or its width) is new, every chip is drawn so it can
  // be measured; then the ones past the row's room are hidden.
  const chipsRef = useRef<HTMLDivElement>(null);
  const measureKey = [tags.map((tag) => tag.id).join(" "), size.width, checklist, due, now].join("|");
  const [fit, setFit] = useState<{ key: string; shown: number } | null>(null);
  const measured = fit?.key === measureKey ? fit.shown : null;
  useLayoutEffect(() => {
    const row = chipsRef.current;
    if (measured !== null || !row) return;
    const room = row.clientWidth;
    // Not laid out (a hidden window, a test): every chip.
    if (room <= 0) {
      setFit({ key: measureKey, shown: tags.length });
      return;
    }
    let used = 0;
    let shown = 0;
    const tagChips: HTMLElement[] = [];
    for (const child of Array.from(row.children) as HTMLElement[]) {
      if (child.dataset.tagChip !== undefined) tagChips.push(child);
      else if (child.dataset.moreChip === undefined) used += child.offsetWidth + CHIP_GAP;
    }
    for (const chip of tagChips) {
      const rest = tagChips.length - shown - 1;
      const reserve = rest > 0 ? MORE_CHIP_WIDTH + CHIP_GAP : 0;
      if (used + chip.offsetWidth + reserve > room) break;
      used += chip.offsetWidth + CHIP_GAP;
      shown += 1;
    }
    setFit({ key: measureKey, shown });
  }, [measured, measureKey, tags.length]);
  const shownTags = measured ?? tags.length;

  // Taps on the actions must not also start a drag or open the note.
  const stop = (event: ReactPointerEvent) => event.stopPropagation();

  return (
    <div
      data-board-card={note.id}
      style={{
        position: "absolute",
        left: pos.left,
        top: pos.top,
        width: size.width,
        height: size.height,
        transform: held ? "scale(1.02)" : upright ? undefined : `rotate(${cardTilt(note.id)}deg)`,
        zIndex: held ? 30 : hot ? 15 : 10,
        opacity: gone ? 0 : dimmed ? DIMMED_OPACITY : 1,
        pointerEvents: gone ? "none" : undefined,
        transition: "opacity var(--duration-base) var(--ease-out)",
        // A control's focus ring in the paper's ink (index.css).
        ["--card-ink" as string]: paperInk(note.color),
      }}
      data-dimmed={dimmed || undefined}
      data-leaving={leaving || undefined}
      data-contrast-accepted={dimmed ? "dimmed to 22 % while searching, by design (F1.4)" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHot(false);
      }}
      className="pointer-events-auto cursor-grab touch-none select-none active:cursor-grabbing"
    >
      <article
        aria-label={label}
        data-note-id={note.id}
        className="flex h-full flex-col overflow-hidden"
        style={{
          background: paperVar(note.color),
          color: paperInk(note.color),
          // Full strength on the board, whatever its fade on the desktop
          // ("Faded on the desktop" measured 2.1:1 here).
          borderRadius: 10,
          boxShadow: held ? "var(--shadow-paper-lift)" : "0 6px 18px rgb(0 0 0 / 0.22)",
        }}
      >
        <div
          className="flex shrink-0 items-center"
          style={{ height: BAND_HEIGHT, background: paperStrip(note.color), color: preview, padding: "0 8px 0 9px", gap: 5 }}
        >
          {note.also_in && (
            <span
              className="flex min-w-0 items-center rounded-full"
              data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
              style={{ height: 20, padding: "0 8px 0 6px", gap: 5, background: "rgb(0 0 0 / 0.085)", fontSize: 12 }}
            >
              <CodeIcon size={13} className="shrink-0" />
              <span className="truncate">Also in {note.also_in}</span>
            </span>
          )}
          <span className="flex-1" />
          {note.pinned && (
            <span role="img" aria-label="Pinned" className="flex size-5 items-center justify-center">
              <PinFilledIcon size={13} />
            </span>
          )}
          <button
            type="button"
            aria-label={`Open ${label}`}
            aria-describedby={`board-move-${note.id}`}
            onPointerDown={stop}
            onClick={onOpen}
            onKeyDown={onMoveKeyDown}
            className="flex size-6 shrink-0 items-center justify-center rounded-md transition hover:bg-black/15"
          >
            <DotsIcon size={16} />
          </button>
          <span id={`board-move-${note.id}`} hidden>
            Arrow keys move the card; with Shift, further.
          </span>
        </div>

        <div className="flex min-h-0 flex-1 flex-col" style={{ padding: "7px 13px 0" }}>
          {pictures.length > 0 && <BoardPictures images={pictures} />}
          <h3
            className="line-clamp-2 w-full shrink-0 [overflow-wrap:anywhere]"
            style={{ fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 17, lineHeight: "22px" }}
          >
            {/* The note's emoji, before its title. */}
            {note.emoji && (
              <span aria-hidden="true" style={{ marginRight: "0.35em" }}>
                {note.emoji}
              </span>
            )}
            {label}
          </h3>
          {showLocked ? (
            <div
              className="mt-2 flex flex-col items-center justify-center rounded-lg"
              style={{ background: "rgb(0 0 0 / 0.07)", padding: "8px 6px", gap: 4, fontSize: 12.5 }}
            >
              <LockIcon size={15} />
              <span>Locked · enter PIN to open</span>
            </div>
          ) : (
            // The note's words fill the card's room (the mood
            // board): a resized card shows more, and what runs past its foot
            // fades. With pictures the words take at most 42 % of it.
            <div
              data-board-text
              className="flex min-h-0 w-full flex-col overflow-hidden"
              data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
              style={{
                color: preview,
                fontFamily: "var(--font-body)",
                fontSize: 13.5,
                lineHeight: "19px",
                marginTop: 3,
                paddingBottom: 12,
                flex: pictures.length > 0 ? "0 1 auto" : "1 1 0",
                maxHeight: pictures.length > 0 ? "42%" : undefined,
                maskImage: "linear-gradient(to bottom, #000 calc(100% - 14px), transparent)",
              }}
            >
              {note.kind === "complex" ? (
                // Rendered, never the raw Markdown (at 0.6 scale: 13.5 px).
                <MarkdownThumb note={note} fontSize="22.5px" fade={false} />
              ) : (
                <>
                  {note.body_md && (
                    <p className="whitespace-pre-wrap">
                      <Linkified text={note.body_md} />
                    </p>
                  )}
                  {note.checklist.length > 0 && (
                    <ul style={{ marginTop: note.body_md ? 4 : 0 }}>
                      {note.checklist.map((item) => (
                        <li key={item.id} className="flex items-baseline" style={{ gap: 6 }}>
                          <span aria-hidden="true">{item.done ? "\u2611" : "\u2610"}</span>
                          <span className={item.done ? "line-through" : ""}>
                            <ColorText text={item.text} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-col" style={{ padding: "4px 10px 9px", gap: 5, color: preview }}>
          <div
            ref={chipsRef}
            data-card-chips
            // Wraps only when the checklist and reminder chips leave no room
            // for "+N" on their line: it starts a second one (the words above
            // fade at their foot) rather than run past the card.
            className="flex flex-wrap items-center overflow-hidden whitespace-nowrap"
            style={{ gap: CHIP_GAP }}
          >
            {checklist && (
              <CardChip>
                <ChecklistIcon size={12} />
                {checklist}
              </CardChip>
            )}
            {due !== null && (
              <CardChip strong={due <= now}>
                <BellIcon size={12} />
                {reminderTime(due, now)}
              </CardChip>
            )}
            {tags.map((tag, index) => (
              <CardChip key={tag.id} tag hidden={index >= shownTags}>
                #{tag.name}
              </CardChip>
            ))}
            {shownTags < tags.length && (
              <CardChip more label={`${tags.length - shownTags} more ${tags.length - shownTags === 1 ? "tag" : "tags"}`}>
                +{tags.length - shownTags}
              </CardChip>
            )}
          </div>
          {reminder && hot && (
            <div role="group" aria-label={`Reminder actions for ${label}`} className="flex" style={{ gap: 5 }}>
              {QUICK_SNOOZES.map((option) => (
                <QuickAction
                  key={option.preset}
                  label={`Snooze ${label} ${option.label}`}
                  color={paperInk(note.color)}
                  onPointerDown={stop}
                  onClick={() => onSnooze(option.preset)}
                >
                  {option.label}
                </QuickAction>
              ))}
              <QuickAction
                label={`Complete reminder for ${label}`}
                color={paperInk(note.color)}
                onPointerDown={stop}
                onClick={onComplete}
              >
                Done
              </QuickAction>
            </div>
          )}
        </footer>
      </article>
      <button
        type="button"
        aria-label={`Resize ${label}`}
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        onKeyDown={onResizeKeyDown}
        className="absolute right-0 bottom-0 size-4 cursor-nwse-resize touch-none appearance-none border-0 bg-transparent p-0"
      />
    </div>
  );
}

/** A footer chip, as NotesGrid's: checklist progress, the reminder, a tag, "+N" more tags. */
function CardChip({
  strong,
  tag,
  more,
  hidden,
  label,
  children,
}: {
  strong?: boolean;
  tag?: boolean;
  more?: boolean;
  hidden?: boolean;
  label?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-tag-chip={tag || undefined}
      data-more-chip={more || undefined}
      hidden={hidden}
      aria-label={label}
      className={`flex shrink-0 items-center rounded-md ${strong ? "font-semibold" : ""}`}
      data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
      style={{ height: 19, padding: "0 7px", gap: 4, fontSize: 12, background: "rgb(0 0 0 / 0.07)" }}
    >
      {children}
    </span>
  );
}

/** One of 15m · 1h · Tomorrow · Done: outlined in the paper's ink, as drawn. */
function QuickAction({
  label,
  color,
  onPointerDown,
  onClick,
  children,
}: {
  label: string;
  color: string;
  onPointerDown: (event: ReactPointerEvent) => void;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onPointerDown={onPointerDown}
      onClick={onClick}
      className="shrink-0 rounded-md font-semibold transition hover:bg-black/10"
      style={{ height: 21, padding: "0 8px", fontSize: 12, color, border: "1px solid rgb(0 0 0 / 0.28)" }}
    >
      {children}
    </button>
  );
}
