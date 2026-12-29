import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { ImageStrip } from "./NoteImages";

import { paperInk, paperInkAt, paperStrip, paperVar } from "../lib/colors";
import { shownTitle } from "../lib/links";
import { cut } from "../lib/noteName";
import { textHead } from "../lib/textHead";
import { depthOf } from "../lib/checklist";
import { isTypingTarget } from "../lib/keyboard";
import { useOverlay } from "../store/overlay";
import type { Note } from "../types";
import MarkdownThumb from "./MarkdownThumb";
import { px } from "../lib/stage";
import HoverPeek, { PEEK_DELAY_MS, PEEK_GRACE_MS } from "./overlay/HoverPeek";
import NoteContextMenu from "./overlay/NoteContextMenu";
import ShortcutHint, { useFocusWithin } from "./ShortcutHint";

/** The row's keys are heard on a card's opener (`onRowKeyDown`). */
const onACard = (target: Element) => target.closest("[data-card-open]") !== null;

interface RecentSheetProps {
  notes: Note[] | null;
  onOpen: (note: Note) => void;
  onPin: (note: Note) => void;
  onArchive: (note: Note) => void;
  onTrash: (note: Note) => void;
  /** Shown in place of the row before the first note exists (U3's onboarding). */
  empty: ReactNode;
  /** The chevron: slide the sheet up into Expanded Home. */
  onExpand: () => void;
}

type CardActions = Pick<RecentSheetProps, "onOpen" | "onPin" | "onArchive" | "onTrash">;

/**
 * "Recent notes" — the sheet along the bottom of Home, drawn to the V2
 * Minimized mockup, which titles it "Recent Sticky
 * Notes" (renamed: Sticky Notes is the name of
 * Microsoft's app).
 *
 * Every measurement is the Affinity source's, in artboard pixels times `--k`
 * (lib/stage.ts), measured from the file rather than read off the PNG:
 *
 *   sheet        301 tall, 26 corners, a 1px clay-200 line round its top
 *   chevron      20x8, 7.5 below the sheet's top edge, centred
 *   heading      Comfortaa 29.2, 47 in; "Recent" underlined, 94.7 long
 *   cards        270 wide, 16 apart, starting 103.8 below the top edge and
 *                running off the bottom of the window; 12 corners; a 37 tall
 *                glue strip exactly 26 per channel darker than the paper
 *   card icons   archive 13.7 in from the left, trash and pin at the right
 *   card text    title Comfortaa 20.8, preview Karla 12.5 on 14.6 lines
 *   fades        the source's own two gradients, drawn over the cards: one
 *                up from the bottom edge (257 tall) and one into the right
 *                end of the row (109 wide) — which is why the cards dissolve
 *                into the sheet rather than being cut off by it
 *
 * The chevron opens Expanded Home: this sheet is what slides up to
 * fill the window. Until F1.3 it only grew in place (F1.1's provisional
 * stand-in).
 */
export default function RecentSheet({
  notes,
  onOpen,
  onPin,
  onArchive,
  onTrash,
  empty,
  onExpand,
}: RecentSheetProps) {
  const [cardFocused, cardFocusProps] = useFocusWithin(onACard);
  return (
    <section
      aria-label="Recent notes"
      // A click anywhere on the sheet's own paper opens Expanded, not only on
      // the chevron (a review). Cards, their icons and any control keep
      // their own click; the peek and the menu are portalled out of the sheet,
      // so their clicks are not its. The chevron stays the keyboard's way in.
      onClick={(event) => {
        const target = event.target as Element;
        if (!event.currentTarget.contains(target)) return;
        if (target.closest("article, button, a, input, textarea, [role=menu]")) return;
        onExpand();
      }}
      className="group/sheet relative shrink-0 cursor-pointer overflow-hidden bg-[var(--color-sheet)]"
      style={{ height: px(301), borderRadius: `${px(26)} ${px(26)} 0 0` }}
    >
      {/* The source's line round the top edge — top and the first 50px of each side. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 border border-b-0 border-[var(--color-sheet-line)]"
        style={{ height: px(50.5), borderRadius: `${px(26)} ${px(26)} 0 0` }}
      />

      <button
        type="button"
        onClick={onExpand}
        aria-expanded={false}
        aria-label="Expand Home"
        className="absolute left-1/2 z-10 flex -translate-x-1/2 items-start justify-center text-[var(--color-sheet-chevron)] opacity-90 transition-opacity group-hover/sheet:opacity-100 hover:opacity-100"
        style={{ top: 0, width: px(64), height: px(28), paddingTop: px(7.5) }}
      >
        <svg
          viewBox="0 0 20 8"
          fill="none"
          aria-hidden="true"
          style={{ width: px(20), height: px(8), overflow: "visible" }}
        >
          <path
            d="M0 7.5l10-7 10 7"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <h2
        className="absolute text-[var(--color-home-heading)]"
        style={{
          left: px(46.7),
          top: px(44.5),
          fontFamily: "var(--font-display)",
          fontWeight: 400,
          fontSize: `max(17px, ${px(29.2)})`,
          lineHeight: px(40),
          whiteSpace: "nowrap",
        }}
      >
        <span className="relative">
          Recent
          {/* The underline under the first word only, as the source draws it. */}
          <span
            aria-hidden="true"
            className="absolute left-0 bg-[var(--color-home-heading)]"
            style={{ top: px(38.1), width: px(94.7), height: `max(1px, ${px(1.5)})` }}
          />
        </span>{" "}
        notes
      </h2>

      {/*
       * The row's corner hint, at the right of the heading's
       * line: the sheet's foot is the cards' fade, with nothing to read on.
       * A card's peek names its own keys (E edit, P pin) in its footer.
       */}
      <ShortcutHint
        show={cardFocused}
        keys={["← → move", "A archive", "Del trash"]}
        className="absolute"
        style={{ right: px(48.3), top: px(44.5), lineHeight: px(40) }}
      />

      <div
        {...cardFocusProps}
        className="absolute inset-x-0 bottom-0"
        style={{ top: CARDS_TOP, paddingLeft: px(46.7), paddingRight: px(48.3) }}
      >
        {notes === null ? null : notes.length === 0 ? (
          <div className="text-[var(--color-home-subtitle)]" style={{ fontSize: `max(13px, ${px(16)})` }}>
            {empty}
          </div>
        ) : (
          <RecentCardRow
            notes={notes}
            onOpen={onOpen}
            onPin={onPin}
            onArchive={onArchive}
            onTrash={onTrash}
            className="flex h-full overflow-x-auto overflow-y-hidden"
            // No scrollbar across the peeking row: the cards dissolve into
            // the sheet by design, and a bar drawn over that fade reads as
            // a mistake. The row still scrolls by wheel, drag and Tab.
            style={{ gap: px(16), scrollbarWidth: "none" }}
          />
        )}
      </div>

      {/*
       * The fades dissolve cards into the sheet; with no cards they only
       * grey an empty sheet, so they come with the row.
       */}
      {notes !== null && notes.length > 0 && (
        <>
          {/* The source's right-end fade (_Linear7 / _Linear10), then the sheet's own margin. */}
          <div
            aria-hidden="true"
            data-sheet-edge="fade"
            className="pointer-events-none absolute bottom-0"
            style={{
              // From the cards' top (103.8), not above it (a review).
              top: CARDS_TOP,
              right: px(48.3),
              width: px(109),
              background:
                "linear-gradient(90deg, transparent 0%, var(--color-sheet-edge-mid) 49%, var(--color-sheet) 100%)",
            }}
          />
          <div
            aria-hidden="true"
            data-sheet-edge="margin"
            className="pointer-events-none absolute right-0 bottom-0 bg-[var(--color-sheet)]"
            style={{ top: CARDS_TOP, width: px(48.3) }}
          />
          {/*
           * The source's bottom fade (_Linear8 / _Linear11) — drawn LAST, over
           * the right-end fade, not under it. The bottom fade ends in a darker
           * colour than the sheet (clay-1000 on dark), so with the right fade on
           * top the bottom-right corner fell back to plain sheet colour and
           * the two fades met in a visible step. On top,
           * the bottom fade runs the full width and the corner reads as one
           * fade sweeping from the bottom edge round to the right.
           */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{
              height: px(257),
              background:
                "linear-gradient(0deg, var(--color-sheet-fade) 0%, var(--color-sheet-haze) 55%, transparent 100%)",
            }}
          />
        </>
      )}
    </section>
  );
}

/**
 * A row of Recent cards with their hover peek and right-click menu — the
 * Minimized sheet's row and Expanded Home's Recent row are this same row.
 */
export function RecentCardRow({
  notes,
  onOpen,
  onPin,
  onArchive,
  onTrash,
  className,
  style,
  rowRef,
  id,
  roomy = false,
}: CardActions & {
  notes: Note[];
  className: string;
  style: CSSProperties;
  rowRef?: Ref<HTMLDivElement>;
  id?: string;
  /** Expanded's row: larger preview text. The Minimized sheet keeps the mockup's. */
  roomy?: boolean;
}) {
  const peek = usePeek(notes, onPin);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuNote = menu ? (notes.find((candidate) => candidate.id === menu.id) ?? null) : null;
  // The row is one Tab stop, on the card last focused.
  const [active, setActive] = useState(0);
  const current = Math.min(active, notes.length - 1);

  /** ← → Home End move along the row; A archives and Del trashes the focused card (2026-10-08 keys). */
  function onRowKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const openers = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-card-open]")];
    const at = openers.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = Math.min(at + 1, openers.length - 1);
        break;
      case "ArrowLeft":
        next = Math.max(at - 1, 0);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = openers.length - 1;
        break;
      case "a":
      case "A":
        event.preventDefault();
        onArchive(notes[at]!);
        return;
      case "Delete":
        event.preventDefault();
        onTrash(notes[at]!);
        return;
      default:
        return;
    }
    event.preventDefault();
    setActive(next);
    openers[next]!.focus();
  }

  return (
    <>
      <div ref={rowRef} id={id} className={className} style={style} onKeyDown={onRowKeyDown}>
        {notes.map((note, index) => (
          <SheetCard
            key={note.id}
            note={note}
            roomy={roomy}
            tabbable={index === current}
            onFocused={() => setActive(index)}
            onOpen={() => onOpen(note)}
            onPin={() => onPin(note)}
            onArchive={() => onArchive(note)}
            onTrash={() => onTrash(note)}
            onPeek={(element) => peek.start(note.id, element)}
            onUnpeek={peek.stop}
            onMenu={(x, y) => {
              peek.stop();
              setMenu({ id: note.id, x, y });
            }}
          />
        ))}
      </div>

      {peek.note && peek.anchor && !menu && <HoverPeek
          note={peek.note}
          anchor={peek.anchor}
          onHold={peek.hold}
          onLeave={peek.stop}
          onEdit={peek.edit}
        />}
      {menu && menuNote && (
        <NoteContextMenu
          note={menuNote}
          x={menu.x}
          y={menu.y}
          siblings={notes}
          onPin={onPin}
          onArchive={onArchive}
          onTrash={onTrash}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/** One paper card on the sheet. */
function SheetCard({
  note,
  roomy,
  tabbable,
  onFocused,
  onOpen,
  onPin,
  onArchive,
  onTrash,
  onPeek,
  onUnpeek,
  onMenu,
}: {
  note: Note;
  roomy: boolean;
  /** The row's one Tab stop. */
  tabbable: boolean;
  onFocused: () => void;
  onOpen: () => void;
  onPin: () => void;
  onArchive: () => void;
  onTrash: () => void;
  onPeek: (card: HTMLElement) => void;
  onUnpeek: () => void;
  /** Right-click (or the context-menu key): the card's action menu, at the pointer. */
  onMenu: (x: number, y: number) => void;
}) {
  // A title that is only a web address reads shorter; none, the
  // first line or the pictures stand in.
  const { title: label, body } = cardText(note);
  // What a screen reader calls it: a given title whole, a made-up one cut as
  // Your Notes cuts it, not a whole first line.
  const name = note.title.trim() ? label : cut(label);
  const showLocked = note.locked;
  const line = roomy ? ROOMY_LINE : PREVIEW_LINE;
  const preview = paperInkAt(note.color, "preview");
  // With the pictures' strip along the bottom, the text keeps to two
  // whole lines so the strip never cuts one through.
  const hasStrip = !note.locked && (note.images?.length ?? 0) > 0;
  return (
    <article
      aria-label={name}
      onPointerEnter={(event) => onPeek(event.currentTarget)}
      onPointerLeave={onUnpeek}
      onPointerDown={onUnpeek}
      onFocus={(event) => onPeek(event.currentTarget)}
      onBlur={onUnpeek}
      onContextMenu={(event) => {
        event.preventDefault();
        // The context-menu key fires this at 0,0: open by the card instead.
        const box = event.currentTarget.getBoundingClientRect();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        onMenu(keyboard ? box.left + box.width / 2 : event.clientX, keyboard ? box.top : event.clientY);
      }}
      className="relative flex shrink-0 flex-col overflow-hidden transition-transform duration-[var(--duration-base)] ease-[var(--ease-out)] hover:-translate-y-[3px] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      style={{
        width: px(270),
        height: px(197.2),
        background: paperVar(note.color),
        color: paperInk(note.color),
        opacity: note.opacity,
        borderRadius: px(12),
      }}
    >
      <div
        className="relative shrink-0"
        style={{ height: px(37), background: paperStrip(note.color), color: preview }}
      >
        <StripIcon label={`Archive ${name}`} onClick={onArchive} left={px(13.7)} top={px(11.1)} size={14}>
          <path d="M1.5 3.5h11v8.8a.7.7 0 0 1-.7.7H2.2a.7.7 0 0 1-.7-.7V3.5zM1 1h12v2.5H1zM5.3 6.4L7 8.6l1.7-2.2" />
        </StripIcon>
        <StripIcon label={`Move ${name} to trash`} onClick={onTrash} right={px(40.4)} top={px(11.1)} size={14}>
          <path d="M1.5 3h11M5 3V1.5h4V3M2.8 3l.6 9.5h7.2l.6-9.5" />
        </StripIcon>
        <StripIcon
          label={note.pinned ? `Unpin ${name}` : `Pin ${name}`}
          pressed={note.pinned}
          onClick={onPin}
          right={px(13.7)}
          top={px(10.7)}
          size={15}
        >
          <path d="M7.5 9.5v5M5 1h5l-.5 4.2 2 2v1.3H3.5V7.2l2-2L5 1z" />
        </StripIcon>
      </div>

      <button
        type="button"
        data-card-open=""
        tabIndex={tabbable ? 0 : -1}
        onFocus={onFocused}
        onClick={onOpen}
        className="flex min-h-0 flex-1 flex-col text-left"
        style={{ paddingLeft: px(13.7), paddingRight: px(13.7), paddingTop: px(12.5) }}
      >
        <h3
          className="shrink-0 truncate"
          style={{
            fontFamily: "var(--font-display)",
            fontWeight: 400,
            fontSize: `max(14px, ${px(20.8)})`,
            lineHeight: px(26),
          }}
        >
          {note.locked && <span aria-hidden="true">🔒 </span>}
          {/* The note's emoji, before its title. */}
          {note.emoji && (
            <span aria-hidden="true" style={{ marginRight: "0.35em" }}>
              {note.emoji}
            </span>
          )}
          {label}
        </h3>
        {note.kind === "complex" && !showLocked ? (
          // A Complex note: the note itself, zoomed out, fading into the paper.
          <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: px(4) }}>
            <MarkdownThumb note={note} fontSize={`max(14px, ${px(17.6)})`} />
          </div>
        ) : (
        <div
          className="min-h-0 flex-1 overflow-hidden"
          data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
          style={{
            color: preview,
            fontFamily: "var(--font-body)",
            fontSize: roomy ? `max(13px, ${px(15.5)})` : `max(11px, ${px(12.5)})`,
            lineHeight: line,
            marginTop: px(-3.2),
          }}
        >
          {/*
           * Whole lines only: the box's height rounded down to a
           * line, so the last line shown is never cut through its middle.
           */}
          <div data-whole-lines="" style={{ maxHeight: `round(down, 100%, ${line})`, overflow: "hidden" }}>
            {showLocked ? (
              <p>Locked</p>
            ) : (
              <>
                {body && <p className={`${hasStrip ? "line-clamp-2" : "line-clamp-4"} whitespace-pre-wrap`}>{body}</p>}
                {note.checklist.length > 0 && (
                  <ul>
                    {note.checklist.slice(0, hasStrip ? 2 : 6).map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center"
                        style={{ gap: px(4), paddingLeft: px(10 * depthOf(item)) }}
                      >
                        <span
                          aria-hidden="true"
                          className="inline-block shrink-0 rounded-full border-current"
                          style={{
                            width: px(roomy ? 8 : 7),
                            height: px(roomy ? 8 : 7),
                            borderWidth: `max(1px, ${px(1.4)})`,
                            background: item.done ? "currentColor" : "transparent",
                          }}
                        />
                        <span className={`truncate ${item.done ? "line-through" : ""}`}>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
        )}
        {/* The pictures, in a strip along the bottom; a locked note shows none. */}
        {hasStrip && (
          <div className="shrink-0" style={{ paddingTop: px(8), paddingBottom: px(12) }}>
            <ImageStrip images={note.images ?? []} height={`max(32px, ${px(44)})`} />
          </div>
        )}
      </button>
    </article>
  );
}

/** Where the row of cards starts, under the sheet's top edge; the right-end fade starts there too. */
const CARDS_TOP = px(103.8);

/** A card's preview line: Karla 12.5 on 14.6 at the artboard's scale, never under 13 px. */
const PREVIEW_LINE = `max(13px, ${px(14.6)})`;
/** Expanded's: 15.5 on 19.5, never under 16 px. */
const ROOMY_LINE = `max(16px, ${px(19.5)})`;

/**
 * What a card is called, and the text under that.
 *  A note with no title takes its first line as the title (a
 * Simple note's; the rest stays as its text), or else names its pictures;
 * "Untitled" only when there is nothing else to say. A locked note gives
 * nothing away.
 */
export function cardText(note: Note): { title: string; body: string } {
  // Only the start a card can show.
  const body = textHead(note.body_md);
  if (note.title.trim()) return { title: shownTitle(note.title), body };
  if (note.locked) return { title: "Untitled", body };
  const written = body.trim();
  if (note.kind === "simple" && written) {
    const end = written.indexOf("\n");
    return end < 0
      ? { title: written, body: "" }
      : { title: written.slice(0, end).trim(), body: written.slice(end + 1).trim() };
  }
  const pictures = note.images?.length ?? 0;
  if (pictures > 0) return { title: pictures === 1 ? "1 picture" : `${pictures} pictures`, body };
  return { title: "Untitled", body };
}

/** One of the three icon buttons drawn into a card's glue strip. */
function StripIcon({
  label,
  onClick,
  pressed,
  left,
  right,
  top,
  size,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  left?: string;
  right?: string;
  top: string;
  size: number;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      // Out of the Tab order: the row is one stop, and a focused
      // card's A, Del and P do what these do.
      tabIndex={-1}
      onClick={onClick}
      className="absolute flex items-center justify-center rounded-sm transition hover:bg-black/15"
      style={{ left, right, top, width: px(size), height: px(size) }}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        fill={pressed ? "currentColor" : "none"}
        fillOpacity={pressed ? 0.35 : undefined}
        stroke="currentColor"
        strokeWidth={1.1}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{ width: "100%", height: "100%" }}
      >
        {children}
      </svg>
    </button>
  );
}

/**
 * The hover peek's timing and keys. A card shows its peek after the
 * pointer (or keyboard focus) rests on it for PEEK_DELAY_MS; leaving, pressing
 * or scrolling the page drops it. While a peek is up, E opens that note in the
 * Edit form and P pins or unpins it — the keys its footer names. The wheel
 * over the card scrolls the page and drops the peek; over the
 * peek it reads the note (HoverPeek).
 */
export function usePeek(notes: Note[] | null, onPin: (note: Note) => void) {
  const [state, setState] = useState<{ id: string; anchor: DOMRect; card: HTMLElement } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overlayOpen = useOverlay((overlay) => overlay.mode !== "none");

  const hold = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
  };

  const close = () => {
    hold();
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setState(null);
  };

  // Leaving the card (or the peek): a peek not up yet never comes; one that
  // is up goes after a moment's grace, so the pointer can reach it.
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (closing.current) clearTimeout(closing.current);
    closing.current = setTimeout(() => {
      closing.current = null;
      setState(null);
    }, PEEK_GRACE_MS);
  };

  const start = (id: string, card: HTMLElement) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      hold();
      setState({ id, anchor: card.getBoundingClientRect(), card });
    }, PEEK_DELAY_MS);
  };

  // Always the current note, so a pin made from the peek shows in it.
  const note = state ? (notes?.find((candidate) => candidate.id === state.id) ?? null) : null;

  useEffect(() => {
    if (!note) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey || isTypingTarget(event.target)) return;
      // A key a list already acted on (Your Notes) is not the peek’s too: P would pin twice.
      if (event.defaultPrevented) return;
      if (useOverlay.getState().mode !== "none") return;
      const key = event.key.toLowerCase();
      if (key === "e") {
        event.preventDefault();
        setState(null);
        useOverlay.getState().edit(note!);
      } else if (key === "p") {
        event.preventDefault();
        onPin(note!);
      }
    }
    // A page scroll moves the card out from under its peek; the peek's own
    // scrolling (below) is not that.
    const drop = (event: Event) => {
      if ((event.target as Element | null)?.closest?.("[role=tooltip]")) return;
      setState(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", drop, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", drop, true);
    };
  }, [note, onPin]);

  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (closing.current) clearTimeout(closing.current);
  }, []);

  // A click on the peek: the note's Edit.
  const editPeeked = () => {
    if (!note) return;
    close();
    useOverlay.getState().edit(note);
  };

  return { note: overlayOpen ? null : note, anchor: state?.anchor ?? null, start, stop, hold, edit: editPeeked };
}
