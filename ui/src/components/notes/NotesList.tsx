import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { paperStrip, paperVar } from "../../lib/colors";
import { noteName } from "../../lib/noteName";
import { noteKeyAction } from "../../lib/noteKeys";
import {
  checklistProgress,
  editedAgo,
  flipSort,
  monthDay,
  previewLine,
  purgeLabel,
  SORT_FIELDS,
  sortField,
  sortForField,
  type PageSort,
  type Section,
  type SortField,
} from "../../lib/notesView";
import { isAttachmentTag } from "../../lib/tags";
import { now } from "../../lib/time";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import type { Note, NoteId, Tag } from "../../types";
import NoteContextMenu from "../overlay/NoteContextMenu";
import { AppIcon, ArrowDownIcon, ArrowUpIcon, BellIcon, DotsIcon, ImageIcon, PinFilledIcon, PinIcon, RestoreIcon } from "../overlay/icons";
import { sectionCount } from "./useChunkedSections";
import { KindMark, SectionHeading, TickBox, dragIds, focusNoteSoon, startNotesDrag } from "./parts";

/**
 * Your Notes' list, as a management table since round 3:
 *  sortable headings (Title, Edited, Reminder), each note's kind
 * and checklist progress, its tags (an attached app as a pill among them),
 * its reminder's day and when it was edited. Columns make way as room runs
 * out: Reminder first, then Tags, then Kind, so the title never
 * gets thinner than {@link LIST_TITLE_MIN}.
 *
 * No Select mode: each row has a drawn tick box on hover, shown
 * on every row once one is ticked; Shift-click ticks a range. The table is
 * one Tab stop: J / K and ↑ ↓ move, X ticks, Enter edits, Space
 * views, P / A / Del act. Rows drag to the sidebar.
 *
 * In a narrow window it keeps the tick, the swatch, the title with its
 * preview, edited and the pin; a trashed row says its countdown under its
 * title.
 */
export const ROW_HEIGHT = 56;
/** The wide scroll area's top padding (YourNotesView), which the sticky heading climbs over. */
export const LIST_SCROLL_PAD = 16;

export const LIST_COLUMNS = { check: 36, swatch: 43, kind: 112, tags: 170, reminder: 104, ago: 96, pin: 44 } as const;
/** The narrowest the title column may get before a column makes way. */
export const LIST_TITLE_MIN = 200;
/** Restore and Delete forever, in place of Reminder, Edited and the pin. */
const TRASH_ACTIONS = 214;

/** Which optional columns the wide table draws. */
export interface ListColumns {
  kind: boolean;
  tags: boolean;
  reminder: boolean;
}

/**
 * The wide table's optional columns for a row `width` px wide: Reminder
 * makes way first, then Tags, then Kind, keeping the title at least
 * {@link LIST_TITLE_MIN}. An attached app shows among the tags, so the web
 * build (nothing attached) needs no column of its own.
 */
export function listColumns(width: number): ListColumns {
  const c = LIST_COLUMNS;
  let room = width - c.check - c.swatch - c.ago - c.pin - LIST_TITLE_MIN;
  const take = (size: number) => {
    if (room < size) return false;
    room -= size;
    return true;
  };
  const kind = take(c.kind);
  const tags = kind && take(c.tags);
  const reminder = tags && take(c.reminder);
  return { kind, tags, reminder };
}

export interface NotesListProps {
  sections: Section[];
  /** Section keys folded shut. */
  folded: readonly string[];
  onToggleFold: (key: string) => void;
  selected: NoteId[];
  /** The note the inspector shows, outlined. */
  current?: NoteId | null;
  tagsOf: (id: NoteId) => Tag[];
  sort: PageSort;
  onSort: (sort: PageSort) => void;
  /** A click on a row: the page decides (select it for the inspector, or open View). */
  onActivate: (note: Note, siblings: Note[]) => void;
  onEdit: (note: Note) => void;
  onView: (note: Note, siblings: Note[]) => void;
  onPin: (note: Note) => void;
  /** Archive, or Unarchive an archived note. */
  onArchive: (note: Note) => void;
  onTrash: (note: Note) => void;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
  /** A tick (`range`: Shift, from the last one ticked, over `shownIds`). */
  onTick: (id: NoteId, range: boolean, shownIds: NoteId[]) => void;
  /** The heading's tick box: every note shown, or none. */
  onTickAll: (ids: NoteId[]) => void;
  narrow?: boolean;
  /** Narrow: the menu's Details opens the note's details sheet. */
  onDetails?: ((note: Note) => void) | undefined;
  /** A note took the keys (the details panel follows them). */
  onFocusNote?: ((id: NoteId) => void) | undefined;
}

/** The list's own width, kept up to date; wide until measured. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? Number.POSITIVE_INFINITY));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export default function NotesList(props: NotesListProps) {
  const { sections, folded, onToggleFold, selected, current = null, tagsOf, sort, onSort, narrow = false } = props;
  const shown = sections.filter((section) => !folded.includes(section.key)).flatMap((section) => section.notes);
  const all = sections.flatMap((section) => section.notes);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuNote = menu ? (all.find((note) => note.id === menu.id) ?? null) : null;
  const [listRef, width] = useWidth();
  const cols = listColumns(width);
  // The one row in the Tab order; the first shown until moved.
  const [focusId, setFocusId] = useState<NoteId | null>(null);
  const tabId = focusId !== null && shown.some((note) => note.id === focusId) ? focusId : (shown[0]?.id ?? null);
  const rowRefs = useRef(new Map<NoteId, HTMLLIElement>());
  const anyTicked = selected.length > 0;
  const shownIds = shown.map((note) => note.id);

  /** A note to follow to its new place after P. */
  const follow = useRef<{ id: NoteId } | null>(null);

  function focusRow(id: NoteId | undefined) {
    if (!id) return;
    // The keys moved on: a note waiting to be followed to Pinned is not any more.
    follow.current = null;
    setFocusId(id);
    rowRefs.current.get(id)?.focus();
  }

  /**
   * Keeps the keyboard's place (found live): P moves a note to
   * Pinned, where it is drawn anew and the focus was lost; the focus follows
   * it there once it is drawn, unless the keys have moved on meanwhile.
   */
  useEffect(() => {
    const pending = follow.current;
    if (!pending) return;
    const element = rowRefs.current.get(pending.id);
    if (element && element !== document.activeElement) {
      follow.current = null;
      setFocusId(pending.id);
      element.focus();
    }
  }, [sections]);

  /** After A or Del the note leaves: the focus goes on to the next one shown (or back). */
  const nextAfter = (index: number) => shownIds[index + 1] ?? shownIds[index - 1];

  function onRowKey(event: ReactKeyboardEvent<HTMLLIElement>, note: Note) {
    if (event.target !== event.currentTarget) return;
    const action = noteKeyAction(event);
    if (!action) return;
    event.preventDefault();
    const index = shownIds.indexOf(note.id);
    const trashed = note.trashed_at !== null;
    switch (action) {
      case "next":
        return focusRow(shownIds[Math.min(shownIds.length - 1, index + 1)]);
      case "prev":
        return focusRow(shownIds[Math.max(0, index - 1)]);
      case "first":
        return focusRow(shownIds[0]);
      case "last":
        return focusRow(shownIds[shownIds.length - 1]);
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
        focusRow(nextAfter(index));
        return props.onArchive(note);
      case "trash":
        if (trashed) return;
        focusRow(nextAfter(index));
        return props.onTrash(note);
    }
  }

  return (
    <>
      <div ref={listRef} className="flex flex-col" style={{ gap: 18 }}>
        {!narrow && <TableHead cols={cols} sort={sort} onSort={onSort} anyTicked={anyTicked} allTicked={shown.length > 0 && shown.every((note) => selected.includes(note.id))} onTickAll={(all) => props.onTickAll(all ? shownIds : [])} />}
        {sections.map((section) => {
          const isFolded = folded.includes(section.key);
          return (
            <section key={section.key} aria-label={`${section.label}, ${sectionCount(section)}`}>
              <SectionHeading label={section.label} count={sectionCount(section)} folded={isFolded} onToggle={() => onToggleFold(section.key)} />
              {!isFolded && (
                <ul role="list" className="border-t border-[var(--color-home-panel-line)]">
                  {section.notes.map((note) => (
                    <NoteRow
                      key={`${section.key}:${note.id}`}
                      note={note}
                      tags={tagsOf(note.id)}
                      cols={cols}
                      narrow={narrow}
                      checked={selected.includes(note.id)}
                      anyTicked={anyTicked}
                      current={current === note.id}
                      tabbable={tabId === note.id}
                      rowRef={(el) => {
                        if (el) rowRefs.current.set(note.id, el);
                        else rowRefs.current.delete(note.id);
                      }}
                      onFocus={() => {
                        setFocusId(note.id);
                        props.onFocusNote?.(note.id);
                      }}
                      onKeyDown={(event) => onRowKey(event, note)}
                      onActivate={() => props.onActivate(note, all)}
                      onEdit={() => props.onEdit(note)}
                      onPin={() => props.onPin(note)}
                      onUnarchive={() => props.onArchive(note)}
                      onRestore={() => props.onRestore(note)}
                      onDelete={() => props.onDelete(note)}
                      onTick={(range) => props.onTick(note.id, range, shownIds)}
                      onMenu={(x, y) => setMenu({ id: note.id, x, y })}
                      onDragStart={(event) => startNotesDrag(event, dragIds(note.id, selected), noteName(note).text)}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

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

/** The grid template: tick, swatch, title, then the optional columns, then edited and the pin (or Trash's actions). */
function columns(cols: ListColumns, trashed: boolean, narrow: boolean): string {
  const c = LIST_COLUMNS;
  if (narrow) return `${c.check}px ${c.swatch}px minmax(0, 1fr) ${trashed ? `${TRASH_ACTIONS}px` : `${c.ago}px ${c.pin}px`}`;
  const middle = `${cols.kind ? `${c.kind}px ` : ""}${cols.tags ? `${c.tags}px ` : ""}`;
  const tail = trashed ? `${TRASH_ACTIONS}px` : `${cols.reminder ? `${c.reminder}px ` : ""}${c.ago}px ${c.pin}px`;
  return `${c.check}px ${c.swatch}px minmax(0, 1fr) ${middle}${tail}`;
}

/** The headings: Title, Edited and Reminder sort; a click on the active one flips it. */
function TableHead({
  cols,
  sort,
  onSort,
  anyTicked,
  allTicked,
  onTickAll,
}: {
  cols: ListColumns;
  sort: PageSort;
  onSort: (sort: PageSort) => void;
  anyTicked: boolean;
  allTicked: boolean;
  onTickAll: (all: boolean) => void;
}) {
  const active = sortField(sort);
  // ↓ the field's first direction (newest, A–Z, soonest), ↑ its flip.
  const first = SORT_FIELDS.find((field) => field.field === active)?.first === sort;
  const ascending = sort === "reminder" || sort.endsWith("_asc");
  const heading = (label: string, field: SortField | null, align: "left" | "right" = "left") => {
    const on = field !== null && active === field;
    const content = (
      <>
        {label}
        {on && (first ? <ArrowDownIcon size={12} /> : <ArrowUpIcon size={12} />)}
      </>
    );
    const style = { fontSize: 11.5, letterSpacing: "0.12em", fontWeight: 600, gap: 4, paddingRight: align === "right" ? 10 : 0 };
    const className = `flex items-center uppercase ${align === "right" ? "justify-end" : ""} ${on ? "text-[var(--color-ink)]" : "text-[var(--color-ink-muted)]"}`;
    if (field === null) return <span role="columnheader" className={className} style={style}>{content}</span>;
    return (
      <button
        type="button"
        role="columnheader"
        aria-sort={on ? (ascending ? "ascending" : "descending") : "none"}
        onClick={() => onSort(on ? flipSort(sort) : sortForField(field))}
        className={`${className} hover:text-[var(--color-ink)]`}
        style={style}
      >
        {content}
      </button>
    );
  };
  return (
    <div
      role="row"
      data-list-head
      className="sticky z-[1] grid items-center border-b border-[var(--color-home-panel-line)] bg-[var(--color-surface-raised)]"
      // Sticks at the very top of the scroll area, not 16 under it (its
      // padding), where the rows showed through above it.
      style={{ gridTemplateColumns: columns(cols, false, false), height: 34, top: -LIST_SCROLL_PAD }}
    >
      <span className="flex justify-center">
        <TickBox label="every note shown" checked={allTicked} shown={anyTicked} onTick={() => onTickAll(!allTicked)} />
      </span>
      <span />
      {heading("Title", "title")}
      {cols.kind && heading("Kind", null)}
      {cols.tags && heading("Tags", null)}
      {cols.reminder && heading("Reminder", "reminder")}
      {heading("Edited", "updated", "right")}
      <span />
    </div>
  );
}

function NoteRow({
  note,
  tags,
  cols,
  narrow,
  checked,
  anyTicked,
  current,
  tabbable,
  rowRef,
  onFocus,
  onKeyDown,
  onActivate,
  onEdit,
  onPin,
  onUnarchive,
  onRestore,
  onDelete,
  onTick,
  onMenu,
  onDragStart,
}: {
  note: Note;
  tags: Tag[];
  cols: ListColumns;
  narrow: boolean;
  checked: boolean;
  anyTicked: boolean;
  current: boolean;
  tabbable: boolean;
  rowRef: (el: HTMLLIElement | null) => void;
  onFocus: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLLIElement>) => void;
  onActivate: () => void;
  onEdit: () => void;
  onPin: () => void;
  onUnarchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onTick: (range: boolean) => void;
  onMenu: (x: number, y: number) => void;
  onDragStart: (event: React.DragEvent) => void;
}) {
  const upcoming = useReminders((state) => state.upcoming);
  // A title that is only a web address reads shorter; no title, a
  // name made from what the note holds, drawn lighter.
  const name = noteName(note);
  const label = name.text;
  const trashed = note.trashed_at !== null;
  const archived = note.archived_at !== null;
  const due = remindersForNote(upcoming, note.id)
    .map(effectiveDueAt)
    .sort((a, b) => a - b)[0];
  const locked = note.locked;
  const preview = locked ? "Locked" : previewLine(note, name.derived) || (name.derived ? "" : (note.images ?? []).length > 0 ? "Pictures only" : "No text");
  const progress = checklistProgress(note);
  const progressWords = progress ? (progress.left === 0 ? "All done" : `${progress.left}/${progress.total} left`) : null;
  const app = note.attached_target ? note.attached_label || note.attached_target : null;
  const underTitle = narrow || !cols.reminder;

  return (
    <li
      ref={rowRef}
      aria-label={label}
      aria-selected={checked}
      data-note-id={note.id}
      data-note-focus={note.id}
      data-list-row
      tabIndex={tabbable ? 0 : -1}
      draggable={!trashed}
      onDragStart={onDragStart}
      onFocus={(event) => {
        if (event.target === event.currentTarget) onFocus();
      }}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button, input, a")) return;
        if (event.shiftKey) {
          event.preventDefault();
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
        if ((event.target as HTMLElement).closest("button, input, a") || trashed) return;
        onEdit();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        // A trashed note has no menu: its row carries Restore and Delete forever.
        if (trashed) return;
        const box = event.currentTarget.getBoundingClientRect();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        onMenu(keyboard ? box.left + 120 : event.clientX, keyboard ? box.bottom : event.clientY);
      }}
      className={`group grid cursor-pointer items-center border-b border-[var(--color-home-panel-line)] outline-none transition-colors hover:bg-[var(--color-surface-overlay)] focus-visible:shadow-[inset_3px_0_0_var(--color-ink),inset_0_0_0_1px_var(--color-ink)] ${
        checked || current ? "bg-[var(--color-surface-overlay)]" : ""
      } ${current ? "shadow-[inset_3px_0_0_var(--color-ink)]" : ""}`}
      style={{ height: ROW_HEIGHT, gridTemplateColumns: columns(cols, trashed, narrow) }}
    >
      <span className="flex items-center justify-center">
        <TickBox label={label} checked={checked} shown={anyTicked} onTick={onTick} />
      </span>

      <span
        aria-hidden="true"
        data-swatch
        className="flex flex-col overflow-hidden"
        style={{ width: 29, height: 29, borderRadius: 6, background: paperVar(note.color) }}
      >
        <span style={{ height: 9, background: paperStrip(note.color) }} />
      </span>

      <span className="flex min-w-0 flex-col items-start text-left" style={{ paddingRight: 16 }}>
        <span
          data-derived-name={name.derived || undefined}
          className={`w-full truncate ${name.derived ? "text-[var(--color-ink-muted)]" : ""}`}
          style={{ fontSize: 15.5, fontWeight: name.derived ? 500 : 600, lineHeight: "20px" }}
        >
          {note.locked && <span aria-hidden="true">🔒 </span>}
          {/* The note's emoji, before its title. */}
          {note.emoji && (
            <span aria-hidden="true" style={{ marginRight: "0.35em" }}>
              {note.emoji}
            </span>
          )}
          {label}
        </span>
        <span className="w-full truncate text-[var(--color-ink-muted)]" style={{ fontSize: 13.5, lineHeight: "19px" }}>
          {underTitle && trashed ? (
            purgeLabel(note.trashed_at ?? 0, now())
          ) : (
            <>
              {narrow && (
                <span className="mr-1.5 inline-flex align-[-2px]">
                  <KindMark note={note} progress={progressWords} size={13} iconOnly />
                </span>
              )}
              {/* Pictures: how many, before the preview. */}
              {!note.locked && (note.images ?? []).length > 0 && (
                <span className="mr-1.5 inline-flex items-center align-[-2px]" style={{ gap: 3 }}>
                  <ImageIcon size={13} />
                  {(note.images ?? []).length}
                </span>
              )}
              {preview}
            </>
          )}
        </span>
      </span>

      {!narrow && cols.kind && (
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 14, paddingRight: 12 }}>
          <KindMark note={note} progress={progressWords} />
        </span>
      )}

      {!narrow && cols.tags && (
        <span className="flex min-w-0 items-center overflow-hidden" style={{ gap: 5, paddingRight: 12 }}>
          {app && (
            <span
              title={note.attached_target ?? undefined}
              className="inline-flex min-w-0 max-w-[110px] items-center rounded-full border border-[var(--color-home-panel-line)] text-[var(--color-ink-muted)]"
              style={{ height: 22, padding: "0 8px", gap: 4, fontSize: 13 }}
            >
              <AppIcon size={12} className="shrink-0" />
              <span className="truncate">{app}</span>
            </span>
          )}
          {tags.slice(0, app ? 1 : 2).map((tag) => (
            <span
              key={tag.id}
              title={`#${tag.name}`}
              className="inline-flex min-w-0 max-w-[110px] items-center rounded-full border border-[var(--color-home-panel-line)]"
              style={{ height: 22, padding: "0 8px", gap: 4, fontSize: 13 }}
            >
              {isAttachmentTag(tag) && <AppIcon size={12} className="shrink-0" />}
              <span className="truncate">#{tag.name}</span>
            </span>
          ))}
          {tags.length > (app ? 1 : 2) && (
            <span className="shrink-0 text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
              +{tags.length - (app ? 1 : 2)}
            </span>
          )}
        </span>
      )}

      {trashed ? (
        <span className="flex items-center justify-end" style={{ gap: 14, paddingRight: 8 }}>
          {!underTitle && (
            <span className="truncate text-[var(--color-ink-muted)]" style={{ fontSize: 14 }}>
              {purgeLabel(note.trashed_at ?? 0, now())}
            </span>
          )}
          <button
            type="button"
            tabIndex={-1}
            onClick={onRestore}
            aria-label={`Restore ${label}`}
            className="shrink-0 rounded-md bg-[var(--color-surface-overlay)] font-semibold hover:bg-[var(--color-home-panel-line)]"
            style={{ height: 30, padding: "0 12px", fontSize: 14 }}
          >
            Restore
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={onDelete}
            aria-label={`Delete ${label} forever`}
            className="shrink-0 underline underline-offset-4 hover:text-[var(--color-danger)]"
            style={{ fontSize: 14 }}
          >
            Delete forever
          </button>
        </span>
      ) : (
        <>
          {!narrow && cols.reminder && (
            <span className="flex items-center text-[var(--color-ink-muted)]" style={{ fontSize: 14, gap: 5 }}>
              {due !== undefined && (
                <>
                  <BellIcon size={14} />
                  <span className={due <= now() ? "font-semibold text-[var(--color-ink)]" : ""}>{monthDay(due)}</span>
                </>
              )}
            </span>
          )}
          <span className="relative flex items-center justify-end" style={{ height: 32, paddingRight: 10 }}>
            <span
              className="whitespace-nowrap text-[var(--color-ink-muted)] group-focus-within:opacity-0 group-hover:opacity-0"
              style={{ fontSize: 14 }}
            >
              {editedAgo(note.updated_at, now())}
            </span>
            {/* ⋯ takes edited-ago's place while the row is pointed at or focused. */}
            <button
              type="button"
              tabIndex={-1}
              aria-label={`More actions for ${label}`}
              aria-haspopup="menu"
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                onMenu(box.left, box.bottom + 4);
              }}
              className="absolute right-1 flex size-8 items-center justify-center rounded-md opacity-0 transition hover:bg-[var(--color-home-panel-line)] focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
            >
              <DotsIcon size={18} />
            </button>
          </span>
          <span className="flex items-center justify-center">
            {archived ? (
              // An archived row offers Unarchive where its pin would be.
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Unarchive ${label}`}
                title="Unarchive"
                onClick={onUnarchive}
                className="flex size-8 items-center justify-center rounded-md text-[var(--color-ink-muted)] transition hover:bg-[var(--color-home-panel-line)] hover:text-[var(--color-ink)]"
              >
                <RestoreIcon size={17} />
              </button>
            ) : (
              <button
                type="button"
                tabIndex={-1}
                aria-label={note.pinned ? `Unpin ${label}` : `Pin ${label}`}
                aria-pressed={note.pinned}
                onClick={onPin}
                className={`flex size-8 items-center justify-center rounded-md transition hover:bg-[var(--color-home-panel-line)] ${
                  note.pinned ? "" : "text-[var(--color-ink-muted)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                }`}
              >
                {note.pinned ? <PinFilledIcon size={17} /> : <PinIcon size={17} />}
              </button>
            )}
          </span>
        </>
      )}
    </li>
  );
}
