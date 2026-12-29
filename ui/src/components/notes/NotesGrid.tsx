import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { chipsThatFit } from "../../lib/chipFold";
import { depthOf } from "../../lib/checklist";
import { noteName, textAfterName } from "../../lib/noteName";
import { textHead } from "../../lib/textHead";
import { paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { nextInDirection, type Direction } from "../../lib/gridNav";
import { noteKeyAction } from "../../lib/noteKeys";
import type { Section } from "../../lib/notesView";
import { appLabel, checklistProgress, purgeLabel } from "../../lib/notesView";
import { plainSnippet } from "../../lib/plainText";
import { sortIndexForDrop } from "../../lib/reorder";
import { isAttachmentTag } from "../../lib/tags";
import { now } from "../../lib/time";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import type { Note, NoteId, Tag } from "../../types";
import MarkdownThumb from "../MarkdownThumb";
import { usePeek } from "../RecentSheet";
import HoverPeek from "../overlay/HoverPeek";
import NoteContextMenu from "../overlay/NoteContextMenu";
import { ImageStrip } from "../NoteImages";
import { AppIcon, BellIcon, ChecklistIcon, DotsIcon, MarkdownIcon, MonitorIcon, PinFilledIcon, PinIcon, RestoreIcon } from "../overlay/icons";
import { sectionCount } from "./useChunkedSections";
import { SectionHeading, TickBox, dragIds, focusNoteSoon, startNotesDrag } from "./parts";

/**
 * Your Notes' grid: each section under its "PINNED · 3" heading, a
 * grid of Home-family cards in each. Measured off
 * `References/YourNotes/wide-all-notes-*.webp` (a 1440-wide window at
 * 1.389×; CSS px below): cards 259 wide at that width (columns of at least
 * 230, so 4 fit), 193 tall, 16 apart both ways, a 34px band in the paper's
 * strip colour, 10px corners.
 */
export const CARD_MIN_WIDTH = 230;
export const CARD_HEIGHT = 193;
export const CARD_GAP = 16;
export const BAND_HEIGHT = 34;

const ARROW_DIRECTION: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

export interface NotesGridProps {
  sections: Section[];
  /** Section keys folded shut. */
  folded: readonly string[];
  onToggleFold: (key: string) => void;
  /** False on the web build: no "Kept on the desktop" icon. */
  desktop?: boolean;
  /** Each note's tags, for the footer chips. */
  tagsOf: (id: NoteId) => Tag[];
  /** While searching: each hit's excerpt, `<mark>`ed and HTML-safe (the store escapes it). */
  snippets: ReadonlyMap<NoteId, string> | null;
  /** Drag to reorder: only under My order with Group: None. Any card still drags to the sidebar. */
  reorderable: boolean;
  selected: NoteId[];
  /** The note the inspector shows. */
  current?: NoteId | null;
  /** A click on a card: the page decides (select it for the inspector, or open View). */
  onActivate: (note: Note, siblings: Note[]) => void;
  onEdit: (note: Note) => void;
  onView: (note: Note, siblings: Note[]) => void;
  onPin: (note: Note) => void;
  onArchive: (note: Note) => void;
  onTrash: (note: Note) => void;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
  onTick: (id: NoteId, range: boolean, shownIds: NoteId[]) => void;
  onReorder: (note: Note, sortIndex: number) => void;
  /** Narrow: the menu's Details opens the note's details sheet. */
  onDetails?: ((note: Note) => void) | undefined;
  /** A note took the keys (the details panel follows them). */
  onFocusNote?: ((id: NoteId) => void) | undefined;
}

export default function NotesGrid({
  sections,
  folded,
  onToggleFold,
  desktop = true,
  tagsOf,
  snippets,
  reorderable,
  selected,
  current = null,
  onActivate,
  onEdit,
  onView,
  onPin,
  onArchive,
  onTrash,
  onRestore,
  onDelete,
  onTick,
  onReorder,
  onDetails,
  onFocusNote,
}: NotesGridProps) {
  const all = sections.flatMap((section) => section.notes);
  const shown = sections.filter((section) => !folded.includes(section.key)).flatMap((section) => section.notes);
  const shownIds = shown.map((note) => note.id);
  const peek = usePeek(all, onPin);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; siblings: Note[] } | null>(null);
  const menuNote = menu ? (all.find((note) => note.id === menu.id) ?? null) : null;
  const [dragging, setDragging] = useState<{ id: NoteId; section: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ section: string; index: number } | null>(null);
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  // The one card in the Tab order; the first shown until moved.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const keyOf = (section: Section, note: Note) => `${section.key}:${note.id}`;
  const shownKeys = sections.filter((section) => !folded.includes(section.key)).flatMap((section) => section.notes.map((note) => keyOf(section, note)));
  const tabKey = focusKey !== null && shownKeys.includes(focusKey) ? focusKey : (shownKeys[0] ?? null);
  const anyTicked = selected.length > 0;

  /** A note to follow to its new place after P. */
  const follow = useRef<{ id: NoteId } | null>(null);

  function focusCard(key: string | undefined) {
    if (!key) return;
    // The keys moved on: a note waiting to be followed to Pinned is not any more.
    follow.current = null;
    setFocusKey(key);
    cardRefs.current.get(key)?.focus();
  }

  /**
   * Keeps the keyboard's place (found live): P moves a note to
   * Pinned, where it is drawn anew and the focus was lost; the focus follows
   * it there once it is drawn, unless the keys have moved on meanwhile.
   */
  useEffect(() => {
    const pending = follow.current;
    if (!pending) return;
    const entry = [...cardRefs.current].find(([key]) => key.endsWith(`:${pending.id}`));
    if (entry && entry[1] !== document.activeElement) {
      follow.current = null;
      setFocusKey(entry[0]);
      entry[1].focus();
    }
  }, [sections]);

  // Arrow keys move between cards across every section,
  //  by where each card actually is (`lib/gridNav.ts`); J / K
  // in reading order, and the rest of the keys act on the card.
  function onCardKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, key: string, note: Note) {
    const direction = ARROW_DIRECTION[event.key];
    if (direction === "left" || direction === "right") {
      // In reading order, so the end of a row goes on to the next note,
      // across sections too (Cards stopped, Compact jumped).
      event.preventDefault();
      const at = shownKeys.indexOf(key);
      focusCard(shownKeys[direction === "right" ? Math.min(shownKeys.length - 1, at + 1) : Math.max(0, at - 1)]);
      return;
    }
    if (direction) {
      event.preventDefault();
      const items = [...cardRefs.current].map(([id, el]) => ({ id, rect: el.getBoundingClientRect() }));
      const next = nextInDirection(items, key, direction);
      if (next) focusCard(next);
      return;
    }
    const action = noteKeyAction(event);
    if (!action) return;
    event.preventDefault();
    const index = shownKeys.indexOf(key);
    const trashed = note.trashed_at !== null;
    switch (action) {
      case "next":
        return focusCard(shownKeys[Math.min(shownKeys.length - 1, index + 1)]);
      case "prev":
        return focusCard(shownKeys[Math.max(0, index - 1)]);
      case "first":
        return focusCard(shownKeys[0]);
      case "last":
        return focusCard(shownKeys[shownKeys.length - 1]);
      case "tick":
        return onTick(note.id, false, shownIds);
      case "range":
        return onTick(note.id, true, shownIds);
      case "edit":
        return trashed ? undefined : onEdit(note);
      case "view":
        return onView(note, all);
      case "pin":
        if (trashed) return;
        follow.current = { id: note.id };
        return onPin(note);
      case "archive":
        if (trashed) return;
        focusCard(shownKeys[index + 1] ?? shownKeys[index - 1]);
        return onArchive(note);
      case "trash":
        if (trashed) return;
        focusCard(shownKeys[index + 1] ?? shownKeys[index - 1]);
        return onTrash(note);
    }
  }

  function drop(section: Section, targetIndex: number) {
    const dragged = section.notes.find((note) => note.id === dragging?.id);
    setDragging(null);
    setDropAt(null);
    if (!dragged) return;
    const siblings = section.notes.filter((note) => note.id !== dragged.id);
    const adjusted =
      section.notes.findIndex((note) => note.id === dragged.id) < targetIndex ? targetIndex - 1 : targetIndex;
    onReorder(dragged, sortIndexForDrop(siblings, adjusted));
  }

  if (all.length === 0) {
    return <p className="text-sm text-[var(--color-ink-muted)]">Nothing here.</p>;
  }

  return (
    <>
      <div className="flex flex-col" style={{ gap: 24 }}>
        {sections.map((section) => {
          const isFolded = folded.includes(section.key);
          return (
          <section key={section.key} aria-label={`${section.label}, ${sectionCount(section)}`}>
            <SectionHeading label={section.label} count={sectionCount(section)} folded={isFolded} onToggle={() => onToggleFold(section.key)} />
            {!isFolded && (
            <div
              className="grid"
              style={{
                gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_WIDTH}px, 1fr))`,
                gap: CARD_GAP,
              }}
            >
              {section.notes.map((note, index) => {
                const key = keyOf(section, note);
                return (
                  <NoteCard
                    key={key}
                    note={note}
                    desktop={desktop}
                    tags={tagsOf(note.id)}
                    snippet={snippets?.get(note.id) ?? null}
                    checked={selected.includes(note.id)}
                    anyTicked={anyTicked}
                    current={current === note.id}
                    tabbable={tabKey === key}
                    dropTarget={dropAt?.section === section.key && dropAt.index === index}
                    buttonRef={(el) => {
                      if (el) cardRefs.current.set(key, el);
                      else cardRefs.current.delete(key);
                    }}
                    onFocusCard={() => {
                      setFocusKey(key);
                      onFocusNote?.(note.id);
                    }}
                    onKeyDown={(event) => onCardKeyDown(event, key, note)}
                    onActivate={() => onActivate(note, all)}
                    onEdit={() => onEdit(note)}
                    onTick={(range) => onTick(note.id, range, shownIds)}
                    onPin={() => onPin(note)}
                    onUnarchive={() => onArchive(note)}
                    onRestore={() => onRestore(note)}
                    onDelete={() => onDelete(note)}
                    onPeek={(element) => peek.start(note.id, element)}
                    onUnpeek={peek.stop}
                    onMenu={(x, y) => {
                      peek.stop();
                      setMenu({ id: note.id, x, y, siblings: all });
                    }}
                    onDragStart={(event) => {
                      // Within the grid only under My order; to the sidebar always.
                      if (reorderable) setDragging({ id: note.id, section: section.key });
                      startNotesDrag(event, dragIds(note.id, selected), noteName(note).text);
                    }}
                    onDragOver={(event) => {
                      if (!reorderable || dragging?.section !== section.key) return;
                      event.preventDefault();
                      setDropAt({ section: section.key, index });
                    }}
                    onDrop={(event) => {
                      if (!reorderable || !dragging) return;
                      event.preventDefault();
                      drop(section, index);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setDropAt(null);
                    }}
                  />
                );
              })}
            </div>
            )}
          </section>
          );
        })}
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
          siblings={menu.siblings}
          onPin={onPin}
          onArchive={onArchive}
          onTrash={onTrash}
          onDetails={onDetails}
          onClose={() => {
            setMenu(null);
            focusNoteSoon(menu.id);
          }}
        />
      )}
    </>
  );
}

/** The reminder chip's wording, as the reference draws it: "Oct 3, 6:51 PM". */
function reminderLabel(at: number): string {
  return new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "3 of 3 left" — the checklist chip; a Complex note's task lines count. */
export function checklistLabel(note: Note): string | null {
  const progress = checklistProgress(note);
  if (!progress) return null;
  return progress.left === 0 ? "All done" : `${progress.left} of ${progress.total} left`;
}

export function NoteCard({
  height = CARD_HEIGHT,
  bandHeight = BAND_HEIGHT,
  note,
  desktop = true,
  tags,
  snippet,
  checked,
  anyTicked,
  current = false,
  tabbable,
  dropTarget,
  buttonRef,
  onFocusCard,
  onKeyDown,
  onActivate,
  onEdit,
  onTick,
  onPin,
  onUnarchive,
  onRestore,
  onDelete,
  onPeek,
  onUnpeek,
  onMenu,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  /** The narrow window's wheel draws its cards 200 tall, with a 30px band. */
  height?: number;
  bandHeight?: number;
  note: Note;
  desktop?: boolean;
  tags: Tag[];
  snippet: string | null;
  /** Ticked. */
  checked: boolean;
  /** Something is ticked: every card shows its tick box. */
  anyTicked: boolean;
  /** The note the inspector shows. */
  current?: boolean;
  /** The one card in the Tab order. */
  tabbable: boolean;
  dropTarget: boolean;
  buttonRef: (el: HTMLButtonElement | null) => void;
  onFocusCard?: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  /** A click on the card (Shift-click ticks a range instead). */
  onActivate: () => void;
  /** A double-click. */
  onEdit?: () => void;
  onTick: (range: boolean) => void;
  onPin: () => void;
  /** An archived card's band offers this in place of the pin. */
  onUnarchive?: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onPeek: (card: HTMLElement) => void;
  onUnpeek: () => void;
  onMenu: (x: number, y: number) => void;
  onDragStart: (event: React.DragEvent) => void;
  onDragOver: (event: React.DragEvent) => void;
  onDrop: (event: React.DragEvent) => void;
  onDragEnd: () => void;
}) {
  const upcoming = useReminders((state) => state.upcoming);
  // A title that is only a web address reads shorter; no title, a
  // name made from what the note holds, drawn lighter.
  const name = noteName(note);
  const label = name.text;
  // Only the start a card can show.
  const head = textHead(note.body_md);
  const shownText = name.derived ? textAfterName(head) : head;
  const showLocked = note.locked;
  const preview = paperInkAt(note.color, "preview");
  // With the pictures' strip along the bottom, the text keeps to two
  // whole lines so the strip never cuts one through.
  const hasStrip = !showLocked && (note.images?.length ?? 0) > 0;
  const clamp = hasStrip ? "line-clamp-2" : "line-clamp-3";
  const due = remindersForNote(upcoming, note.id)
    .map(effectiveDueAt)
    .sort((a, b) => a - b)[0];
  const checklist = checklistLabel(note);
  const trashed = note.trashed_at !== null;
  const app = note.attached_target ? note.attached_label || appLabel(note.attached_target) : null;

  const openMenuAt = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    onMenu(box.left, box.bottom + 4);
  };

  return (
    <article
      aria-label={label}
      data-note-id={note.id}
      draggable={note.trashed_at === null}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onPointerEnter={(event) => onPeek(event.currentTarget)}
      onPointerLeave={onUnpeek}
      onPointerDown={onUnpeek}
      onFocus={(event) => onPeek(event.currentTarget)}
      onBlur={onUnpeek}
      onContextMenu={(event) => {
        event.preventDefault();
        // A trashed card has no menu: it carries Restore and Delete forever.
        if (trashed) return;
        // The context-menu key fires this at 0,0: open by the card instead.
        const box = event.currentTarget.getBoundingClientRect();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        onMenu(keyboard ? box.left + box.width / 2 : event.clientX, keyboard ? box.top : event.clientY);
      }}
      className={`group relative flex flex-col overflow-hidden transition-transform duration-[var(--duration-base)] ease-[var(--ease-out)] hover:-translate-y-[2px] motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${
        checked || current ? "ring-2 ring-[var(--color-ink)] ring-offset-2 ring-offset-[var(--color-surface-raised)]" : ""
      } ${dropTarget ? "outline-2 outline-dashed outline-[var(--color-accent)]" : ""}`}
      style={{
        height,
        background: paperVar(note.color),
        color: paperInk(note.color),
        // No `note.opacity`: that is the desktop square's
        // strength, and here it faded a card's words to 2.1:1.
        borderRadius: 10,
      }}
    >
      <div
        className="flex shrink-0 items-center"
        style={{
          height: bandHeight,
          background: paperStrip(note.color),
          color: preview,
          paddingLeft: 10,
          paddingRight: 9,
          gap: 5,
        }}
      >
        <TickBox label={label} checked={checked} shown={anyTicked} onTick={onTick} onInk={paperInk(note.color)} />
        {trashed ? (
          // Trash: the band says when the note goes for good, in the paper's full ink.
          <span data-purge className="truncate" style={{ color: paperInk(note.color), fontSize: 14, fontWeight: 600, paddingLeft: 2 }}>
            {purgeLabel(note.trashed_at ?? 0, now())}
          </span>
        ) : (
          <>
        {app && (
          <span
            className="flex min-w-0 items-center rounded-md"
            title={note.attached_target ?? undefined}
            data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
            style={{ height: 22, padding: "0 8px", gap: 6, background: "rgb(0 0 0 / 0.085)", fontSize: 13 }}
          >
            <AppIcon size={14} className="shrink-0" />
            <span className="truncate">{app}</span>
          </span>
        )}
        <span className="flex-1" />
        {desktop && note.on_desktop && (
          <span role="img" aria-label="Kept on the desktop" title="Kept on the desktop" className="flex size-6 items-center justify-center">
            <MonitorIcon size={16} />
          </span>
        )}
        {note.archived_at !== null && onUnarchive ? (
          <BandButton label={`Unarchive ${label}`} onClick={onUnarchive}>
            <RestoreIcon size={16} />
          </BandButton>
        ) : (
          <BandButton label={note.pinned ? `Unpin ${label}` : `Pin ${label}`} pressed={note.pinned} onClick={onPin}>
            {note.pinned ? <PinFilledIcon size={16} /> : <PinIcon size={16} />}
          </BandButton>
        )}
        <BandButton
          label={`More actions for ${label}`}
          onClick={(event) => {
            onUnpeek();
            openMenuAt(event.currentTarget);
          }}
          haspopup
        >
          <DotsIcon size={18} />
        </BandButton>
          </>
        )}
      </div>

      <button
        ref={buttonRef}
        type="button"
        // A click opens the note, or selects it for the inspector (the page
        // decides); Shift-click ticks a range. One card
        // is in the Tab order; the keys move between them.
        data-note-focus={note.id}
        aria-label={label}
        tabIndex={tabbable ? 0 : -1}
        onFocus={onFocusCard}
        onClick={(event) => {
          if (event.shiftKey) {
            onTick(true);
            return;
          }
          // Ctrl-click ticks, as in Explorer.
          if (event.ctrlKey || event.metaKey) {
            onTick(false);
            return;
          }
          onActivate();
        }}
        onDoubleClick={() => {
          if (note.trashed_at === null) onEdit?.();
        }}
        onKeyDown={onKeyDown}
        className="flex min-h-0 flex-1 flex-col text-left"
        style={{ padding: "8px 14px 0" }}
      >
        <h3
          className="w-full shrink-0 truncate"
          data-derived-name={name.derived || undefined}
          data-contrast-accepted={name.derived ? "preview step 71% by design (lib/colors.ts INK_STEPS)" : undefined}
          style={{ fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 19, lineHeight: "24px", ...(name.derived ? { color: preview } : {}) }}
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
        {showLocked ? (
          <p style={{ color: preview, fontSize: 14, marginTop: 2 }} data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)">
            Locked
          </p>
        ) : snippet ? (
          <p
            className={`pinlo-snippet ${clamp} w-full`}
            data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
            style={{ color: preview, fontSize: 14, lineHeight: "20px", marginTop: 2 }}
            // HTML-safe: the store escapes the excerpt; <mark> is its only markup.
            dangerouslySetInnerHTML={{ __html: plainSnippet(snippet) }}
          />
        ) : note.kind === "complex" ? (
          <div className="flex min-h-0 w-full flex-1 flex-col" style={{ marginTop: 4 }}>
            <MarkdownThumb note={note} fontSize="19px" edgeFade />
          </div>
        ) : (
          <div
            className="w-full min-h-0 overflow-hidden"
            data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
            style={{ color: preview, fontFamily: "var(--font-body)", fontSize: 14, lineHeight: "20px", marginTop: 2 }}
          >
            {/* The line that names an untitled note is not shown twice. */}
            {shownText ? (
              <p className={`${clamp} whitespace-pre-wrap`}>{shownText}</p>
            ) : trashed && note.checklist.length === 0 ? (
              <p>Empty note</p>
            ) : (
              note.checklist.length > 0 && (
                <ul>
                  {note.checklist.slice(0, hasStrip ? 2 : 3).map((item) => (
                    <li key={item.id} className="flex items-center" style={{ gap: 6, paddingLeft: 10 * depthOf(item) }}>
                      <span
                        aria-hidden="true"
                        className="inline-block shrink-0 rounded-full border border-current"
                        style={{ width: 7, height: 7, background: item.done ? "currentColor" : "transparent" }}
                      />
                      <span className={`truncate ${item.done ? "line-through" : ""}`}>{item.text}</span>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        )}
        {/* The pictures, in a strip along the bottom; a locked note shows none. */}
        {hasStrip && (
          <div className="mt-auto w-full shrink-0" style={{ paddingTop: 6 }}>
            <ImageStrip images={note.images ?? []} height={40} />
          </div>
        )}
      </button>

      <footer
        className="flex shrink-0 items-center overflow-hidden whitespace-nowrap"
        style={
          trashed
            ? { gap: 32, padding: "6px 9px 9px", minHeight: 47, color: paperInk(note.color) }
            : { gap: 6, padding: "6px 11px 10px", minHeight: 35, color: preview }
        }
      >
        {trashed ? (
          // Trash, as drawn: a Restore button (98 × 32) and an underlined Delete forever.
          <>
            <button
              type="button"
              aria-label={`Restore ${label}`}
              onClick={onRestore}
              className="shrink-0 rounded-lg font-semibold transition hover:bg-black/15"
              style={{ height: 32, padding: "0 23px", fontSize: 15, background: "rgb(0 0 0 / 0.08)" }}
            >
              Restore
            </button>
            <button
              type="button"
              aria-label={`Delete ${label} forever`}
              onClick={onDelete}
              className="shrink-0 underline underline-offset-4 hover:decoration-2"
              style={{ fontSize: 15 }}
            >
              Delete forever
            </button>
          </>
        ) : (
          <FoldingChips
            key={[note.kind, checklist, due, ...tags.map((tag) => tag.id + tag.name)].join("|")}
            chips={[
              ...(note.kind === "complex"
                ? [
                    <Chip key="kind">
                      <MarkdownIcon size={13} />
                      Complex
                    </Chip>,
                  ]
                : []),
              ...(checklist
                ? [
                    <Chip key="checklist">
                      <ChecklistIcon size={13} />
                      {checklist}
                    </Chip>,
                  ]
                : []),
              ...(due !== undefined
                ? [
                    <Chip key="due" label={due <= now() ? "Reminder overdue" : "Reminder upcoming"} strong={due <= now()}>
                      <BellIcon size={13} />
                      {reminderLabel(due)}
                    </Chip>,
                  ]
                : []),
              ...tags.map((tag) => (
                <Chip key={tag.id} title={`#${tag.name}`}>
                  {/* An attachment tag carries its app's icon. */}
                  {isAttachmentTag(tag) && <AppIcon size={13} />}
                  <span className="truncate" style={{ maxWidth: 150 }}>#{tag.name}</span>
                </Chip>
              )),
            ]}
          />
        )}
      </footer>
    </article>
  );
}

/**
 * The footer's chips, as many as fit whole, then "+N": they were
 * cut through at the card's edge ("#travel-plans-for-next-s"). Widths are
 * measured once with every chip drawn, then kept for later resizes.
 */
function FoldingChips({ chips }: { chips: React.ReactElement[] }) {
  const row = useRef<HTMLDivElement>(null);
  const widths = useRef<number[]>([]);
  // Every chip is drawn once (shown = null) to learn its width; the caller
  // keys this by the chips, so a different set starts over.
  const [shown, setShown] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    widths.current = [...element.querySelectorAll<HTMLElement>("[data-chip]")].map((chip) => chip.offsetWidth);
    const fit = () => {
      const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
      setShown(chipsThatFit(widths.current, element.clientWidth, gap, MORE_WIDTH));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const count = shown ?? chips.length;
  const hidden = chips.length - count;
  return (
    <div ref={row} className="flex min-w-0 flex-1 items-center overflow-hidden" style={{ gap: 6 }}>
      {chips.slice(0, count)}
      {hidden > 0 && (
        <Chip label={`${hidden} more`} more>
          +{hidden}
        </Chip>
      )}
    </div>
  );
}

/** Room kept for the "+N" chip (two digits at 12.5 px with the chip's padding). */
const MORE_WIDTH = 32;

/** A footer chip: checklist progress, the reminder, a tag. */
function Chip({
  label,
  strong,
  title,
  more,
  children,
}: {
  label?: string;
  strong?: boolean;
  title?: string;
  more?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      data-chip={more ? undefined : ""}
      title={title}
      aria-label={label}
      className={`flex shrink-0 items-center rounded-md ${strong ? "font-semibold" : ""}`}
      data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
      style={{
        height: 20,
        padding: "0 7px",
        gap: 5,
        fontSize: 12.5,
        background: "rgb(0 0 0 / 0.07)",
      }}
    >
      {children}
    </span>
  );
}


function BandButton({
  label,
  pressed,
  haspopup,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  haspopup?: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={haspopup ? "menu" : undefined}
      onClick={onClick}
      className="flex size-6 shrink-0 items-center justify-center rounded-md transition hover:bg-black/15"
    >
      {children}
    </button>
  );
}
