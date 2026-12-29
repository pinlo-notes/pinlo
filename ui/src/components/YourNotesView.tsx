import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  activeFilters,
  emptyState,
  filterLabel,
  filterNotes,
  isFiltered,
  layoutAt,
  pageSections,
  pageSort,
  sameTitles,
  searchLabel,
  sidebarCounts,
  tagsByNote,
  trashMatches,
  type EmptyState,
  type NotesContext,
} from "../lib/notesView";
import { now } from "../lib/time";
import { useNarrow } from "../lib/narrow";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import { effectiveDueAt, useReminders } from "../store/reminders";
import { useTags } from "../store/tags";
import { archiveWithUndo, trashWithUndo, useUndo } from "../store/undo";
import type { Note, NoteId, Tag } from "../types";
import UndoToast, { TOAST_BOTTOM, quoted } from "./UndoToast";
import BulkBar, { BAR_BOTTOM, BAR_HEIGHT, scrollBottomPadding } from "./notes/BulkBar";
import ConfirmDialog, { type ConfirmRequest } from "./notes/ConfirmDialog";
import NoteDetails, { type NoteDetailsActions } from "./notes/NoteDetails";
import NotesChips, { DetailsSheet, FilterSheet } from "./notes/NotesChips";
import NotesCompact from "./notes/NotesCompact";
import NotesGrid from "./notes/NotesGrid";
import { FilterChips, NotesHeader, NotesToolbar } from "./notes/NotesHeader";
import NotesList, { LIST_SCROLL_PAD } from "./notes/NotesList";
import NotesPageMenu from "./notes/NotesPageMenu";
import NotesSidebar, { addNote, type DropTarget } from "./notes/NotesSidebar";
import NotesWheels from "./notes/NotesWheels";
import { firstNoteTarget, focusNoteSoon, noteFocusTarget } from "./notes/parts";
import TrashBanner from "./notes/TrashBanner";
import NoteContextMenu from "./overlay/NoteContextMenu";
import { useHasDesktopSurfaces } from "./settings/useHost";
import { useChunkedSections } from "./notes/useChunkedSections";
import { wantsTextMenu } from "./PageMenu";
import ShortcutHint, { useFocusWithin, useShortcutHints } from "./ShortcutHint";

/** A note's keys are heard on the element that carries `data-note-focus` (lib/noteKeys). */
const onANote = (target: Element) => target.closest("[data-note-focus]") !== null;

/**
 * The whole Your Notes page: the sidebar of filters, the header with
 * search, the toolbar, and the notes in their sections — every one of them
 * worked out from the one list the store loads (`lib/notesView.ts`).
 *
 * Round 3 ("a management place for all the notes"): the
 * List is a table and the default wide; Cards, Compact and List;
 *  a note is ticked from its box, with no Select mode, and the
 * bulk bar shows while any is; the filters that are on
 * are chips; from 1280 wide a click selects a note into the
 * details pane (always from 1280); notes drag onto the sidebar; sections fold.
 *
 * Below 900 wide the sidebar becomes a Filter chip and its sheet,
 * Compact is the default and the wheel is "Stack", which a search
 * or a filter never shows; the header shrinks once the notes
 * scroll; a note's details come up as a sheet.
 */

/**
 * The details pane is part of the page from this wide.
 */
export const INSPECTOR_FROM = 1280;
/** A second click this soon after the one that opened View edits. */
const DOUBLE_CLICK_MS = 500;
/** The wide page's notes start this far in from the column's edge. */
const CONTENT_INSET = 30;
/** The notes' scroll window: this far below the toolbar and in from the sides. */
const WINDOW_INSET = 12;
/** …with its top corners rounded this much. */
const WINDOW_RADIUS = 16;
/** The pane's width. */
export const INSPECTOR_WIDTH = 360;
/** A press held this long opens a note's details in a narrow window. */
const LONG_PRESS_MS = 550;

/**
 * Waits for a write; if it failed, says so in the shared toast.
 * The notes store keeps a failure in `error` and clears it on success.
 */
async function attempt(what: string, write: Promise<unknown>): Promise<boolean> {
  await write;
  const error = useNotes.getState().error;
  if (error !== null) useUndo.getState().reportError(`Couldn’t ${what}: ${error}`);
  return error === null;
}

function useWindowWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return width;
}

const count = (n: number) => `${n} note${n === 1 ? "" : "s"}`;

export default function YourNotesView() {
  const notes = useNotes((state) => state.notes);
  const noteTags = useNotes((state) => state.noteTags);
  const library = useNotes((state) => state.library);
  const attached = useNotes((state) => state.attached);
  const color = useNotes((state) => state.color);
  const tagId = useNotes((state) => state.tagId);
  const kind = useNotes((state) => state.kind);
  const tidy = useNotes((state) => state.tidy);
  const sort = useNotes((state) => state.sort);
  const group = useNotes((state) => state.group);
  const layout = useNotes((state) => state.layout);
  const folded = useNotes((state) => state.folded);
  const hits = useNotes((state) => state.hits);
  const query = useNotes((state) => state.query);
  const loading = useNotes((state) => state.loading);
  const error = useNotes((state) => state.error);
  const selected = useNotes((state) => state.selected);

  const updateNote = useNotes((state) => state.updateNote);
  const reorderNote = useNotes((state) => state.reorderNote);
  const restoreNote = useNotes((state) => state.restoreNote);
  const unarchiveNote = useNotes((state) => state.unarchiveNote);
  const deleteNote = useNotes((state) => state.deleteNote);
  const toggleSelected = useNotes((state) => state.toggleSelected);
  const tickRange = useNotes((state) => state.tickRange);
  const selectAll = useNotes((state) => state.selectAll);
  const clearSelection = useNotes((state) => state.clearSelection);
  const bulkIds = useNotes((state) => state.bulkIds);
  const setTagsMany = useNotes((state) => state.setTagsMany);
  const emptyTrash = useNotes((state) => state.emptyTrash);
  const setQuery = useNotes((state) => state.setQuery);
  const clearFilter = useNotes((state) => state.clearFilter);
  const toggleFolded = useNotes((state) => state.toggleFolded);
  const setSort = useNotes((state) => state.setSort);

  const upcoming = useReminders((state) => state.upcoming);
  const tags = useTags((state) => state.tags);

  const undoAction = useUndo((state) => state.action);
  const showUndo = useUndo((state) => state.show);
  const dismissUndo = useUndo((state) => state.dismiss);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const closeConfirm = useCallback(() => setConfirm(null), []);

  const narrow = useNarrow();
  const width = useWindowWidth();
  // The web build has no desktop: no On the desktop, no Attached to.
  // Taken as the desktop app until the host answers, which it does at once.
  const desktop = useHasDesktopSurfaces() !== false;
  const grouping = narrow || (!desktop && group === "attached") ? "none" : group;
  const searching = query.trim() !== "";
  const filter = useMemo(() => ({ library, attached, color, tagId, kind, tidy }), [library, attached, color, tagId, kind, tidy]);
  const filtered = isFiltered(filter);

  // A failed read (the list, a search) is said in the shared toast
  // too, unless the write that failed has already said it in its own words.
  useEffect(() => {
    if (error === null) return;
    const shown = useUndo.getState().action;
    if (shown?.error && shown.message.includes(error)) return;
    useUndo.getState().reportError(`Couldn’t load your notes: ${error}`);
  }, [error]);

  const due = useMemo(() => {
    const map = new Map<NoteId, number>();
    for (const reminder of upcoming) {
      if (reminder.state === "completed") continue;
      const at = effectiveDueAt(reminder);
      const before = map.get(reminder.note_id);
      if (before === undefined || at < before) map.set(reminder.note_id, at);
    }
    return map;
  }, [upcoming]);
  const context: NotesContext = useMemo(
    () => ({
      withReminder: new Set(due.keys()),
      tagsByNote: tagsByNote(noteTags),
      tagsById: new Map(tags.map((tag) => [tag.id, tag])),
      now: now(),
      sameTitles: sameTitles(notes),
    }),
    [due, noteTags, tags, notes],
  );
  const counts = useMemo(() => sidebarCounts(notes, context), [notes, context]);
  // In Trash the page matches the trashed notes itself: the store's search
  // never looks there.
  const hitIds = useMemo(() => {
    if (!searching) return null;
    if (library === "trash") return new Set(notes.filter((note) => note.trashed_at !== null && trashMatches(note, query)).map((note) => note.id));
    return new Set(hits.map((hit) => hit.note.id));
  }, [searching, hits, library, notes, query]);
  const snippets = useMemo(() => new Map(hits.map((hit) => [hit.note.id, hit.snippet])), [hits]);
  const visible = useMemo(
    () => pageSort(filterNotes(notes, filter, context, hitIds), sort, due),
    [notes, filter, context, hitIds, sort, due],
  );
  const sections = useMemo(() => pageSections(visible, grouping, context, tags, library), [visible, grouping, context, tags, library]);
  const chips = useMemo(() => activeFilters(filter, tags, counts.apps), [filter, tags, counts.apps]);

  // The view at this width; a search or a filter never shows the Stack.
  let shownLayout = layoutAt(layout, narrow);
  if (shownLayout === "stack" && (searching || filtered)) shownLayout = "compact";
  // A thousand notes are drawn a chunk per frame, the first screenful first.
  const drawnSections = useChunkedSections(sections, folded, shownLayout ?? "cards");

  const tagsById = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);
  const tagsOf = useCallback(
    (id: NoteId): Tag[] => (context.tagsByNote.get(id) ?? []).flatMap((tagIdOf) => tagsById.get(tagIdOf) ?? []),
    [context, tagsById],
  );

  // The details pane, always there from 1280 wide:
  //  beside the notes, it shows the selected note, the
  // first shown until another is picked. A click, or the keys, select a note.
  //  Narrower there is no pane: a click opens View, and
  // a second click on the same spot edits instead of closing it.
  const paneShown = !narrow && width >= INSPECTOR_FROM;
  const [currentId, setCurrentId] = useState<NoteId | null>(null);
  // The first as drawn: Pinned before the rest, open sections before folded ones.
  const firstDrawn = (sections.find((section) => !folded.includes(section.key)) ?? sections[0])?.notes[0] ?? null;
  const current = (currentId ? visible.find((note) => note.id === currentId) : undefined) ?? firstDrawn;
  const viewedByClick = useRef<{ id: NoteId; at: number } | null>(null);
  useEffect(() => {
    let last = { x: Number.NaN, y: Number.NaN };
    let swallow = false;
    function onClick(event: MouseEvent) {
      if (swallow) {
        swallow = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      last = { x: event.clientX, y: event.clientY };
    }
    function onPointerDown(event: PointerEvent) {
      // A new press is a new gesture: a click still waiting to be swallowed
      // never came. WebKitGTK sends none for the press that turned View into
      // Edit (its target is gone by the release), and a swallow left armed
      // ate the next real click, the first one in the Edit form.
      swallow = false;
      const viewed = viewedByClick.current;
      viewedByClick.current = null;
      if (!viewed || event.button !== 0 || performance.now() - viewed.at > DOUBLE_CLICK_MS) return;
      const overlay = useOverlay.getState();
      if (overlay.mode !== "view" || overlay.note?.id !== viewed.id) return;
      if (Math.hypot(event.clientX - last.x, event.clientY - last.y) > 8) return;
      // The second click of a double-click: it would land on View and close it.
      event.preventDefault();
      event.stopPropagation();
      swallow = true;
      overlay.edit(overlay.note);
    }
    window.addEventListener("click", onClick, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);
  const [detailsId, setDetailsId] = useState<NoteId | null>(null);
  const detailsNote = detailsId ? (notes.find((note) => note.id === detailsId) ?? null) : null;
  const [filterOpen, setFilterOpen] = useState(false);
  const [moreMenu, setMoreMenu] = useState<{ id: NoteId; x: number; y: number } | null>(null);
  const moreNote = moreMenu ? (notes.find((note) => note.id === moreMenu.id) ?? null) : null;
  // A right-click on the page, off any note: the page's own menu.
  const [pageMenu, setPageMenu] = useState<{ x: number; y: number } | null>(null);

  function handleArchive(note: Note) {
    if (note.archived_at === null) void archiveWithUndo(note);
    else void attempt(`take ${quoted(note)} out of the archive`, unarchiveNote(note.id));
  }

  function handleTrash(note: Note) {
    void trashWithUndo(note);
  }

  // Delete forever and Empty trash cannot be undone, so both ask first.
  function confirmDelete(note: Note) {
    setConfirm({
      title: `Delete ${quoted(note)} forever?`,
      body: "It is deleted for good. This can't be undone.",
      confirm: "Delete forever",
      onConfirm: () => void attempt(`delete ${quoted(note)}`, deleteNote(note.id)),
    });
  }

  function confirmEmptyTrash() {
    const trashCount = counts.library.trash;
    setConfirm({
      title: "Empty the trash?",
      body: `The ${trashCount === 1 ? "note" : `${trashCount} notes`} in Trash will be deleted for good. This can't be undone.`,
      confirm: "Empty trash",
      onConfirm: () => void attempt("empty the trash", emptyTrash()),
    });
  }

  function confirmDeleteMany(ids: NoteId[]) {
    const one = ids.length === 1 ? notes.find((note) => note.id === ids[0]) : undefined;
    setConfirm({
      title: one ? `Delete ${quoted(one)} forever?` : `Delete ${ids.length} notes forever?`,
      body: `${one ? "It is" : "They are"} deleted for good. This can't be undone.`,
      confirm: "Delete forever",
      onConfirm: () => void attempt(`delete ${one ? quoted(one) : `${ids.length} notes`}`, bulkIds(ids, "delete")),
    });
  }

  const onView = (note: Note, siblings: Note[]) => useOverlay.getState().view(note, siblings);
  const onEdit = (note: Note) => useOverlay.getState().edit(note);
  const onPin = (note: Note) =>
    void attempt(`${note.pinned ? "unpin" : "pin"} ${quoted(note)}`, updateNote({ id: note.id, pinned: !note.pinned }));
  const onRestore = (note: Note) => void attempt(`restore ${quoted(note)}`, restoreNote(note.id));

  const viewActions = {
    selected,
    onActivate: (note: Note, siblings: Note[]) => {
      // With the pane a click selects; without it, it opens View,
      //  and a second click edits.
      if (paneShown) return setCurrentId(note.id);
      viewedByClick.current = { id: note.id, at: performance.now() };
      onView(note, siblings);
    },
    onFocusNote: (id: NoteId) => {
      if (paneShown) setCurrentId(id);
    },
    onEdit,
    onView,
    onPin,
    onArchive: handleArchive,
    onTrash: handleTrash,
    onRestore,
    onDelete: confirmDelete,
    onTick: (id: NoteId, range: boolean, shownIds: NoteId[]) => (range ? tickRange(id, shownIds) : toggleSelected(id)),
    onDetails: narrow ? (note: Note) => setDetailsId(note.id) : undefined,
  };

  const detailsActions: NoteDetailsActions = {
    onEdit,
    onPin,
    onArchive: handleArchive,
    onRestore,
    onDelete: confirmDelete,
    onMore: (note, anchor) => setMoreMenu({ id: note.id, x: anchor.left, y: anchor.bottom + 4 }),
  };

  /** Notes dropped on the sidebar: each with an Undo, a failure said. */
  async function dropNotes(target: DropTarget, ids: NoteId[]) {
    const dropped = notes.filter((note) => ids.includes(note.id) && note.trashed_at === null);
    if (dropped.length === 0) return;
    if (target.kind === "tag") {
      const tag = tagsById.get(target.tagId);
      if (!tag) return;
      const before = dropped.map((note) => ({ id: note.id, tagIds: [...(context.tagsByNote.get(note.id) ?? [])] }));
      const changed = before.filter((entry) => !entry.tagIds.includes(tag.id));
      if (changed.length === 0) return;
      const ok = await attempt(`tag ${count(changed.length)} #${tag.name}`, setTagsMany(changed.map((entry) => ({ id: entry.id, tagIds: [...entry.tagIds, tag.id] }))));
      if (ok) showUndo(`Added #${tag.name} to ${count(changed.length)}`, () => void setTagsMany(changed));
      return;
    }
    const plan = {
      pinned: { action: "pin", undo: "unpin", skip: (note: Note) => note.pinned, words: "Pinned", verb: "pin" },
      archived: { action: "archive", undo: "unarchive", skip: (note: Note) => note.archived_at !== null, words: "Archived", verb: "archive" },
      trash: { action: "trash", undo: "restore", skip: () => false, words: "Moved to Trash:", verb: "move to Trash" },
    } as const;
    const step = plan[target.kind];
    const changed = dropped.filter((note) => !step.skip(note)).map((note) => note.id);
    if (changed.length === 0) return;
    const ok = await attempt(`${step.verb} ${count(changed.length)}`, bulkIds(changed, step.action));
    if (ok) showUndo(`${step.words} ${count(changed.length)}`, () => void bulkIds(changed, step.undo));
  }

  // The narrow header shrinks once the notes scroll.
  const [scrolled, setScrolled] = useState(false);
  // A long press on a note opens its details in a narrow window;
  // the click that ends it is swallowed so it does not also open View.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const swallowClick = useRef(false);
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  const anyTicked = selected.length > 0;
  // The corner hint: a note's keys while one has focus.
  const [noteFocused, noteFocusProps] = useFocusWithin(onANote);
  const hints = useShortcutHints();
  const shownIds = visible.map((note) => note.id);

  // The keyboard keeps its place: when View or a note's form
  // closes, the note it showed gets the keys back.
  useEffect(
    () =>
      useOverlay.subscribe((state, before) => {
        if (state.mode === "none" && before.mode !== "none" && before.note) focusNoteSoon(before.note.id);
      }),
    [],
  );

  // Keys for the page, not one note (051, 057). Heard last, so a
  // note, a menu or a dialog that takes a key keeps it.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || useOverlay.getState().mode !== "none") return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      const command = event.ctrlKey || event.metaKey;
      if (command && !event.altKey && event.key.toLowerCase() === "a") {
        // Every note shown, whether or not one is ticked yet, never the page's text.
        event.preventDefault();
        selectAll(shownIds);
        return;
      }
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z") {
        const undo = useUndo.getState().action?.undo;
        if (!undo) return;
        event.preventDefault();
        undo();
        dismissUndo();
        return;
      }
      // With no note holding the keys, the moving keys give them to one: the
      // note last used, else the first shown.
      if (command || event.altKey) return;
      const away = !target || target === document.body || !target.closest("[data-note-focus]");
      if (!away || target?.closest("button, a, [role='button']")) return;
      if (!["j", "J", "k", "K", "ArrowDown", "ArrowUp"].includes(event.key)) return;
      const note = noteFocusTarget(currentId) ?? firstNoteTarget();
      if (!note) return;
      event.preventDefault();
      note.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectAll, shownIds, dismissUndo, currentId]);
  const selectedNotes = useMemo(() => notes.filter((note) => selected.includes(note.id)), [notes, selected]);
  const tagIdsOf = useCallback((id: NoteId) => [...(context.tagsByNote.get(id) ?? [])], [context]);
  const label = searching ? searchLabel(query, filter, tags, counts.apps) : filterLabel(filter, tags, counts.apps);
  const filterCount = chips.filter((chip) => chip.key !== "library").length;

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      {!narrow && <NotesSidebar counts={counts} desktop={desktop} onDropNotes={(target, ids) => void dropNotes(target, ids)} />}

      {/* A container, so the bulk bar can drop its words when it runs out of room. */}
      <div
        className="@container relative flex min-h-0 min-w-0 flex-1 flex-col"
        onContextMenu={(event) => {
          // A note's own menu, or a field's Cut / Copy / Paste, comes first.
          if (event.defaultPrevented || wantsTextMenu(event.nativeEvent)) return;
          event.preventDefault();
          setPageMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        <div
          data-notes-head
          className={`flex shrink-0 flex-col ${narrow && scrolled ? "border-b border-[var(--color-home-panel-line)] shadow-[0_8px_16px_-14px_rgb(0_0_0/0.5)]" : ""}`}
          style={narrow ? { padding: scrolled ? "10px 15px 10px" : "16px 15px 0" } : { padding: "24px 30px 0", gap: chips.length > 0 ? 14 : 19 }}
        >
          <NotesHeader total={counts.library.all} narrow={narrow} compact={narrow && scrolled} />
          {narrow && <NotesChips counts={counts} filterCount={filterCount} onFilter={() => setFilterOpen(true)} />}
          {narrow ? (
            chips.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <FilterChips chips={chips} narrow />
              </div>
            )
          ) : (
            <FilterChips chips={chips} />
          )}
          {!(narrow && scrolled) && (
            // 17 under the chips, as F1.5 s3 drew the narrow toolbar (170 from the panel).
            <div style={narrow ? { marginTop: 17 } : undefined}>
              <NotesToolbar
                label={label}
                count={visible.length}
                narrow={narrow}
                desktop={desktop}
              />
            </div>
          )}
        </div>

        {/* No scroll bar drawn, as the reference has none. */}
        <div
          data-notes-scroll
          {...noteFocusProps}
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={narrow ? (event) => setScrolled(event.currentTarget.scrollTop > 24) : undefined}
          onPointerDownCapture={
            narrow
              ? (event) => {
                  const card = (event.target as HTMLElement).closest<HTMLElement>("[data-note-id]");
                  const id = card?.dataset.noteId;
                  if (!id || event.button !== 0) return;
                  cancelPress();
                  press.current = {
                    x: event.clientX,
                    y: event.clientY,
                    timer: setTimeout(() => {
                      press.current = null;
                      swallowClick.current = true;
                      setDetailsId(id);
                    }, LONG_PRESS_MS),
                  };
                }
              : undefined
          }
          onPointerMoveCapture={(event) => {
            if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 8) cancelPress();
          }}
          onPointerUpCapture={() => cancelPress()}
          onPointerCancelCapture={() => cancelPress()}
          onClickCapture={(event) => {
            if (!swallowClick.current) return;
            swallowClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          style={{
            // Room under the last row or card for the bulk bar, which floats over the content.
            padding: `${narrow ? (scrolled ? "14px 15px" : "24px 15px") : `${LIST_SCROLL_PAD}px ${CONTENT_INSET - WINDOW_INSET}px`} ${scrollBottomPadding(anyTicked)}px`,
            // Wide, the notes scroll in a window 12 under the toolbar and in
            // from the sides, its top corners rounded, so they no longer end in
            // a hard line under it (mockup A).
            // The padding gives back the 12, so the notes start 30 in as before.
            ...(narrow
              ? {}
              : {
                  margin: `${WINDOW_INSET}px ${WINDOW_INSET}px 0`,
                  borderRadius: `${WINDOW_RADIUS}px ${WINDOW_RADIUS}px 0 0`,
                  boxShadow: "inset 0 1px 0 var(--color-home-panel-line)",
                }),
            // A note reached by the keys clears the table's sticky heading
            // (the 34 heading, at the top, and some air).
            scrollPaddingTop: shownLayout === "list" && !narrow ? 42 : undefined,
            scrollPaddingBottom: scrollBottomPadding(anyTicked),
            scrollbarWidth: "none",
          }}
        >
          {library === "trash" && !searching && <TrashBanner count={counts.library.trash} onEmpty={confirmEmptyTrash} />}
          {loading && notes.length === 0 ? (
            <p className="text-sm text-[var(--color-ink-muted)]">Loading…</p>
          ) : visible.length === 0 ? (
            <EmptyNotes state={emptyState(query, filter, tags, counts.apps)} onClearSearch={() => void setQuery("")} onClearFilter={clearFilter} />
          ) : shownLayout === "list" ? (
            <NotesList
              sections={drawnSections}
              folded={folded}
              onToggleFold={toggleFolded}
              current={paneShown ? (current?.id ?? null) : null}
              tagsOf={tagsOf}
              sort={sort}
              onSort={(next) => void setSort(next)}
              narrow={narrow}
              onTickAll={selectAll}
              {...viewActions}
            />
          ) : shownLayout === "compact" ? (
            <NotesCompact
              sections={drawnSections}
              folded={folded}
              onToggleFold={toggleFolded}
              tagsOf={tagsOf}
              snippets={searching ? snippets : null}
              current={paneShown ? (current?.id ?? null) : null}
              minWidth={narrow ? 250 : 210}
              {...viewActions}
            />
          ) : shownLayout === "stack" ? (
            <NotesWheels
              desktop={desktop}
              sections={sections}
              folded={folded}
              onToggleFold={toggleFolded}
              tagsOf={tagsOf}
              snippets={searching ? snippets : null}
              {...viewActions}
            />
          ) : (
            <NotesGrid
              desktop={desktop}
              sections={drawnSections}
              folded={folded}
              onToggleFold={toggleFolded}
              tagsOf={tagsOf}
              snippets={searching ? snippets : null}
              reorderable={sort === "manual" && grouping === "none" && !searching}
              current={paneShown ? (current?.id ?? null) : null}
              {...viewActions}
              onReorder={(note, sortIndex) => void attempt(`move ${quoted(note)}`, reorderNote(note.id, sortIndex))}
            />
          )}
        </div>

        {/*
         * The note keys' corner hint, on a strip of its own under the notes
         * (the bulk bar's gap above the window's foot), so it never lies on a
         * card. In Select mode the bar's own hint takes over.
         */}
        {hints && (
          <div className="flex shrink-0 items-center justify-end" style={{ height: BAR_BOTTOM, paddingRight: narrow ? 15 : 30 }}>
            <ShortcutHint show={noteFocused && !anyTicked} keys={["J K move", "X select", "E edit"]} />
          </div>
        )}

        {anyTicked && (
          <BulkBar
            notes={selectedNotes}
            visibleIds={shownIds}
            library={library}
            tags={tags}
            tagsOf={tagIdsOf}
            onResult={(message, undo) => showUndo(message, undo)}
            onDeleteForever={confirmDeleteMany}
            onDone={clearSelection}
          />
        )}
        <UndoToast action={undoAction} onDismiss={dismissUndo} bottom={anyTicked ? BAR_BOTTOM + BAR_HEIGHT + 12 : TOAST_BOTTOM} />
      </div>

      {paneShown && current && (
        <aside
          aria-label="Note details"
          data-notes-inspector="beside"
          className="flex shrink-0 flex-col overflow-y-auto border-l border-[var(--color-home-panel-line)]"
          style={{ width: INSPECTOR_WIDTH, padding: "20px 22px 24px", scrollbarWidth: "none" }}
        >
          <div className="flex items-center" style={{ minHeight: 28, marginBottom: 14 }}>
            <h2 className="uppercase text-[var(--color-ink-muted)]" style={{ fontSize: 11.5, letterSpacing: "0.14em", fontWeight: 600 }}>
              Details
            </h2>
          </div>
          <NoteDetails note={current} tags={tagsOf(current.id)} desktop={desktop} actions={detailsActions} />
          <p className="text-[var(--color-ink-muted)]" style={{ fontSize: 12.5, marginTop: 14 }}>
            Double-click, Enter or E edits · Space opens View
          </p>
        </aside>
      )}

      {narrow && filterOpen && <FilterSheet counts={counts} desktop={desktop} shown={visible.length} onClose={() => setFilterOpen(false)} />}
      {narrow && detailsNote && (
        <DetailsSheet note={detailsNote} tags={tagsOf(detailsNote.id)} desktop={desktop} actions={detailsActions} onClose={() => setDetailsId(null)} />
      )}
      {moreMenu && moreNote && (
        <NoteContextMenu
          note={moreNote}
          x={moreMenu.x}
          y={moreMenu.y}
          siblings={visible}
          onPin={onPin}
          onArchive={handleArchive}
          onTrash={handleTrash}
          onClose={() => setMoreMenu(null)}
        />
      )}
      {pageMenu && (
        <NotesPageMenu x={pageMenu.x} y={pageMenu.y} narrow={narrow} desktop={desktop} shownIds={shownIds} onClose={() => setPageMenu(null)} />
      )}
      <ConfirmDialog request={confirm} onClose={closeConfirm} />
    </div>
  );
}

/**
 * What an empty page says: what is empty, in words, and the
 * one action that undoes it — not "Nothing here." for every case.
 */
function EmptyNotes({
  state,
  onClearSearch,
  onClearFilter,
}: {
  state: EmptyState;
  onClearSearch: () => void;
  onClearFilter: () => void;
}) {
  const action =
    state.action === "search"
      ? { label: "Clear search", run: onClearSearch }
      : state.action === "filter"
        ? { label: "Clear filter", run: onClearFilter }
        : state.action === "new"
          ? { label: "New note", run: () => addNote("simple") }
          : null;
  return (
    <div data-notes-empty className="flex flex-col items-start" style={{ gap: 12, paddingTop: 8 }}>
      <p className="text-[var(--color-ink-muted)]" style={{ fontSize: 16 }}>
        {state.message}
      </p>
      {action && (
        <button
          type="button"
          onClick={action.run}
          className="rounded-full border border-[var(--color-home-panel-line)] text-[var(--color-ink)] transition-colors hover:bg-[var(--color-surface-overlay)]"
          style={{ height: 32, padding: "0 14px", fontSize: 14 }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
