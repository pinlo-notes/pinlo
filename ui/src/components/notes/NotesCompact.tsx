import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { nextInDirection, type Direction } from "../../lib/gridNav";
import { noteName } from "../../lib/noteName";
import { noteKeyAction } from "../../lib/noteKeys";
import { checklistProgress, previewLine, purgeLabel, type Section } from "../../lib/notesView";
import { plainSnippet } from "../../lib/plainText";
import { now } from "../../lib/time";
import type { Note, NoteId, Tag } from "../../types";
import { usePeek } from "../RecentSheet";
import HoverPeek from "../overlay/HoverPeek";
import NoteContextMenu from "../overlay/NoteContextMenu";
import { DotsIcon, ImageIcon, PinFilledIcon, RestoreIcon } from "../overlay/icons";
import { sectionCount } from "./useChunkedSections";
import { KindMark, SectionHeading, TickBox, dragIds, focusNoteSoon, startNotesDrag } from "./parts";

/**
 * Your Notes' Compact view, and the narrow window's default:
 *  cards about half the height of the Cards view's — a thin strip
 * of the paper's colour, the title, two lines, and a foot with the note's
 * kind (or its checklist's progress) and tags. Five rows fit where two did.
 * Same keys, ticks, menu, peek and drag as the other views.
 */
export const COMPACT_HEIGHT = 104;
const ARROW_DIRECTION: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

export interface NotesCompactProps {
  sections: Section[];
  folded: readonly string[];
  onToggleFold: (key: string) => void;
  tagsOf: (id: NoteId) => Tag[];
  snippets: ReadonlyMap<NoteId, string> | null;
  selected: NoteId[];
  current?: NoteId | null;
  /** The narrowest a card may get: 210 wide, 250 in a narrow window (one column at 480). */
  minWidth?: number;
  onActivate: (note: Note, siblings: Note[]) => void;
  onEdit: (note: Note) => void;
  onView: (note: Note, siblings: Note[]) => void;
  onPin: (note: Note) => void;
  onArchive: (note: Note) => void;
  onTrash: (note: Note) => void;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
  onTick: (id: NoteId, range: boolean, shownIds: NoteId[]) => void;
  /** Narrow: the menu's Details opens the note's details sheet. */
  onDetails?: ((note: Note) => void) | undefined;
  /** A note took the keys (the details panel follows them). */
  onFocusNote?: ((id: NoteId) => void) | undefined;
}

export default function NotesCompact(props: NotesCompactProps) {
  const { sections, folded, onToggleFold, tagsOf, snippets, selected, current = null, minWidth = 210 } = props;
  const all = sections.flatMap((section) => section.notes);
  const shownSections = sections.filter((section) => !folded.includes(section.key));
  const keyOf = (section: Section, note: Note) => `${section.key}:${note.id}`;
  const shownKeys = shownSections.flatMap((section) => section.notes.map((note) => keyOf(section, note)));
  const shownIds = shownSections.flatMap((section) => section.notes.map((note) => note.id));
  const peek = usePeek(all, props.onPin);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuNote = menu ? (all.find((note) => note.id === menu.id) ?? null) : null;
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusKey, setFocusKey] = useState<string | null>(null);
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

  function onKey(event: ReactKeyboardEvent<HTMLButtonElement>, key: string, note: Note) {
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
        return props.onTick(note.id, false, shownIds);
      case "range":
        return props.onTick(note.id, true, shownIds);
      case "edit":
        return trashed ? undefined : props.onEdit(note);
      case "view":
        return props.onView(note, all);
      case "pin":
        if (trashed) return;
        follow.current = { id: note.id };
        return props.onPin(note);
      case "archive":
        if (trashed) return;
        focusCard(shownKeys[index + 1] ?? shownKeys[index - 1]);
        return props.onArchive(note);
      case "trash":
        if (trashed) return;
        focusCard(shownKeys[index + 1] ?? shownKeys[index - 1]);
        return props.onTrash(note);
    }
  }

  return (
    <>
      <div className="flex flex-col" style={{ gap: 18 }}>
        {sections.map((section) => {
          const isFolded = folded.includes(section.key);
          return (
            <section key={section.key} aria-label={`${section.label}, ${sectionCount(section)}`}>
              <SectionHeading label={section.label} count={sectionCount(section)} folded={isFolded} onToggle={() => onToggleFold(section.key)} />
              {!isFolded && (
                <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))`, gap: 12 }}>
                  {section.notes.map((note) => {
                    const key = keyOf(section, note);
                    return (
                      <CompactCard
                        key={key}
                        note={note}
                        tags={tagsOf(note.id)}
                        snippet={snippets?.get(note.id) ?? null}
                        checked={selected.includes(note.id)}
                        anyTicked={anyTicked}
                        current={current === note.id}
                        tabbable={tabKey === key}
                        buttonRef={(el) => {
                          if (el) cardRefs.current.set(key, el);
                          else cardRefs.current.delete(key);
                        }}
                        onFocusCard={() => {
                          setFocusKey(key);
                          props.onFocusNote?.(note.id);
                        }}
                        onKeyDown={(event) => onKey(event, key, note)}
                        onActivate={() => props.onActivate(note, all)}
                        onEdit={() => props.onEdit(note)}
                        onTick={(range) => props.onTick(note.id, range, shownIds)}
                        onRestore={() => props.onRestore(note)}
                        onDelete={() => props.onDelete(note)}
                        onUnarchive={() => props.onArchive(note)}
                        onPeek={(element) => peek.start(note.id, element)}
                        onUnpeek={peek.stop}
                        onMenu={(x, y) => {
                          peek.stop();
                          setMenu({ id: note.id, x, y });
                        }}
                        onDragStart={(event) => startNotesDrag(event, dragIds(note.id, selected), noteName(note).text)}
                      />
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {peek.note && peek.anchor && !menu && (
        <HoverPeek note={peek.note} anchor={peek.anchor} onHold={peek.hold} onLeave={peek.stop} onEdit={peek.edit} />
      )}
      {menu && menuNote && (
        <NoteContextMenu
          note={menuNote}
          x={menu.x}
          y={menu.y}
          siblings={all}
          onPin={props.onPin}
          onArchive={props.onArchive}
          onTrash={props.onTrash}
          onDetails={props.onDetails}
          onClose={() => {
            setMenu(null);
            focusNoteSoon(menu.id);
          }}
        />
      )}
    </>
  );
}

/** A click on one of the card's own controls (tick, pin, ⋯, Restore…), not on the card. */
function isOwnControl(event: React.MouseEvent): boolean {
  const control = (event.target as HTMLElement).closest("button, input, a, label");
  return control !== null && !control.hasAttribute("data-note-focus");
}

function CompactCard({
  note,
  tags,
  snippet,
  checked,
  anyTicked,
  current,
  tabbable,
  buttonRef,
  onFocusCard,
  onKeyDown,
  onActivate,
  onEdit,
  onTick,
  onRestore,
  onDelete,
  onUnarchive,
  onPeek,
  onUnpeek,
  onMenu,
  onDragStart,
}: {
  note: Note;
  tags: Tag[];
  snippet: string | null;
  checked: boolean;
  anyTicked: boolean;
  current: boolean;
  tabbable: boolean;
  buttonRef: (el: HTMLButtonElement | null) => void;
  onFocusCard: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onActivate: () => void;
  onEdit: () => void;
  onTick: (range: boolean) => void;
  onRestore: () => void;
  onDelete: () => void;
  onUnarchive: () => void;
  onPeek: (card: HTMLElement) => void;
  onUnpeek: () => void;
  onMenu: (x: number, y: number) => void;
  onDragStart: (event: React.DragEvent) => void;
}) {
  // No title: a name made from what the note holds, drawn lighter.
  const name = noteName(note);
  const label = name.text;
  const ink = paperInk(note.color);
  const soft = paperInkAt(note.color, "preview");
  const trashed = note.trashed_at !== null;
  const archived = note.archived_at !== null;
  const locked = note.locked;
  const progress = checklistProgress(note);
  const progressWords = progress ? (progress.left === 0 ? "All done" : `${progress.left}/${progress.total} left`) : null;
  const pictures = (note.images ?? []).length;
  const preview = locked ? "Locked" : previewLine(note, name.derived) || (name.derived ? "" : pictures > 0 ? "Pictures only" : "No text");

  return (
    <article
      aria-label={label}
      data-note-id={note.id}
      data-compact-card
      draggable={!trashed}
      onDragStart={onDragStart}
      onPointerEnter={(event) => onPeek(event.currentTarget)}
      onPointerLeave={onUnpeek}
      onPointerDown={onUnpeek}
      // The whole card takes the click, not just its title (found in use,
      // The preview and the footer did nothing). Its own buttons
      // and the tick box keep theirs.
      onClick={(event) => {
        if (isOwnControl(event)) return;
        event.currentTarget.querySelector<HTMLElement>("[data-note-focus]")?.focus();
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
      onDoubleClick={(event) => {
        if (!isOwnControl(event) && !trashed) onEdit();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (trashed) return;
        const box = event.currentTarget.getBoundingClientRect();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        onMenu(keyboard ? box.left + box.width / 2 : event.clientX, keyboard ? box.top : event.clientY);
      }}
      className={`group relative flex cursor-pointer flex-col overflow-hidden ${checked || current ? "ring-2 ring-[var(--color-ink)] ring-offset-2 ring-offset-[var(--color-surface-raised)]" : ""}`}
      style={{ height: COMPACT_HEIGHT, borderRadius: 9, background: paperVar(note.color), color: ink }}
    >
      <span aria-hidden="true" style={{ height: 6, background: paperStrip(note.color), flexShrink: 0 }} />
      <div className="flex items-center" style={{ padding: "7px 10px 0 12px", gap: 7 }}>
        <TickBox label={label} checked={checked} shown={anyTicked} onTick={onTick} onInk={ink} />
        <button
          ref={buttonRef}
          type="button"
          data-note-focus={note.id}
          aria-label={label}
          tabIndex={tabbable ? 0 : -1}
          onFocus={onFocusCard}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 truncate text-left outline-none focus-visible:underline"
          data-derived-name={name.derived || undefined}
          data-contrast-accepted={name.derived ? "preview step 71% by design (lib/colors.ts INK_STEPS)" : undefined}
          style={{ fontFamily: "var(--font-display)", fontSize: 16.5, lineHeight: "22px", ...(name.derived ? { color: soft } : {}) }}
        >
          {note.locked && <span aria-hidden="true">🔒 </span>}
          {note.emoji && (
            <span aria-hidden="true" style={{ marginRight: "0.35em" }}>
              {note.emoji}
            </span>
          )}
          {label}
        </button>
        {note.pinned && !trashed && (
          <span role="img" aria-label="Pinned" className="flex shrink-0">
            <PinFilledIcon size={14} />
          </span>
        )}
        {archived && !trashed ? (
          <button type="button" tabIndex={-1} aria-label={`Unarchive ${label}`} title="Unarchive" onClick={onUnarchive} className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-black/15">
            <RestoreIcon size={15} />
          </button>
        ) : (
          !trashed && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`More actions for ${label}`}
              aria-haspopup="menu"
              onClick={(event) => {
                onUnpeek();
                const box = event.currentTarget.getBoundingClientRect();
                onMenu(box.left, box.bottom + 4);
              }}
              className="flex size-6 shrink-0 items-center justify-center rounded-md opacity-0 transition hover:bg-black/15 group-focus-within:opacity-100 group-hover:opacity-100"
            >
              <DotsIcon size={16} />
            </button>
          )
        )}
      </div>
      {snippet ? (
        <p
          className="pinlo-snippet line-clamp-2"
          data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
          style={{ padding: "2px 12px 0", fontSize: 13, lineHeight: "18px", color: soft }}
          // HTML-safe: the store escapes the excerpt; <mark> is its only markup.
          dangerouslySetInnerHTML={{ __html: plainSnippet(snippet) }}
        />
      ) : (
        <p
          className="line-clamp-2"
          data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
          style={{ padding: "2px 12px 0", fontSize: 13, lineHeight: "18px", color: soft }}
        >
          {preview}
        </p>
      )}
      <div
        className="mt-auto flex min-w-0 items-center whitespace-nowrap"
        data-contrast-accepted="preview step 71% by design (lib/colors.ts INK_STEPS)"
        style={{ padding: "0 12px 7px", gap: 8, fontSize: 12, color: soft }}
      >
        {trashed ? (
          <>
            <span className="min-w-0 flex-1 truncate font-semibold" style={{ color: ink }}>
              {purgeLabel(note.trashed_at ?? 0, now())}
            </span>
            <button type="button" tabIndex={-1} aria-label={`Restore ${label}`} onClick={onRestore} className="shrink-0 rounded-md font-semibold hover:bg-black/15" style={{ color: ink, padding: "1px 6px", background: "rgb(0 0 0 / 0.08)" }}>
              Restore
            </button>
            <button type="button" tabIndex={-1} aria-label={`Delete ${label} forever`} onClick={onDelete} className="shrink-0 underline underline-offset-2" style={{ color: ink }}>
              Delete forever
            </button>
          </>
        ) : (
          <>
            {/* The kind and progress never give way; the tags do. */}
            <span className="shrink-0">
              <KindMark note={note} progress={progressWords} size={12} />
            </span>
            {pictures > 0 && !locked && (
              <span className="flex shrink-0 items-center" style={{ gap: 3 }}>
                <ImageIcon size={12} />
                {pictures}
              </span>
            )}
            <span className="min-w-0 truncate">
              {tags
                .slice(0, 2)
                .map((tag) => `#${tag.name}`)
                .join(" · ")}
              {tags.length > 2 ? ` +${tags.length - 2}` : ""}
            </span>
          </>
        )}
      </div>
    </article>
  );
}
