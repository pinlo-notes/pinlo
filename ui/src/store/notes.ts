import { create } from "zustand";

import {
  LAYOUTS,
  NO_FILTER,
  isPageSort,
  querySort,
  type FilterChip,
  type Grouping,
  type KindFilter,
  type Layout,
  type Library,
  type NotesFilter,
  type PageSort,
  type Tidy,
} from "../lib/notesView";
import { platform } from "../platform";
import type {
  Attachment,
  BulkAction,
  Note,
  NoteDraft,
  NoteId,
  NotePatch,
  NoteTag,
  SearchHit,
  TagId,
} from "../types";

/**
 * Which top-level tab is on screen (Your Notes / Home / Settings).
 * The note query is driven by `state`, not by this.
 *
 * Your Notes has no Select mode any more: ticking a note is the
 * mode, and the bulk bar shows whenever `selected` is not empty.
 */
export type View = "notes" | "home" | "settings";

/**
 * The settings keys Your Notes remembers itself in (round 3,
 * The folds and the Apps group). `notes.inspector`,
 * the details panel's switch, is no longer read: the panel is always there
 * from 1280 wide; a value saved earlier is left
 * as it was, so an older build still reads it.
 */
/**
 * How many results Your Notes asks a search for: all of them, near enough.
 * The platform's own default (50, sized for Home's quick search) silently
 * cut the page's results ("a" matched 79 of the 150 example notes and the
 * page said 42), found by the dense check 2026-10-29.
 */
export const NOTES_SEARCH_LIMIT = 10_000;

export const NOTES_SETTINGS = {
  sort: "notes.sort",
  group: "notes.group",
  layout: "notes.view",
  folded: "notes.folded",
  sidebarApps: "notes.sidebar.apps",
} as const;

const GROUPINGS: readonly Grouping[] = ["none", "color", "attached", "tag", "month"];

interface NotesState extends NotesFilter {
  view: View;
  /**
   * The toolbar's Sort: the store orders the list, both ways; the next
   * reminder is ordered on the page (`pageSort`).
   */
  sort: PageSort;
  /** The toolbar's Group: applied on the page, `lib/notesView`. */
  group: Grouping;
  /** Cards, Compact, List or Stack; `null` until chosen: List wide, Compact narrow. */
  layout: Layout | null;
  /** Section keys folded shut. */
  folded: string[];
  /** Whether the sidebar's Apps · Colours group is open. */
  sidebarApps: boolean;
  /** The note last ticked, where Shift-click ranges from. */
  anchor: NoteId | null;
  /** Whether the remembered Sort / Group / view have been read yet (once per launch). */
  prefsLoaded: boolean;

  /**
   * Every note, in every state, in `sort` order. The page
   * filters, counts and groups this one list (`lib/notesView.ts`) rather
   * than asking the store a question per sidebar row.
   */
  notes: Note[];
  /** Every note-to-tag link (`list_note_tags`). */
  noteTags: NoteTag[];
  hits: SearchHit[];
  query: string;
  /** The ticked notes; the bulk bar shows while there are any. */
  selected: NoteId[];
  loading: boolean;
  error: string | null;

  load: () => Promise<void>;
  setView: (view: View) => Promise<void>;
  /** One library filter at a time (the sidebar's top group). */
  setLibrary: (library: Library) => void;
  setAttached: (attached: string | null) => void;
  setColor: (color: string | null) => void;
  setTagId: (tagId: TagId | null) => void;
  setKind: (kind: KindFilter | null) => void;
  setTidy: (tidy: Tidy | null) => void;
  /** One chip's ×: that filter alone goes back to any (the library to All notes). */
  clearFilterKey: (key: FilterChip["key"]) => void;
  /** Clear all: back to All notes, nothing narrowed. */
  clearFilter: () => void;
  /** Re-queries: the store does the ordering. Remembered. */
  setSort: (sort: PageSort) => Promise<void>;
  /** Remembered; no re-query. */
  setGroup: (group: Grouping) => void;
  setLayout: (layout: Layout) => void;
  /** Folds a section shut, or opens it again. Remembered. */
  toggleFolded: (key: string) => void;
  setSidebarApps: (open: boolean) => void;

  createNote: (draft: NoteDraft) => Promise<Note | null>;
  updateNote: (patch: NotePatch) => Promise<Note | null>;
  /**
   * Drag-to-reorder. Unlike `updateNote`, this refreshes: a reorder is
   * the one edit where the list jumping *is* the point, the opposite of the
   * keystroke-frequency edits `updateNote` protects against re-sorting.
   */
  reorderNote: (id: NoteId, sort_index: number) => Promise<void>;
  trashNote: (id: NoteId) => Promise<void>;
  restoreNote: (id: NoteId) => Promise<void>;
  archiveNote: (id: NoteId) => Promise<void>;
  unarchiveNote: (id: NoteId) => Promise<void>;
  deleteNote: (id: NoteId) => Promise<void>;
  /** Attaches a note to an app, or with `null` detaches it. */
  attachNote: (id: NoteId, attachment: Attachment | null) => Promise<Note | null>;
  /** Deletes every trashed note for good. */
  emptyTrash: () => Promise<number>;

  toggleSelected: (id: NoteId) => void;
  /**
   * Shift-click: ticks every note shown between the last one
   * ticked and `id`, both included. With nothing ticked before, just `id`.
   */
  tickRange: (id: NoteId, shownIds: readonly NoteId[]) => void;
  /** Ticks every note the page is showing. */
  selectAll: (ids: NoteId[]) => void;
  clearSelection: () => void;
  bulk: (action: BulkAction) => Promise<number>;
  /**
   * Same IPC call as `bulk`, against an explicit id list rather than the
   * live `selected` array. `bulk` clears the selection on success (so a
   * second click can't re-apply to notes the user no longer sees ticked),
   * which means by the time an undo toast's 5 s window is still open there
   * is nothing left in `selected` to undo. The undo toast captures the ids
   * it needs up front and calls this instead.
   */
  bulkIds: (ids: NoteId[], action: BulkAction) => Promise<number>;
  purgeExpiredTrash: () => Promise<number>;
  /**
   * The bulk bar's edits that are not lifecycle changes: Recolour,
   * Attach to, Show on desktop — one `update_note` per note, patched in place
   * like `updateNote`, so the selection and the page stay put. Resolves to
   * how many were written.
   */
  patchMany: (patches: NotePatch[]) => Promise<number>;
  /** The bulk bar's Tag: each note's full tag list, then the links re-read. */
  setTagsMany: (updates: { id: NoteId; tagIds: TagId[] }[]) => Promise<void>;
  /** Re-reads every tag link: after a tag is made, put on a note elsewhere, or deleted. */
  refreshNoteTags: () => Promise<void>;

  setQuery: (query: string) => Promise<void>;
}

function describe(error: unknown): string {
  // Tauri rejects with a plain string; everything else throws an Error.
  return error instanceof Error ? error.message : String(error);
}


export const useNotes = create<NotesState>((set, get) => {
  /**
   * Re-reads the list from the store.
   *
   * Every lifecycle change goes through here rather than editing the array in
   * place. Local surgery was fine when there was one list in one order, but a
   * note that has just been archived belongs in a different slice, and under
   * six of the seven sort orders there is no way to know where a new note
   * lands without asking. The query is a local indexed SQLite read; guessing
   * is the expensive option, not the cheap one.
   */
  async function refresh(): Promise<void> {
    const host = await platform();
    const [notes, noteTags] = await Promise.all([
      host.listNotes({ state: "all", sort: querySort(get().sort) }),
      host.listNoteTags(),
    ]);
    set({ notes, noteTags });
  }

  /**
   * Reads what the page remembers once, before the first list is loaded. An
   * unknown or missing value keeps the default.
   */
  async function readPrefs(): Promise<void> {
    if (get().prefsLoaded) return;
    set({ prefsLoaded: true });
    const host = await platform();
    const read = (key: string) => host.getSetting(key).catch(() => null);
    const [sort, group, layout, folded, sidebarApps] = await Promise.all([
      read(NOTES_SETTINGS.sort),
      read(NOTES_SETTINGS.group),
      read(NOTES_SETTINGS.layout),
      read(NOTES_SETTINGS.folded),
      read(NOTES_SETTINGS.sidebarApps),
    ]);
    const patch: Partial<NotesState> = {};
    if (isPageSort(sort)) patch.sort = sort;
    if (GROUPINGS.includes(group as Grouping)) patch.group = group as Grouping;
    if (LAYOUTS.includes(layout as Layout)) patch.layout = layout as Layout;
    const keys = parseKeys(folded);
    if (keys) patch.folded = keys;
    if (sidebarApps === "true" || sidebarApps === "false") patch.sidebarApps = sidebarApps === "true";
    set(patch);
  }

  /** A remembered list of section keys, or `null` when it is not one. */
  function parseKeys(value: string | null): string[] | null {
    if (value === null) return null;
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) && parsed.every((key) => typeof key === "string") ? parsed : null;
    } catch {
      return null;
    }
  }

  function remember(key: string, value: string): void {
    void platform()
      .then((host) => host.setSetting(key, value))
      .catch(() => {
        /* Not remembered this time; the choice still applies now. */
      });
  }

  /** A filter narrows what is already loaded; the selection is dropped. */
  function narrow(patch: Partial<NotesFilter>): void {
    set({ ...patch, selected: [], anchor: null });
  }

  /**
   * Runs a store call, refreshes, and routes any failure to the banner.
   *
   * Selection is dropped on success because the ids in it have just changed
   * state — leaving them ticked would let a second click apply the next action
   * to notes the user can no longer see.
   */
  async function mutate<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      const result = await action();
      await refresh();
      set({ error: null, selected: [] });
      return result;
    } catch (error) {
      set({ error: describe(error) });
      return null;
    }
  }

  /** A sort or view change re-queries. */
  async function reload(patch: Partial<NotesState>): Promise<void> {
    set({ ...patch, selected: [], anchor: null } as Partial<NotesState>);
    await get().load();
  }

  return {
    // Home is the launch view as of F1.1: the app opens on the screen you
    // write on, not on the list of what you already wrote.
    view: "home",
    ...NO_FILTER,
    // Last edited unless remembered otherwise; U1's drag order lives
    // on as "My order".
    sort: "updated_desc",
    group: "none",
    layout: null,
    folded: [],
    sidebarApps: false,
    anchor: null,
    prefsLoaded: false,

    notes: [],
    noteTags: [],
    hits: [],
    query: "",
    selected: [],
    loading: false,
    error: null,

    load: async () => {
      set({ loading: true, error: null });
      try {
        await readPrefs();
        await refresh();
        set({ loading: false });
      } catch (error) {
        set({ error: describe(error), loading: false });
      }
    },

    setView: (view) => reload({ view }),
    setLibrary: (library) => narrow({ library }),
    setAttached: (attached) => narrow({ attached }),
    setColor: (color) => narrow({ color }),
    setTagId: (tagId) => narrow({ tagId }),
    setKind: (kind) => narrow({ kind }),
    setTidy: (tidy) => narrow({ tidy }),
    clearFilterKey: (key) => narrow(key === "library" ? { library: "all" } : { [key]: null }),
    clearFilter: () => narrow(NO_FILTER),
    setSort: async (sort) => {
      remember(NOTES_SETTINGS.sort, sort);
      await reload({ sort });
    },
    setGroup: (group) => {
      remember(NOTES_SETTINGS.group, group);
      set({ group });
    },
    setLayout: (layout) => {
      remember(NOTES_SETTINGS.layout, layout);
      set({ layout });
    },
    toggleFolded: (key) => {
      const folded = get().folded.includes(key) ? get().folded.filter((other) => other !== key) : [...get().folded, key];
      remember(NOTES_SETTINGS.folded, JSON.stringify(folded));
      set({ folded });
    },
    setSidebarApps: (sidebarApps) => {
      remember(NOTES_SETTINGS.sidebarApps, String(sidebarApps));
      set({ sidebarApps });
    },

    createNote: (draft) => mutate(async () => (await platform()).createNote(draft)),

    updateNote: async (patch) => {
      // The one call that does *not* refresh. Edits are keystroke-frequency
      // and must not make the list jump under the cursor while the user is
      // still typing in the note they are reordering.
      try {
        const updated = await (await platform()).updateNote(patch);
        set({
          notes: get().notes.map((note) => (note.id === updated.id ? updated : note)),
          error: null,
        });
        return updated;
      } catch (error) {
        set({ error: describe(error) });
        return null;
      }
    },

    reorderNote: async (id, sort_index) => {
      await mutate(async () => (await platform()).updateNote({ id, sort_index }));
    },

    trashNote: async (id) => {
      await mutate(async () => (await platform()).trashNote(id));
    },
    restoreNote: async (id) => {
      await mutate(async () => (await platform()).restoreNote(id));
    },
    archiveNote: async (id) => {
      await mutate(async () => (await platform()).archiveNote(id));
    },
    unarchiveNote: async (id) => {
      await mutate(async () => (await platform()).unarchiveNote(id));
    },
    deleteNote: async (id) => {
      await mutate(async () => (await platform()).deleteNote(id));
    },
    attachNote: (id, attachment) => get().updateNote({ id, attach: attachment }),
    emptyTrash: async () => (await mutate(async () => (await platform()).emptyTrash())) ?? 0,

    toggleSelected: (id) => {
      const selected = get().selected;
      const ticking = !selected.includes(id);
      set({
        selected: ticking ? [...selected, id] : selected.filter((other) => other !== id),
        anchor: ticking ? id : get().anchor,
      });
    },

    tickRange: (id, shownIds) => {
      const { anchor, selected } = get();
      const from = anchor === null ? -1 : shownIds.indexOf(anchor);
      const to = shownIds.indexOf(id);
      if (from < 0 || to < 0) {
        set({ selected: selected.includes(id) ? selected : [...selected, id], anchor: id });
        return;
      }
      const range = shownIds.slice(Math.min(from, to), Math.max(from, to) + 1);
      set({ selected: [...new Set([...selected, ...range])], anchor: id });
    },

    selectAll: (ids) => set({ selected: ids }),
    clearSelection: () => set({ selected: [], anchor: null }),

    bulk: async (action) => {
      const ids = get().selected;
      if (ids.length === 0) return 0;
      return (await mutate(async () => (await platform()).bulkApply(ids, action))) ?? 0;
    },

    bulkIds: async (ids, action) => {
      if (ids.length === 0) return 0;
      return (await mutate(async () => (await platform()).bulkApply(ids, action))) ?? 0;
    },

    purgeExpiredTrash: async () =>
      (await mutate(async () => (await platform()).purgeExpiredTrash())) ?? 0,

    patchMany: async (patches) => {
      let written = 0;
      for (const patch of patches) {
        if (await get().updateNote(patch)) written += 1;
      }
      return written;
    },

    setTagsMany: async (updates) => {
      try {
        const host = await platform();
        for (const update of updates) await host.setNoteTags(update.id, update.tagIds);
        set({ noteTags: await host.listNoteTags(), error: null });
      } catch (error) {
        set({ error: describe(error) });
      }
    },

    refreshNoteTags: async () => {
      try {
        set({ noteTags: await (await platform()).listNoteTags() });
      } catch (error) {
        set({ error: describe(error) });
      }
    },

    setQuery: async (query) => {
      // A different search shows different notes: the ticks go, as with a
      // filter, so no action reaches a note no longer shown.
      set(query === get().query ? { query } : { query, selected: [], anchor: null });
      if (query.trim() === "") {
        set({ hits: [] });
        return;
      }
      try {
        const hits = await (await platform()).search(query, NOTES_SEARCH_LIMIT);
        // A slower earlier request must not overwrite the results for what the
        // user has typed since. Compare against the live query, not the one
        // captured when this call started.
        if (get().query !== query) return;
        set({ hits, error: null });
      } catch (error) {
        set({ error: describe(error) });
      }
    },
  };
});
